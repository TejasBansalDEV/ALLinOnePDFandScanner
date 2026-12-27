// The catalogue: what each tool is called, what it asks for, and what it does.
import { engine, vision, recognize, langList, extraLangs, LANG_NAMES } from './engine.js'
import { asPdf, imageBytes, convertToPdf, load, encode, markdown, textHtml, PAGE_CSS, recFromResult, passwords } from './files.js'
import { parsePages, stem, plural, fmtSize, btn, h, pickFiles, toast } from './lib.js'

export const SIZES = { a4: [595.28, 841.89], letter: [612, 792], legal: [612, 1008], a3: [841.89, 1190.55], a5: [419.53, 595.28], id: [242.65, 153.07] }
const SIZE_OPTS = [['a4', 'A4'], ['letter', 'US Letter'], ['legal', 'US Legal'], ['a3', 'A3'], ['a5', 'A5']]
const PAGES = { key: 'pages', type: 'text', label: 'Pages', placeholder: 'All pages, or 1-3, 7, 10-' }
const FONT = { key: 'family', type: 'select', label: 'Font', default: 'sans', options: [['sans', 'Sans (Helvetica)'], ['serif', 'Serif (Times)'], ['mono', 'Typewriter (Courier)']] }

const call = (ctx, fn, a) => engine.call(fn, a, ctx)
/** Runs a job on each file in turn and gathers the results. */
async function each(recs, ctx, job) {
  const files = []
  let last
  for (let i = 0; i < recs.length; i++) {
    const c = { signal: ctx.signal, onProgress: (d, t, l) => ctx.onProgress((i + (t ? d / t : 0)), recs.length, l || (recs.length > 1 ? `File ${i + 1} of ${recs.length}` : '')) }
    const p = await asPdf(recs[i], c)
    last = await job(p, c, recs[i])
    files.push(...last.files)
  }
  return { files, last }
}
const simple = (fn, args = () => ({})) => (recs, o, ctx) => each(recs, ctx, p => call(ctx, fn, { id: p.id, ...args(o, p) }))
const pagesOf = (o, p) => parsePages(o.pages, p.info.pages)
const range = n => Array.from({ length: n }, (_, i) => i)
const landscape = s => [Math.max(...s), Math.min(...s)]

/* ---------- OCR shared by several tools ---------- */
export const langField = {
  key: 'langs', type: 'custom', label: 'Language',
  render(state, set) {
    state.langs ||= ['eng']
    const box = h('div', { class: 'chips' }), draw = () => box.replaceChildren(...langList().map(([k, n]) => h('label', { class: 'chip' }, h('input', { type: 'checkbox', checked: state.langs.includes(k), onchange: e => { set('langs', e.target.checked ? [...state.langs, k] : state.langs.filter(x => x !== k)) } }), h('span', {}, n))))
    draw()
    const more = btn('Add a language file', async () => {
      const [f] = await pickFiles('.traineddata,.gz', false)
      if (!f) return
      const m = /^([a-z]{3}(?:_[a-z]+)?|[A-Z][a-z]+)\.traineddata(\.gz)?$/i.exec(f.name)
      if (!m) return toast('Choose a Tesseract file such as ita.traineddata.', 'bad')
      const b = m[2] ? await new Response(f.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer() : await f.arrayBuffer()
      extraLangs[m[1]] = new Uint8Array(b); set('langs', [...new Set([...state.langs, m[1]])]); draw(); toast(`${LANG_NAMES[m[1]] || m[1]} is ready to use until you close the app.`)
    }, { kind: 'quiet small', icon: 'plus' })
    return h('div', { class: 'field' }, h('span', {}, 'Language in the document'), box, h('small', {}, 'Pick only the ones you need: fewer is faster and more accurate.'), more)
  },
}
export async function readPages(p, pages, o, ctx) {
  const dpi = o.dpi || 300
  if (!o.langs?.length) throw new Error('Choose at least one language.')
  const jobs = pages.map(page => async () => { const s = p.info.sizes[page], d = Math.min(dpi, Math.sqrt(40e6 / (s[0] * s[1])) * 72), r = await engine.call('render', { id: p.id, page, scale: d / 72, gray: true }); return { gray: r.data, w: r.w, h: r.h, dpi: r.scale * 72 } })
  const dpis = [], wrapped = jobs.map((j, i) => async () => { const r = await j(); dpis[i] = r.dpi; return r })
  const res = await recognize(wrapped, { langs: o.langs, onProgress: ctx.onProgress, signal: ctx.signal })
  return res.map((r, i) => ({ ...r, page: pages[i], dpi: dpis[i] }))
}

/* ---------- the list ---------- */
export const CATS = [['scan', 'Scan and read'], ['organize', 'Organise pages'], ['edit', 'Edit and sign'], ['to', 'Convert to PDF'], ['from', 'Convert from PDF'], ['secure', 'Protect'], ['fix', 'Shrink and fix']]

export const TOOLS = [
  { id: 'scan', cat: 'scan', icon: 'scan', name: 'Scan documents', desc: 'Camera or photos to clean, straight pages', view: 'scanner', input: 'none', words: 'camera scanner photo receipt id card crop edge' },
  { id: 'ocr', cat: 'scan', icon: 'scanText', name: 'Read text (OCR)', desc: 'Make scans searchable, or copy the text out', input: 'pdf', words: 'recognise recognize text searchable image to text',
    options: [{ key: 'out', type: 'seg', label: 'Give me', default: 'pdf', options: [['pdf', 'Searchable PDF'], ['txt', 'Plain text']] }, langField, PAGES, { key: 'skip', type: 'check', label: 'Skip pages that already have text', default: true }, { key: 'dpi', type: 'select', label: 'Detail', default: 300, options: [[200, 'Fast (200 dpi)'], [300, 'Normal (300 dpi)'], [400, 'Small print (400 dpi)']] }],
    action: 'Read text',
    run: (recs, o, ctx) => each(recs, ctx, async (p, c) => {
      let pages = pagesOf(o, p), had = []
      if (o.skip) { const f = []; for (const i of pages) (await call({}, 'pageHasText', { id: p.id, page: i }) ? had : f).push(i); if (!f.length && o.out === 'pdf') throw new Error(`Every chosen page of "${p.name}" already has text. Turn off "Skip pages" to read them again.`); pages = f }
      const res = await readPages(p, pages, o, c), conf = res.length ? Math.round(res.reduce((a, r) => a + r.conf, 0) / res.length) : 100, note = `Average confidence ${conf}%.${conf < 70 ? ' That is low: check the language, or try more detail.' : ''}`
      if (o.out === 'txt') { const by = {}; for (const r of res) by[r.page] = r.text; for (const i of had) by[i] = (await call({}, 'toText', { id: p.id, pages: [i], format: 'txt' })).text; const text = Object.keys(by).map(Number).sort((a, b) => a - b).map(i => by[i].trim()).join('\n\n') + '\n'; return { files: [{ name: stem(p.name) + '.txt', type: 'text/plain', bytes: new TextEncoder().encode(text) }], text, note: res.length ? note : '' } }
      const r = await call(c, 'addTextLayer', { id: p.id, pages: Object.fromEntries(res.map(q => [q.page, { dpi: q.dpi, words: q.words }])) })
      return { ...r, note: `Found ${plural(r.words, 'word')}. ${note}` }
    }).then(r => ({ files: r.files, text: recs.length === 1 ? r.last.text : null, note: r.last.note })) },
  { id: 'enhance', cat: 'scan', icon: 'sparkles', name: 'Clean up a scan', desc: 'Straighten, whiten the paper, sharpen the print', input: 'pdf', words: 'enhance deskew brighten black white filter',
    options: [{ key: 'mode', type: 'select', label: 'Look', default: 'color', options: [['color', 'Clean colour'], ['gray', 'Clean grey'], ['bw', 'Black and white (smallest)'], ['original', 'Keep as it is']] }, { key: 'strength', type: 'range', label: 'Strength', min: 0, max: 100, default: 50 }, { key: 'deskew', type: 'check', label: 'Straighten crooked pages', default: true }, { key: 'dpi', type: 'select', label: 'Resolution', default: 200, options: [[150, '150 dpi'], [200, '200 dpi'], [300, '300 dpi']] }, PAGES],
    note: 'Pages become pictures. Run Read text afterwards to make them searchable.', action: 'Clean up',
    run: (recs, o, ctx) => each(recs, ctx, async (p, c) => {
      const pages = pagesOf(o, p), images = []
      for (let i = 0; i < pages.length; i++) {
        if (ctx.signal.aborted) throw Object.assign(new Error('Stopped.'), { code: 'stopped' })
        const r = await call({}, 'render', { id: p.id, page: pages[i], scale: o.dpi / 72 }), q = await vision.call('process', { data: r.data, w: r.w, h: r.h, mode: o.mode, strength: o.strength, deskew: o.deskew, sharpen: 20, pack: true }, { transfer: [r.data.buffer] })
        images.push(q.bits ? { bits: q.bits, w: q.w, h: q.h, dpi: r.scale * 72 } : { bytes: await encode(q.data, q.w, q.h, 'image/jpeg', 0.85), dpi: r.scale * 72 })
        c.onProgress(i + 1, pages.length)
      }
      return call(c, 'imagesToPdf', { images, name: stem(p.name) + '-clean.pdf' })
    }) },
  { id: 'qr', cat: 'scan', icon: 'qr', name: 'QR codes and barcodes', desc: 'Read them from camera or files, or make your own', view: 'codes', input: 'none', words: 'barcode qr reader generator ean code128' },

  { id: 'merge', cat: 'organize', icon: 'merge', name: 'Merge files', desc: 'Join PDFs, photos and documents into one', input: 'pdfs', min: 2, order: true, words: 'combine join append',
    options: [{ key: 'marks', type: 'check', label: 'Add a bookmark for each file', default: true }, { key: 'even', type: 'check', label: 'Start each file on a right-hand page', hint: 'Adds a blank page where needed, for two-sided printing' }, { key: 'name', type: 'text', label: 'File name', default: 'merged' }], action: 'Merge files',
    async run(recs, o, ctx) {
      const ps = [], pages = []
      for (const r of recs) ps.push(await asPdf(r, ctx))
      ps.forEach((p, k) => { if (o.even && k && pages.length % 2) pages.push({ blank: ps[k - 1].info.sizes.at(-1) }); for (const page of range(p.info.pages)) pages.push({ id: p.id, page }) })
      return call(ctx, 'assemble', { pages, name: (stem(o.name || '') || 'merged') + '.pdf', titles: o.marks ? Object.fromEntries(ps.map((p, i) => [p.id, stem(recs[i].name)])) : undefined })
    } },
  { id: 'organize', cat: 'organize', icon: 'grid', name: 'Arrange pages', desc: 'Reorder, turn, copy, delete and add pages', view: 'organize', input: 'pdfs', words: 'reorder rotate delete remove duplicate insert sort move' },
  { id: 'split', cat: 'organize', icon: 'split', name: 'Split a PDF', desc: 'By range, by number of pages, bookmark or size', input: 'pdf', words: 'separate burst divide',
    options: [{ key: 'by', type: 'select', label: 'Split', default: 'every', options: [['every', 'Every so many pages'], ['ranges', 'Into the ranges I type'], ['marks', 'At each top-level bookmark'], ['blank', 'At blank pages (and drop them)'], ['size', 'To stay under a file size']] }, { key: 'n', type: 'number', label: 'Pages in each file', min: 1, default: 1, when: o => o.by === 'every' }, { key: 'ranges', type: 'textarea', label: 'Ranges, one file per line', placeholder: '1-3\n4-10\n11-', when: o => o.by === 'ranges' }, { key: 'mb', type: 'number', label: 'Largest file, in MB', min: 0.1, step: 0.1, default: 5, when: o => o.by === 'size' }], action: 'Split',
    run: (recs, o, ctx) => each(recs, ctx, async (p, c) => {
      const n = p.info.pages, base = stem(p.name), groups = [], add = (pages, tag) => pages.length && groups.push({ pages, name: `${base}-${tag}.pdf` }), w = String(n).length, pad = v => String(v).padStart(w, '0')
      if (o.by === 'every') { const k = Math.max(1, Math.floor(o.n)); for (let i = 0; i < n; i += k) add(range(n).slice(i, i + k), k === 1 ? pad(i + 1) : `${pad(i + 1)}-${pad(Math.min(n, i + k))}`) }
      else if (o.by === 'ranges') { const ls = (o.ranges || '').split('\n').map(s => s.trim()).filter(Boolean); if (!ls.length) throw new Error('Type at least one range, for example 1-3.'); ls.forEach((l, i) => add(parsePages(l, n), `part${i + 1}`)) }
      else if (o.by === 'marks') { const t = (await call({}, 'outline', { id: p.id })).filter(m => m.page >= 0).sort((a, b) => a.page - b.page); if (!t.length) throw new Error(`"${p.name}" has no bookmarks to split at.`); if (t[0].page > 0) add(range(t[0].page), '00-start'); t.forEach((m, i) => { const end = t[i + 1]?.page ?? n; if (end > m.page) add(range(n).slice(m.page, end), `${String(i + 1).padStart(2, '0')}-${m.title.replace(/[\\/:*?"<>|\s]+/g, ' ').trim().slice(0, 50) || 'part'}`) }) }
      else if (o.by === 'blank') { const b = new Set(await call(c, 'blankPages', { id: p.id })); if (!b.size) throw new Error(`No blank pages were found in "${p.name}".`); let cur = []; for (let i = 0; i <= n; i++) if (i === n || b.has(i)) { add(cur, `part${groups.length + 1}`); cur = [] } else cur.push(i) }
      else {
        const max = o.mb * 1048576, one = (await call(c, 'split', { id: p.id, groups: range(n).map(i => ({ pages: [i], name: '' + i })) })).files.map(f => f.bytes.length)
        let cur = [], sum = 0
        for (let i = 0; i < n; i++) { if (cur.length && sum + one[i] > max * 0.97) { add(cur, `part${groups.length + 1}`); cur = []; sum = 0 } cur.push(i); sum += one[i] } add(cur, `part${groups.length + 1}`)
      }
      return call(c, 'split', { id: p.id, groups })
    }) },
  { id: 'extract', cat: 'organize', icon: 'copyPlus', name: 'Keep or remove pages', desc: 'Pull pages out, or take them away', input: 'pdf', words: 'extract delete remove select',
    options: [{ key: 'do', type: 'seg', label: 'Do this', default: 'keep', options: [['keep', 'Keep only'], ['drop', 'Remove']] }, { ...PAGES, placeholder: 'For example 1-3, 7, last' }, { key: 'blank', type: 'check', label: 'Also remove blank pages' }], action: 'Save pages',
    run: (recs, o, ctx) => each(recs, ctx, async (p, c) => {
      if (!o.pages?.trim() && !o.blank) throw new Error('Type which pages to use, for example 1-3, 7.')
      let list = o.pages?.trim() ? pagesOf(o, p) : o.do === 'keep' ? range(p.info.pages) : []
      if (o.do === 'drop') { const s = new Set(list); list = range(p.info.pages).filter(i => !s.has(i)) }
      if (o.blank) { const b = new Set(await call(c, 'blankPages', { id: p.id })); list = list.filter(i => !b.has(i)) }
      if (!list.length) throw new Error('That would leave no pages.')
      return call(c, 'assemble', { pages: list.map(page => ({ id: p.id, page })), name: stem(p.name) + '-pages.pdf' })
    }) },
  { id: 'rotate', cat: 'organize', icon: 'rotate', name: 'Turn pages', desc: 'Rotate some or all pages', input: 'pdf', words: 'rotate landscape portrait',
    options: [{ key: 'by', type: 'seg', label: 'Turn', default: 90, options: [[90, 'Right'], [270, 'Left'], [180, 'Upside down']] }, PAGES], action: 'Turn pages',
    run: (recs, o, ctx) => each(recs, ctx, (p, c) => { const s = new Set(pagesOf(o, p)); return call(c, 'assemble', { pages: range(p.info.pages).map(page => ({ id: p.id, page, rotate: s.has(page) ? o.by : 0 })), name: stem(p.name) + '-turned.pdf' }) }) },
  { id: 'mix', cat: 'organize', icon: 'shuffle', name: 'Mix fronts and backs', desc: 'Interleave two scans into one two-sided file', input: 'pdfs', min: 2, order: true, words: 'interleave alternate collate duplex',
    options: [{ key: 'rev', type: 'check', label: 'The second file is in reverse order', hint: 'Usual when you flip the stack and scan the backs', default: true }], action: 'Mix pages',
    async run(recs, o, ctx) {
      const ps = [], pages = []
      for (const r of recs) ps.push(await asPdf(r, ctx))
      const lists = ps.map((p, i) => { const l = range(p.info.pages).map(page => ({ id: p.id, page })); return i === 1 && o.rev ? l.reverse() : l })
      for (let i = 0; i < Math.max(...lists.map(l => l.length)); i++) for (const l of lists) if (l[i]) pages.push(l[i])
      return call(ctx, 'assemble', { pages, name: 'mixed.pdf' })
    } },
  { id: 'nup', cat: 'organize', icon: 'layout', name: 'Several pages per sheet', desc: 'Handouts with 2, 4, 6, 9 or 16 to a sheet', input: 'pdf', words: 'n-up handout 2up 4up contact sheet print',
    options: [{ key: 'n', type: 'select', label: 'Pages on each sheet', default: '2x1', options: [['2x1', '2'], ['1x2', '2, stacked'], ['2x2', '4'], ['3x2', '6'], ['3x3', '9'], ['4x4', '16']] }, { key: 'size', type: 'select', label: 'Sheet', default: 'a4', options: SIZE_OPTS }, { key: 'order', type: 'seg', label: 'Order', default: 'row', options: [['row', 'Across'], ['col', 'Down']] }, { key: 'border', type: 'check', label: 'Draw a line around each page', default: true }, { key: 'margin', type: 'number', label: 'Margin (points)', min: 0, max: 100, default: 18 }], action: 'Make handout',
    run: simple('nup', o => { const [c, r] = o.n.split('x').map(Number), s = SIZES[o.size]; return { cols: c, rows: r, size: c > r ? landscape(s) : s, order: o.order, border: o.border, margin: o.margin } }) },
  { id: 'booklet', cat: 'organize', icon: 'book', name: 'Booklet', desc: 'Order pages to print, fold and staple', input: 'pdf', words: 'imposition saddle stitch zine',
    options: [{ key: 'size', type: 'select', label: 'Sheet', default: 'a4', options: SIZE_OPTS }, { key: 'rtl', type: 'check', label: 'Reads right to left' }], note: 'Print on both sides, flipping on the short edge, then fold in half.', action: 'Make booklet',
    run: simple('booklet', o => ({ size: landscape(SIZES[o.size]), rtl: o.rtl })) },
  { id: 'spreads', cat: 'organize', icon: 'columns', name: 'Cut double pages', desc: 'Split scanned book spreads down the middle', input: 'pdf', words: 'spread half book scan two pages',
    options: [{ key: 'wide', type: 'check', label: 'Only cut pages wider than they are tall', default: true }, { key: 'rtl', type: 'check', label: 'Right-hand page comes first' }], action: 'Cut pages', run: simple('splitSpreads', o => ({ rtl: o.rtl, skipPortrait: o.wide })) },

  { id: 'edit', cat: 'edit', icon: 'pen', name: 'View and edit', desc: 'Change text, add notes, shapes, pictures and links', view: 'editor', input: 'pdf', words: 'annotate write text highlight draw reader open viewer comment whiteout link image' },
  { id: 'sign', cat: 'edit', icon: 'signature', name: 'Sign', desc: 'Draw, type or photograph your signature', view: 'editor', params: { tool: 'sign' }, input: 'pdf', words: 'signature initials' },
  { id: 'form', cat: 'edit', icon: 'form', name: 'Fill in a form', desc: 'Type into form fields and tick boxes', view: 'editor', params: { tool: 'select', form: true }, input: 'pdf', words: 'fields checkbox fillable' },
  { id: 'watermark', cat: 'edit', icon: 'stamp', name: 'Watermark', desc: 'Words or a logo across every page', input: 'pdf', words: 'stamp draft confidential logo',
    options: [{ key: 'kind', type: 'seg', label: 'Use', default: 'text', options: [['text', 'Words'], ['image', 'Picture']] }, { key: 'text', type: 'textarea', rows: 2, label: 'Words', default: 'CONFIDENTIAL', when: o => o.kind === 'text' }, { key: 'image', type: 'file', label: 'Picture', accept: 'image/*', when: o => o.kind === 'image' }, { ...FONT, when: o => o.kind === 'text' }, { key: 'size', type: 'range', label: 'Size', min: 8, max: 160, default: 60, when: o => o.kind === 'text' }, { key: 'color', type: 'color', label: 'Colour', default: '#c62828', when: o => o.kind === 'text' }, { key: 'width', type: 'range', label: 'Width', min: 5, max: 100, default: 40, show: v => v + '%', when: o => o.kind === 'image' },
      { key: 'layout', type: 'select', label: 'Position', default: 'center', options: [['center', 'Centre'], ['tile', 'Repeat over the page'], ['t-l', 'Top left'], ['t-c', 'Top centre'], ['t-r', 'Top right'], ['b-l', 'Bottom left'], ['b-c', 'Bottom centre'], ['b-r', 'Bottom right']] }, { key: 'angle', type: 'range', label: 'Angle', min: -90, max: 90, step: 5, default: 45, show: v => v + '°' }, { key: 'opacity', type: 'range', label: 'Opacity', min: 5, max: 100, step: 5, default: 25, show: v => v + '%' }, { key: 'under', type: 'check', label: 'Place behind the page content' }, PAGES], preview: true, action: 'Add watermark',
    async run(recs, o, ctx) { let image; if (o.kind === 'image') { if (!o.image) throw new Error('Choose a picture to use as the watermark.'); image = await imageBytes(o.image) } else if (!o.text?.trim()) throw new Error('Type the words for the watermark.'); return each(recs, ctx, (p, c) => call(c, 'watermark', { id: p.id, pages: pagesOf(o, p), text: o.text, image, size: o.size, family: o.family, bold: true, color: o.color, opacity: o.opacity / 100, angle: o.angle, layout: o.layout, under: o.under, width: o.width / 100 })) } },
  { id: 'numbers', cat: 'edit', icon: 'hash', name: 'Page numbers, headers, footers', desc: 'Numbers, dates, titles or Bates stamps', input: 'pdf', words: 'header footer bates numbering date',
    options: [{ key: 'template', type: 'select', label: 'Write', default: '{n}', options: [['{n}', '1'], ['{n} / {total}', '1 / 12'], ['Page {n} of {total}', 'Page 1 of 12'], ['custom', 'My own words']] }, { key: 'own', type: 'text', label: 'Your words', placeholder: 'Contract 88 - {n} - {date}', hint: '{n} number, {total} last number, {file} file name, {date} today', when: o => o.template === 'custom' }, { key: 'position', type: 'select', label: 'Position', default: 'b-c', options: [['b-l', 'Bottom left'], ['b-c', 'Bottom centre'], ['b-r', 'Bottom right'], ['t-l', 'Top left'], ['t-c', 'Top centre'], ['t-r', 'Top right']] }, { key: 'mirror', type: 'check', label: 'Swap sides on every second page' }, { key: 'start', type: 'number', label: 'First number', min: 0, default: 1 }, { key: 'digits', type: 'number', label: 'Pad with zeros to this many digits', min: 0, max: 10, default: 0 }, FONT, { key: 'size', type: 'number', label: 'Text size', min: 4, max: 72, default: 10 }, { key: 'color', type: 'color', label: 'Colour', default: '#000000' }, { key: 'margin', type: 'number', label: 'Distance from the edge (points)', min: 0, max: 200, default: 28 }, PAGES], preview: true, action: 'Add to pages',
    run: simple('numberPages', (o, p) => { const t = o.template === 'custom' ? o.own : o.template; if (!t?.trim()) throw new Error('Type what to write on the pages.'); return { pages: pagesOf(o, p), template: t, position: o.position, start: o.start, digits: o.digits, size: o.size, family: o.family, color: o.color, margin: o.margin, mirror: o.mirror } }) },
  { id: 'crop', cat: 'edit', icon: 'crop', name: 'Crop pages', desc: 'Trim margins by hand or automatically', view: 'crop', input: 'pdf', words: 'trim margins cut' },
  { id: 'resize', cat: 'edit', icon: 'resize', name: 'Change page size', desc: 'Fit every page to A4, Letter or a scale', input: 'pdf', words: 'scale paper a4 letter margin',
    options: [{ key: 'size', type: 'select', label: 'New size', default: 'a4', options: [...SIZE_OPTS, ['scale', 'Scale by a percentage']] }, { key: 'scale', type: 'number', label: 'Scale (%)', min: 5, max: 1000, default: 100, when: o => o.size === 'scale' }, { key: 'orient', type: 'seg', label: 'Direction', default: 'auto', options: [['auto', 'Match page'], ['portrait', 'Tall'], ['landscape', 'Wide']], when: o => o.size !== 'scale' }, { key: 'margin', type: 'number', label: 'Extra margin (points)', min: 0, max: 200, default: 0 }], note: 'Links and form fields are flattened into the page.', action: 'Change size',
    run: simple('resize', o => ({ size: SIZES[o.size] || SIZES.a4, scale: o.size === 'scale' ? o.scale / 100 : undefined, orient: o.orient, margin: o.margin })) },
  { id: 'overlay', cat: 'edit', icon: 'layers', name: 'Overlay a letterhead', desc: 'Lay one PDF over or under another', input: 'pdf', words: 'letterhead background stationery stamp',
    options: [{ key: 'top', type: 'file', label: 'Letterhead or overlay PDF', accept: '.pdf' }, { key: 'under', type: 'seg', label: 'Put it', default: true, options: [[true, 'Behind'], [false, 'On top']] }, { key: 'repeat', type: 'check', label: 'Repeat it on every page', default: true }], action: 'Combine',
    async run(recs, o, ctx) { if (!o.top) throw new Error('Choose the PDF to lay over your file.'); const st = await recFromResult({ name: o.top.name, blob: o.top, type: 'application/pdf' }); return each(recs, ctx, async (p, c) => { await load(st); return call(c, 'overlay', { id: p.id, stampId: st.id, under: o.under, repeat: o.repeat }) }) } },
  { id: 'bookmarks', cat: 'edit', icon: 'bookmark', name: 'Bookmarks', desc: 'Add, rename and order the outline', view: 'bookmarks', input: 'pdf', words: 'outline toc table of contents' },
  { id: 'colours', cat: 'edit', icon: 'palette', name: 'Change colours', desc: 'Greyscale, pure black text, or dark pages', input: 'pdf', words: 'grayscale greyscale invert dark mode black ink color',
    options: [{ key: 'mode', type: 'select', label: 'Make it', default: 'gray', options: [['gray', 'Greyscale'], ['black', 'Solid black text and lines'], ['invert', 'Light text on dark pages']] }], note: 'Text stays selectable. Links and form fields are flattened.', action: 'Change colours', run: simple('recolor', o => ({ mode: o.mode })) },

  { id: 'images2pdf', cat: 'to', icon: 'images', name: 'Pictures to PDF', desc: 'JPG, PNG, WebP and more, one or many', input: 'image', order: true, words: 'jpg to pdf png photo image',
    options: [{ key: 'page', type: 'select', label: 'Page size', default: 'fit', options: [['fit', 'Same as each picture'], ...SIZE_OPTS] }, { key: 'orient', type: 'seg', label: 'Direction', default: 'auto', options: [['auto', 'Match picture'], ['portrait', 'Tall'], ['landscape', 'Wide']], when: o => o.page !== 'fit' }, { key: 'fit', type: 'select', label: 'Picture', default: 'contain', options: [['contain', 'Fit inside the page'], ['cover', 'Fill the page, trimming edges'], ['actual', 'Actual size']], when: o => o.page !== 'fit' }, { key: 'perPage', type: 'select', label: 'Pictures on each page', default: 1, options: [[1, '1'], [2, '2'], [3, '3'], [4, '4']], when: o => o.page !== 'fit' }, { key: 'margin', type: 'number', label: 'Margin (points)', min: 0, max: 200, default: 0 }, { key: 'name', type: 'text', label: 'File name', default: 'pictures' }], action: 'Make PDF',
    async run(recs, o, ctx) { const images = []; for (let i = 0; i < recs.length; i++) { ctx.onProgress(i, recs.length * 2, 'Opening pictures'); images.push({ bytes: await imageBytes(recs[i].blob) }) } return call(ctx, 'imagesToPdf', { images, page: o.page === 'fit' ? 'fit' : SIZES[o.page], orient: o.orient, fit: o.fit, perPage: o.page === 'fit' ? 1 : o.perPage, margin: o.margin, name: (stem(o.name || '') || 'pictures') + '.pdf' }) } },
  { id: 'doc2pdf', cat: 'to', icon: 'fileType', name: 'Documents to PDF', desc: 'Word, Excel, PowerPoint, EPUB, HTML, text', input: 'doc', words: 'docx xlsx pptx word excel powerpoint epub html markdown csv txt convert',
    options: [{ key: 'size', type: 'select', label: 'Page size', default: 'own', options: [['own', 'As the document sets it'], ...SIZE_OPTS] }], note: 'Text, tables, pictures and basic styling carry over. Complex layouts, charts and unusual fonts are simplified.', action: 'Make PDF',
    async run(recs, o, ctx) { const files = []; for (let i = 0; i < recs.length; i++) { const r = await convertToPdf(recs[i], { size: SIZES[o.size] }, { signal: ctx.signal, onProgress: (d, t) => ctx.onProgress(i + Math.min(0.9, d / (t || 1)), recs.length) }); files.push(...r.files) } return { files } } },
  { id: 'write', cat: 'to', icon: 'type', name: 'Write a page', desc: 'Type or paste text, get a PDF', input: 'none', wide: true, words: 'text markdown create new blank letter note',
    options: [{ key: 'text', type: 'textarea', rows: 16, label: 'Your text', placeholder: '# A heading\n\nWrite here. **Bold**, *italic*, lists and tables work.', hint: 'Understands simple Markdown' }, { key: 'plain', type: 'check', label: 'Treat it as plain text' }, { key: 'size', type: 'select', label: 'Page size', default: 'a4', options: SIZE_OPTS }, { key: 'font', type: 'select', label: 'Font', default: 'sans-serif', options: [['sans-serif', 'Sans'], ['serif', 'Serif'], ['monospace', 'Typewriter']] }, { key: 'fs', type: 'number', label: 'Text size', min: 6, max: 40, default: 11 }, { key: 'name', type: 'text', label: 'File name', default: 'document' }], action: 'Make PDF',
    run(recs, o, ctx) { if (!o.text?.trim()) throw new Error('Type something first.'); return call(ctx, 'htmlToPdf', { parts: [o.plain ? textHtml(o.text) : markdown(o.text)], size: SIZES[o.size], margin: 56, css: PAGE_CSS + `body{font-family:${o.font};font-size:${o.fs}pt}${o.plain ? 'p{margin:0}' : ''}`, name: (stem(o.name || '') || 'document') + '.pdf' }) } },

  { id: 'pdf2img', cat: 'from', icon: 'image', name: 'PDF to pictures', desc: 'PNG, JPG, WebP or SVG of each page', input: 'pdf', words: 'jpg png svg webp export render',
    options: [{ key: 'format', type: 'seg', label: 'Format', default: 'png', options: [['png', 'PNG'], ['jpg', 'JPG'], ['webp', 'WebP'], ['svg', 'SVG']] }, { key: 'dpi', type: 'select', label: 'Resolution', default: 150, options: [[72, '72 dpi, screen'], [150, '150 dpi'], [300, '300 dpi, print'], [600, '600 dpi']], when: o => o.format !== 'svg' }, { key: 'quality', type: 'range', label: 'Quality', min: 30, max: 100, default: 88, when: o => o.format === 'jpg' || o.format === 'webp' }, { key: 'gray', type: 'check', label: 'Greyscale', when: o => ['png', 'jpg'].includes(o.format) }, PAGES], action: 'Make pictures',
    run: (recs, o, ctx) => each(recs, ctx, async (p, c) => { const r = await call(c, 'toImages', { id: p.id, pages: pagesOf(o, p), dpi: o.dpi, format: o.format, quality: o.quality, gray: o.gray && ['png', 'jpg'].includes(o.format) }); for (const f of r.files) if (f.raw) { f.bytes = await encode(f.raw, f.w, f.h, 'image/webp', o.quality / 100); if (f.bytes[0] !== 0x52) { f.name = f.name.replace(/webp$/, 'png'); f.type = 'image/png' } delete f.raw } return r }) },
  { id: 'pdf2word', cat: 'from', icon: 'fileText', name: 'PDF to Word', desc: 'Editable text, tables and pictures', input: 'pdf', words: 'docx convert editable',
    options: [PAGES, { key: 'headings', type: 'check', label: 'Turn large text into Word headings', default: true }], note: 'Scanned pages have no text to edit until you run Read text on them.', action: 'Make Word file',
    run: (recs, o, ctx) => each(recs, ctx, (p, c) => call(c, 'toOffice', { id: p.id, pages: pagesOf(o, p), format: 'docx', headings: o.headings })).then(empty) },
  { id: 'pdf2excel', cat: 'from', icon: 'table', name: 'PDF to Excel', desc: 'Pull tables into a spreadsheet or CSV', input: 'pdf', words: 'xlsx csv table extract data',
    options: [{ key: 'format', type: 'seg', label: 'Format', default: 'xlsx', options: [['xlsx', 'Excel'], ['csv', 'CSV']] }, PAGES], action: 'Make spreadsheet', run: (recs, o, ctx) => each(recs, ctx, (p, c) => call(c, 'toOffice', { id: p.id, pages: pagesOf(o, p), format: o.format })).then(empty) },
  { id: 'pdf2ppt', cat: 'from', icon: 'presentation', name: 'PDF to PowerPoint', desc: 'One page picture on each slide', input: 'pdf', words: 'pptx slides', options: [PAGES, { key: 'dpi', type: 'select', label: 'Picture detail', default: 150, options: [[110, 'Small file'], [150, 'Normal'], [220, 'Sharp']] }], action: 'Make slides', run: simple('toOffice', (o, p) => ({ pages: pagesOf(o, p), format: 'pptx', dpi: o.dpi })) },
  { id: 'pdf2text', cat: 'from', icon: 'textIcon', name: 'PDF to text', desc: 'Plain text, Markdown or a web page', input: 'pdf', words: 'txt markdown html copy extract',
    options: [{ key: 'format', type: 'seg', label: 'Format', default: 'txt', options: [['txt', 'Text'], ['md', 'Markdown'], ['html', 'HTML']] }, PAGES], action: 'Get text', run: (recs, o, ctx) => each(recs, ctx, (p, c) => call(c, 'toText', { id: p.id, pages: pagesOf(o, p), format: o.format })).then(empty) },
  { id: 'extractimg', cat: 'from', icon: 'imageDown', name: 'Take out the pictures', desc: 'Save every picture inside a PDF', input: 'pdf', words: 'extract images photos', options: [{ key: 'min', type: 'number', label: 'Ignore pictures smaller than (pixels)', min: 1, default: 32 }], action: 'Take out pictures', run: (recs, o, ctx) => simple('extractImages', () => ({ min: o.min }))(recs, o, ctx).then(r => { if (!r.files.length) throw new Error('There are no pictures of that size in this file.'); return r }) },

  { id: 'protect', cat: 'secure', icon: 'lock', name: 'Lock with a password', desc: 'AES-256 encryption and permissions', input: 'pdf', words: 'encrypt password secure permissions',
    options: [{ key: 'user', type: 'password', label: 'Password to open' }, { key: 'again', type: 'password', label: 'Type it again' }, { key: 'more', type: 'check', label: 'Limit what readers can do' }, { key: 'owner', type: 'password', label: 'Password to change these limits', when: o => o.more }, { key: 'print', type: 'check', label: 'Allow printing', default: true, when: o => o.more }, { key: 'copy', type: 'check', label: 'Allow copying text', when: o => o.more }, { key: 'fill', type: 'check', label: 'Allow filling in forms and commenting', default: true, when: o => o.more }, { key: 'modify', type: 'check', label: 'Allow changing pages', when: o => o.more }], note: 'If you forget the password, nobody can open the file, including this app.', action: 'Lock file',
    run(recs, o, ctx) {
      if (!o.user && !(o.more && o.owner)) throw new Error('Type a password.')
      if ((o.user || '') !== (o.again || '')) throw new Error('The two passwords are not the same.')
      if (o.more && !o.owner) throw new Error('Limits need their own password, or anyone could remove them.')
      if (o.more && o.owner === o.user) throw new Error('Use a different password for the limits. With the same one, anyone who can open the file can remove them.')
      const allow = o.more ? { print: o.print, copy: o.copy, fill: o.fill, annotate: o.fill, modify: o.modify, assemble: o.modify } : { print: true, copy: true, fill: true, annotate: true, modify: true, assemble: true }
      passwords.add(o.user || o.owner)
      return simple('protect', () => ({ user: o.user || '', owner: o.more ? o.owner : '', allow }))(recs, o, ctx)
    } },
  { id: 'unlock', cat: 'secure', icon: 'unlock', name: 'Remove a password', desc: 'For files you can already open', input: 'pdf', words: 'decrypt unlock', options: [], note: 'You will be asked for the password if the file needs one. Only unlock files you have the right to change.', action: 'Unlock', run: (recs, o, ctx) => { return each(recs, ctx, (p, c) => { if (!p.info.encrypted) throw new Error(`"${p.name}" is not locked.`); return call(c, 'unlock', { id: p.id }) }) } },
  { id: 'redact', cat: 'secure', icon: 'redact', name: 'Black out text', desc: 'Remove words and picture areas for good', view: 'editor', params: { tool: 'redact' }, input: 'pdf', words: 'redact censor hide remove private' },
  { id: 'clean', cat: 'secure', icon: 'eraser', name: 'Remove hidden data', desc: 'Author, scripts, attachments, comments', input: 'pdf', words: 'metadata sanitize privacy strip',
    options: [{ key: 'meta', type: 'check', label: 'Title, author, dates and software', default: true }, { key: 'scripts', type: 'check', label: 'Scripts and automatic actions', default: true }, { key: 'files', type: 'check', label: 'Attached files', default: true }, { key: 'annots', type: 'check', label: 'Comments and markup' }, { key: 'links', type: 'check', label: 'Links' }, { key: 'forms', type: 'check', label: 'Form fields', hint: 'Answers stay visible but can no longer be edited' }], action: 'Remove', run: (recs, o, ctx) => simple('sanitize', () => o)(recs, o, ctx) },
  { id: 'flatten', cat: 'secure', icon: 'flatten', name: 'Flatten', desc: 'Fix comments and form answers in place', input: 'pdf', words: 'bake lock annotations form', options: [{ key: 'annots', type: 'check', label: 'Comments and markup', default: true }, { key: 'forms', type: 'check', label: 'Form fields', default: true }], action: 'Flatten', run: simple('flatten', o => ({ annots: o.annots, forms: o.forms })) },

  { id: 'compress', cat: 'fix', icon: 'shrink', name: 'Shrink file size', desc: 'Smaller pictures and fonts, same pages', input: 'pdf', words: 'compress reduce optimize email smaller',
    options: [{ key: 'level', type: 'select', label: 'How much', default: 'balanced', options: [['light', 'A little: print quality'], ['balanced', 'Balanced: good on screen and paper'], ['strong', 'A lot: fine on screen'], ['extreme', 'As small as possible'], ['target', 'Down to a size I choose']] }, { key: 'kb', type: 'number', label: 'Largest size (KB)', min: 10, default: 500, when: o => o.level === 'target' }], action: 'Shrink',
    async run(recs, o, ctx) { let before = 0, after = 0, missed = false; const r = await each(recs, ctx, async (p, c) => { const q = await call(c, 'compress', o.level === 'target' ? { id: p.id, target: o.kb * 1024 } : { id: p.id, level: o.level }); before += q.before; after += q.after; missed ||= q.missed; return q }); const pc = Math.round((1 - after / before) * 100); return { files: r.files, note: pc < 1 ? 'This file is already as small as it gets without losing pages.' : `${fmtSize(before)} is now ${fmtSize(after)}, ${pc}% smaller.${missed ? ' The size you asked for could not be reached.' : ''}` } } },
  { id: 'repair', cat: 'fix', icon: 'wrench', name: 'Repair', desc: 'Rebuild a PDF that will not open', input: 'raw', words: 'fix damaged corrupt recover', options: [], action: 'Repair', async run(recs, o, ctx) { const files = []; let pages = 0; for (const r of recs) { const q = await call(ctx, 'repair', { bytes: new Uint8Array(await r.blob.arrayBuffer()), name: r.name, password: r.password }); files.push(...q.files); pages += q.pages } return { files, note: `Rebuilt with ${plural(pages, 'page')}.` } } },
  { id: 'props', cat: 'fix', icon: 'info', name: 'Title and properties', desc: 'See and edit title, author and keywords', input: 'pdf', single: true, words: 'metadata info author title', load: async p => { const m = await engine.call('metadata', { id: p.id }); return { Title: m.Title, Author: m.Author, Subject: m.Subject, Keywords: m.Keywords, Creator: m.Creator, Producer: m.Producer, $about: [m.format, m.encryption && m.encryption !== 'None' ? 'Encrypted: ' + m.encryption : 'Not encrypted', plural(p.info.pages, 'page'), fmtSize(p.size)].join('  ·  ') } },
    options: ['Title', 'Author', 'Subject', 'Keywords', 'Creator', 'Producer'].map(k => ({ key: k, type: 'text', label: { Creator: 'Made with', Producer: 'PDF software' }[k] || k })), action: 'Save', run: simple('setMetadata', o => ({ values: Object.fromEntries(['Title', 'Author', 'Subject', 'Keywords', 'Creator', 'Producer'].map(k => [k, o[k] || ''])) })) },
  { id: 'attach', cat: 'fix', icon: 'paperclip', name: 'Attachments', desc: 'Add, save or remove files inside a PDF', view: 'attachments', input: 'pdf', words: 'embed files portfolio' },
  { id: 'compare', cat: 'fix', icon: 'diff', name: 'Compare two files', desc: 'See what changed, side by side', view: 'compare', input: 'pdfs', words: 'difference diff versions changes' },
]
const empty = r => ({ files: r.files, text: r.files.length === 1 && r.last.text ? r.last.text : null, note: r.last.empty ? 'No text was found. If these pages are scans, run Read text first.' : null })
export const toolById = id => TOOLS.find(t => t.id === id)
/** Whether a set of files on the desk makes sense for a tool. */
export function suits(tool, files) {
  if (!files.length || tool.input === 'none') return true
  if (tool.input === 'image') return files.some(f => f.kind === 'image')
  if (tool.input === 'doc') return files.some(f => f.kind === 'doc')
  if (tool.input === 'raw') return files.some(f => f.kind === 'pdf')
  return true
}
export const usable = (tool, f) => tool.input === 'image' ? f.kind === 'image' : tool.input === 'doc' ? f.kind === 'doc' : tool.input === 'raw' ? f.kind === 'pdf' : !f.broken
