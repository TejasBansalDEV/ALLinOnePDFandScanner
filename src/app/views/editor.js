// View, annotate, change text, fill forms, sign and redact.
import { h, clear, icon, ibtn, btn, form, clamp, uid, fail, toast, ask, menu, pickFiles, prefs, stem, plural } from '../lib.js'
import { drawPage, thumb, imageBytes, bitmap } from '../files.js'
import { engine } from '../engine.js'
import { oneFile } from './one.js'
import { chooseSignature } from './sign.js'
import { resultDialog, working } from './tool.js'

const NS = 'http://www.w3.org/2000/svg', FONTS = { sans: 'Helvetica, Arial, "Liberation Sans", sans-serif', serif: '"Times New Roman", Times, "Liberation Serif", serif', mono: '"Courier New", Courier, "Liberation Mono", monospace' }
const svg = (tag, a, ...kids) => { const e = document.createElementNS(NS, tag); for (const k in a) if (a[k] != null) e.setAttribute(k, a[k]); e.append(...kids); return e }
const COLORS = ['#111111', '#c62828', '#1f5fbf', '#1b7f3b', '#e07b00', '#7a3fb0', '#ffffff'], MARKS = ['#ffe13a', '#8ff0a4', '#8fd3ff', '#ffb0d0', '#ffc078']
const TOOLS = [['select', 'pointer', 'Select'], ['retext', 'textCursor', 'Edit text'], ['text', 'addText', 'Add text'], '-', ['highlight', 'highlighter', 'Mark'], ['ink', 'pencil', 'Draw'], ['shape', 'square', 'Shapes'], '-', ['sign', 'signature', 'Sign'], ['image', 'image', 'Picture'], ['stamp', 'check', 'Stamps'], ['note', 'note', 'Note'], ['link', 'link', 'Link'], '-', ['cover', 'cover', 'Cover'], ['redact', 'redact', 'Black out'], ['erase', 'eraser', 'Rub out']]
const HINTS = { select: 'Click a mark to change it. Drag across words to copy, highlight or black them out.', retext: 'Click a line of text to change it. The replacement uses the closest standard font.', text: 'Click where the text should start.', highlight: 'Drag across words. On a scan, drag a box.', underline: 'Drag across words.', strike: 'Drag across words.', ink: 'Draw on the page.', rect: 'Drag to draw.', ellipse: 'Drag to draw.', line: 'Drag to draw.', arrow: 'Drag from the tail to the point.', cover: 'Drag over an area to paint it out. The content underneath stays in the file, so use Black out for anything private.', redact: 'Drag across words or draw a box. When you save, everything under the black is deleted from the file.', note: 'Click where the note belongs.', link: 'Drag a box, then type the address.', erase: 'Click a mark you added to remove it.' }

const box = t => t.rect ? [Math.min(t.rect[0], t.rect[2]), Math.min(t.rect[1], t.rect[3]), Math.max(t.rect[0], t.rect[2]), Math.max(t.rect[1], t.rect[3])] : t.rects ? [Math.min(...t.rects.map(r => r[0])), Math.min(...t.rects.map(r => r[1])), Math.max(...t.rects.map(r => r[2])), Math.max(...t.rects.map(r => r[3]))] : t.paths ? (p => [Math.min(...p.map(q => q[0])), Math.min(...p.map(q => q[1])), Math.max(...p.map(q => q[0])), Math.max(...p.map(q => q[1]))])(t.paths.flat()) : [t.x, t.y, t.x + (t.w || 20), t.y + (t.h || 20)]
function refit(t, a, b) { // move and scale an item from box a to box b
  const sx = (b[2] - b[0]) / Math.max(0.01, a[2] - a[0]), sy = (b[3] - b[1]) / Math.max(0.01, a[3] - a[1]), P = ([x, y]) => [b[0] + (x - a[0]) * sx, b[1] + (y - a[1]) * sy], R = r => [...P([r[0], r[1]]), ...P([r[2], r[3]])]
  if (t.rect) t.rect = R(t.rect); else if (t.rects) t.rects = t.rects.map(R); else if (t.paths) t.paths = t.paths.map(p => p.map(P)); else { [t.x, t.y] = [b[0], b[1]]; if (t.w) { t.w = b[2] - b[0]; t.h = b[3] - b[1] } }
  if (t.baseline != null) t.baseline += b[1] - a[1]
}

export const editor = (root, tool, params) => oneFile(root, tool, params, ({ body, rec, slot, right, name }) => {
  root.classList.add('ed-full')
  const n = rec.info.pages, sizes = rec.info.sizes, items = {}, fieldVals = {}, assets = {}, sheets = [], lineCache = {}
  let mode = 'select', shapeKind = 'rect', z = 1, zoomMode = 'width', sel = null, past = [], future = [], cur = 0, hits = [], hit = -1, editing = null, dead = false, side = innerWidth > 860 ? 'pages' : null
  const S = Object.assign({ text: { color: '#111111', size: 14, family: 'sans', align: 'left' }, highlight: { color: '#ffe13a' }, underline: { color: '#c62828' }, strike: { color: '#c62828' }, ink: { color: '#1f5fbf', width: 2, opacity: 1 }, shape: { color: '#c62828', width: 2 }, cover: { fill: '#ffffff' }, note: { color: '#ffd23f' } }, structuredClone(prefs.get('edit', {})))
  const strip = h('div', { class: 'tb', role: 'toolbar', 'aria-label': 'Tools' }), find = h('div', { class: 'sbar', hidden: true }), top = h('div', {}, strip, find), thumbs = h('nav', { class: 'thumbs', 'aria-label': 'Pages' }), scroll = h('div', { class: 'mat canvas', tabIndex: -1 }), props = h('aside', { class: 'props' }), ed = h('div', { class: 'ed' }, thumbs, scroll, props)
  body.append(top, ed)
  const on = i => items[i] ||= [], count = () => Object.values(items).reduce((a, l) => a + l.length, 0) + Object.keys(fieldVals).length

  /* ---------- history ---------- */
  const snap = () => structuredClone({ items, fieldVals })
  const keep = () => { past.push(snap()); if (past.length > 80) past.shift(); future = []; dirty() }
  const back = (from, to) => { if (!from.length) return; stopEdit(); to.push(snap()); const s = from.pop(); for (const k in items) delete items[k]; for (const k in fieldVals) delete fieldVals[k]; Object.assign(items, s.items); Object.assign(fieldVals, s.fieldVals); sel = null; for (const sh of sheets) if (sh.live) { paintItems(sh.i); paintFields(sh) } dirty(); panel() }
  const undoB = ibtn('undo', 'Undo', () => back(past, future)), redoB = ibtn('redo', 'Redo', () => back(future, past))
  const dirty = () => { undoB.disabled = !past.length; redoB.disabled = !future.length; root.toggleAttribute('data-dirty', past.length > 0) }

  /* ---------- pages ---------- */
  const near = new IntersectionObserver(list => { for (const e of list) e.isIntersecting ? wake(e.target.$s) : rest(e.target.$s) }, { root: scroll, rootMargin: '900px 0px' })
  for (let i = 0; i < n; i++) {
    const s = { i, w: sizes[i][0], h: sizes[i][1], live: false }
    s.canvas = h('canvas'); s.hits = h('div', { class: 'layer' }); s.sels = h('div', { class: 'layer' }); s.links = h('div', { class: 'layer' }); s.lines = h('div', { class: 'layer lines' }); s.marks = svg('svg', { class: 'marks', viewBox: `0 0 ${s.w} ${s.h}` }); s.objs = h('div', { class: 'layer objs' }); s.fields = h('div', { class: 'layer objs' })
    s.el = h('div', { class: 'sheet', 'aria-label': `Page ${i + 1}` }, s.canvas, s.hits, s.sels, s.links, s.lines, s.marks, s.fields, s.objs); s.el.$s = s; s.el.dataset.tool = 'select'
    sheets.push(s); scroll.append(s.el)
    s.el.addEventListener('pointerdown', e => press(e, s))
    s.el.addEventListener('dblclick', e => { if (!e.target.closest('.obj,.fld')) pickWord(e, s) })
    s.el.addEventListener('pointermove', e => { if (e.pointerType === 'mouse' && !e.buttons) s.el.classList.toggle('overtext', ['select', 'highlight', 'underline', 'strike', 'redact'].includes(mode) && !!nearest(s, at(e, s), 3)) })
  }
  const layers = s => [s.hits, s.sels, s.links, s.lines, s.objs, s.fields]
  function setZoom(v, m = null) {
    const rel = cur, off = sheets[rel] ? (scroll.scrollTop - sheets[rel].el.offsetTop) / z : 0
    zoomMode = m; z = clamp(v, 0.15, 6)
    for (const s of sheets) { s.el.style.width = s.w * z + 'px'; s.el.style.height = s.h * z + 'px'; s.el.style.setProperty('--z', z); for (const l of layers(s)) l.style.transform = `scale(${z})`; if (s.live) sharpen(s) }
    if (sheets[rel]) scroll.scrollTop = sheets[rel].el.offsetTop + off * z
    zoomT.textContent = Math.round(z * 100) + '%'
  }
  const fitWidth = () => setZoom(Math.min(2.2, (scroll.clientWidth - (innerWidth > 860 ? 48 : 26)) / Math.max(...sizes.map(s => s[0]))), 'width')
  const sharpen = s => { clearTimeout(s.t); s.t = setTimeout(async () => { if (!s.live || dead) return; const want = Math.min(4200, Math.round(s.w * z * Math.min(2, devicePixelRatio || 1))); if (s.px === want) return; s.px = want; try { const c = h('canvas'); await drawPage(rec, s.i, c, want); if (s.px === want && s.live) { s.canvas.width = c.width; s.canvas.height = c.height; s.canvas.getContext('2d').drawImage(c, 0, 0) } } catch (e) { if (!dead) console.error(e) } }, s.px ? 140 : 0) }
  async function wake(s) {
    if (s.live) return
    s.live = true; sharpen(s); paintItems(s.i)
    try {
      const [l, k, f] = await Promise.all([lineCache[s.i] ||= engine.call('textLines', { id: rec.id, page: s.i }), engine.call('links', { id: rec.id, page: s.i }), rec.info.hasForm ? engine.call('fields', { id: rec.id, page: s.i }) : []])
      if (!s.live || dead) return
      s.text = l; s.flds = f; s.el.dataset.text = l.length; paintLines(s); paintHits(s); paintFields(s)
      s.links.replaceChildren(...k.filter(q => q.uri || q.page >= 0).map(q => { const a = h('a', { class: 'lnk', title: q.uri || `Page ${q.page + 1}`, href: q.uri && /^(https?|mailto|tel):/i.test(q.uri) ? q.uri : null, target: '_blank', rel: 'noreferrer noopener', onpointerdown: e => e.stopPropagation(), onclick: e => { if (q.page >= 0) { e.preventDefault(); goto(q.page) } } }); put(a, q.rect); return a }))
    } catch (e) { if (!dead) fail(e) }
  }
  const rest = s => { if (!s.live || (sel && sel.page === s.i)) return; s.live = false; s.px = 0; s.canvas.width = s.canvas.height = 0; for (const l of layers(s)) clear(l); clear(s.marks) }
  const put = (el, r) => Object.assign(el.style, { left: r[0] + 'px', top: r[1] + 'px', width: r[2] - r[0] + 'px', height: r[3] - r[1] + 'px' })
  const goto = (i, y = 0) => { scroll.scrollTop = sheets[clamp(i, 0, n - 1)].el.offsetTop - 12 + y * z }
  const meas = document.createElement('canvas').getContext('2d'), fontCss = t => `${t.italic ? 'italic ' : ''}${t.bold ? 'bold ' : ''}${t.size}px ${FONTS[t.family] || FONTS.sans}`
  scroll.addEventListener('scroll', () => { const m = scroll.scrollTop + scroll.clientHeight * 0.4, i = Math.max(0, sheets.findLastIndex(s => s.el.offsetTop <= m)); if (i !== cur) { cur = i; mark() } hideFloat() }, { passive: true })
  const mark = () => { pageIn.value = cur + 1; thumbs.querySelector('.on')?.classList.remove('on'); const t = thumbs.querySelector(`[data-p="${cur}"]`); t?.classList.add('on'); t?.scrollIntoView({ block: 'nearest' }) }
  scroll.addEventListener('wheel', e => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); setZoom(z * Math.exp(-e.deltaY / 300)) } }, { passive: false })

  /* ---------- drawing what was added ---------- */
  function markup(t) {
    const g = svg('g', { class: 'm', opacity: t.opacity ?? 1 }), c = t.color
    if (t.kind === 'mark') for (const r of t.rects) {
      const w = r[2] - r[0], hh = r[3] - r[1]
      if (t.style === 'highlight') { g.append(svg('rect', { x: r[0], y: r[1], width: w, height: hh, fill: c })); g.style.mixBlendMode = 'multiply' } else { const y = t.style === 'underline' ? r[3] - hh * 0.1 : r[1] + hh * 0.55; g.append(svg('path', { d: `M${r[0]} ${y}H${r[2]}`, stroke: c, 'stroke-width': Math.max(0.8, hh * 0.07) }), svg('rect', { x: r[0], y: r[1], width: w, height: hh, fill: 'transparent' })) }
    }
    if (t.kind === 'ink') for (const p of t.paths) { const d = p.length < 2 ? `M${p[0]}l.01 0` : 'M' + p[0] + p.slice(1).map((q, i) => i < p.length - 2 ? `Q${q} ${(q[0] + p[i + 2][0]) / 2},${(q[1] + p[i + 2][1]) / 2}` : `L${q}`).join(''); g.append(svg('path', { d, stroke: c, 'stroke-width': t.width, fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }), svg('path', { d, stroke: 'transparent', 'stroke-width': t.width + 10, fill: 'none' })) }
    if (t.kind === 'cover' || t.kind === 'redact') { const r = box(t); g.append(svg('rect', { x: r[0], y: r[1], width: r[2] - r[0], height: r[3] - r[1], fill: t.kind === 'redact' ? '#000' : t.fill, stroke: t.kind === 'cover' ? '#9aa' : 'none', 'stroke-width': 0.4, 'stroke-dasharray': '2 2' })) }
    if (t.kind === 'link') { const r = box(t); g.append(svg('rect', { x: r[0], y: r[1], width: r[2] - r[0], height: r[3] - r[1], fill: 'rgba(31,95,191,.12)', stroke: '#1f5fbf', 'stroke-width': 1 })) }
    if (t.kind === 'shape') {
      const r = box(t), w = t.width, [a, b, d, e] = t.rect, o = { stroke: c, 'stroke-width': w, fill: t.fill || 'transparent' }
      if (t.shape === 'rect') g.append(svg('rect', { x: r[0] + w / 2, y: r[1] + w / 2, width: Math.max(0, r[2] - r[0] - w), height: Math.max(0, r[3] - r[1] - w), ...o }))
      else if (t.shape === 'ellipse') g.append(svg('ellipse', { cx: (r[0] + r[2]) / 2, cy: (r[1] + r[3]) / 2, rx: Math.max(0, (r[2] - r[0] - w) / 2), ry: Math.max(0, (r[3] - r[1] - w) / 2), ...o }))
      else { g.append(svg('path', { d: `M${a} ${b}L${d} ${e}`, stroke: c, 'stroke-width': w }), svg('path', { d: `M${a} ${b}L${d} ${e}`, stroke: 'transparent', 'stroke-width': w + 10 })); if (t.shape === 'arrow') { const an = Math.atan2(e - b, d - a), k = Math.max(6, w * 5), P = q => `${d - k * Math.cos(an + q)} ${e - k * Math.sin(an + q)}`; g.append(svg('path', { d: `M${d} ${e}L${P(0.5)}L${P(-0.5)}Z`, fill: c, stroke: c, 'stroke-width': w, 'stroke-linejoin': 'round' })) } }
    }
    return g
  }
  function object(t, s) {
    const o = h('div', { class: 'obj ' + t.kind }), chosen = sel?.item === t
    if (t.kind === 'image') o.append(h('img', { src: assets[t.asset].url, alt: '', draggable: false }))
    if (t.kind === 'note') { o.title = t.text; o.append(icon('note', 16)) }
    if (t.kind === 'text' || t.kind === 'retext') {
      const e = h('div', { class: 'txt', spellcheck: false }); e.textContent = t.text
      Object.assign(e.style, { font: fontCss(t), lineHeight: '1.2', color: t.color, textAlign: t.align || 'left', background: t.bg || (t.kind === 'retext' ? t.back : ''), textDecoration: t.underline ? 'underline' : '', whiteSpace: t.auto || t.kind === 'retext' ? 'pre' : '', width: t.auto || t.kind === 'retext' ? 'max-content' : '' })
      o.append(e); o.$txt = e
      if (t.kind === 'retext') { o.style.transformOrigin = '0 0'; o.style.transform = `scaleX(${t.sx || 1})`; e.style.minWidth = (t.span / (t.sx || 1)) + 'px' }
    }
    put(o, [t.x, t.y, t.x + (t.w || 20), t.y + (t.h || 20)])
    if (t.auto || t.kind === 'retext') { o.style.width = 'max-content'; o.style.height = 'auto' } else if (t.kind === 'text') o.style.height = 'auto'
    if (t.rotate) o.style.transform = `rotate(${t.rotate}deg)`
    if (t.opacity != null) o.style.opacity = t.opacity
    if (chosen) frameOn(o, t, s)
    o.addEventListener('pointerdown', e => { if (e.button) return; if (editing?.t === t) return e.stopPropagation(); if (mode === 'erase') { e.stopPropagation(); return drop(t, s.i) } if (!['select', 'text', 'retext'].includes(mode)) return; e.stopPropagation(); if (!chosen) { select(t, s.i); s.objs.querySelector('.obj.sel')?.$move?.(e) } })
    o.addEventListener('dblclick', e => { e.stopPropagation(); if (t.kind === 'text' || t.kind === 'retext') edit(t, s.i); if (t.kind === 'note') renote(t, s.i) })
    return o
  }
  /** Selection frame with move, resize and turn handles. */
  function frameOn(o, t, s) {
    o.classList.add('sel')
    const isText = t.kind === 'text' || t.kind === 'retext', grips = []
    if (t.kind !== 'note' && t.kind !== 'retext') grips.push(h('i', { class: 'grip ' + (isText ? 'e' : 'se') }))
    if (t.kind === 'image') grips.push(h('i', { class: 'grip r' }))
    o.append(...grips)
    const live = () => { if (o.parentNode) Object.assign(o.style, { left: box(t)[0] + 'px', top: box(t)[1] + 'px', ...(t.w && !t.auto && t.kind !== 'retext' ? { width: t.w + 'px', height: isText ? 'auto' : t.h + 'px' } : {}) }); if (!t.w) paintMarks(s) }
    const start = e => {
      e.preventDefault(); e.stopPropagation()
      const c = e.target.classList || [], how = c.contains?.('grip') ? (c.contains('r') ? 'turn' : 'size') : 'move', b = box(t), r = o.getBoundingClientRect()
      let first = true
      const st = { x: e.clientX, y: e.clientY, b, how, id: e.pointerId, cx: r.left + r.width / 2, cy: r.top + r.height / 2, r0: t.rotate || 0 }
      const mv = ev => {
        if (ev.pointerId !== st.id) return
        const dx = (ev.clientX - st.x) / z, dy = (ev.clientY - st.y) / z
        if (first && Math.hypot(dx, dy) * z < 3) return
        if (first) { keep(); first = false }
        if (how === 'turn') { let a = Math.atan2(ev.clientY - st.cy, ev.clientX - st.cx) * 180 / Math.PI + 90; a = Math.round(a); if (Math.abs(((a % 90) + 90) % 90 - 0) < 4) a = Math.round(a / 90) * 90; t.rotate = ((a % 360) + 360) % 360; o.style.transform = `rotate(${t.rotate}deg)`; return }
        const cb = box(t)
        if (how === 'move') refit(t, cb, [st.b[0] + dx, st.b[1] + dy, st.b[0] + dx + (cb[2] - cb[0]), st.b[1] + dy + (cb[3] - cb[1])])
        else if (isText) { if (t.auto) { t.auto = false; o.$txt.style.whiteSpace = ''; o.$txt.style.width = '' } t.w = Math.max(12, st.b[2] - st.b[0] + dx); o.style.width = t.w + 'px'; t.h = o.offsetHeight } else {
          const w0 = st.b[2] - st.b[0], h0 = st.b[3] - st.b[1]; let w = Math.max(6, w0 + dx), hh = Math.max(6, h0 + dy)
          if (t.kind === 'image' && !ev.shiftKey) { const k = Math.max(w / w0, hh / h0); w = w0 * k; hh = h0 * k }
          refit(t, cb, [st.b[0], st.b[1], st.b[0] + w, st.b[1] + hh])
          if (!t.w) Object.assign(o.style, { width: w + 'px', height: hh + 'px' })
        }
        live()
      }
      const up = ev => { if (ev.pointerId !== st.id) return; removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); if (!first) { paintItems(s.i); panel() } }
      addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', up)
    }
    o.$move = start; o.addEventListener('pointerdown', e => { if (!e.button && editing?.t !== t && mode !== 'erase') start(e) })
  }
  const paintMarks = s => s.marks.replaceChildren(...on(s.i).filter(t => !['text', 'retext', 'image', 'note'].includes(t.kind)).map(t => { const g = markup(t); g.addEventListener('pointerdown', e => { if (e.button) return; if (mode === 'erase') { e.stopPropagation(); drop(t, s.i) } else if (mode === 'select') { e.stopPropagation(); select(t, s.i); s.objs.querySelector('.obj.sel')?.$move?.(e) } }); return g }))
  function paintItems(i) {
    const s = sheets[i]
    if (!s.live) return
    paintMarks(s)
    s.objs.replaceChildren(...on(i).filter(t => ['text', 'retext', 'image', 'note'].includes(t.kind)).map(t => object(t, s)))
    if (sel?.page === i && !['text', 'retext', 'image', 'note'].includes(sel.item.kind)) { const o = h('div', { class: 'obj' }); put(o, box(sel.item)); frameOn(o, sel.item, s); s.objs.append(o) }
  }
  function select(t, i) { stopEdit(); const old = sel?.page; sel = t ? { item: t, page: i } : null; if (old != null && old !== i) paintItems(old); if (i != null) paintItems(i); panel() }
  const drop = (t, i) => { keep(); items[i] = on(i).filter(q => q !== t); if (sel?.item === t) sel = null; paintItems(i); panel() }
  const addItem = (i, t, chosen = true) => { keep(); on(i).push(t); if (chosen) { sel = { item: t, page: i } } paintItems(i); panel(); return t }

  /* ---------- typing ---------- */
  function edit(t, i, fresh) {
    select(t, i)
    const s = sheets[i], o = s.objs.querySelector('.obj.sel'), e = o?.$txt
    if (!e) return
    const was = t.text; let saved = !!fresh
    o.classList.add('edit'); o.querySelectorAll('.grip').forEach(g => g.remove())
    try { e.contentEditable = 'plaintext-only' } catch { e.contentEditable = 'true' }
    editing = { t, i, e, o, fresh }
    const read = () => e.innerText.replace(/\r/g, '').replace(/\n$/, '')
    e.addEventListener('input', () => { if (!saved) { past.push(snap()); future = []; dirty(); saved = true } t.text = read(); if (t.kind === 'retext') t.text = t.text.replace(/\n/g, ' ') })
    e.addEventListener('keydown', ev => { ev.stopPropagation(); if (ev.key === 'Escape' || (ev.key === 'Enter' && t.kind === 'retext')) { ev.preventDefault(); if (ev.key === 'Escape' && !fresh) { t.text = was } stopEdit() } })
    e.addEventListener('paste', ev => { ev.stopPropagation(); if (e.contentEditable === 'true') { ev.preventDefault(); document.execCommand('insertText', false, ev.clipboardData.getData('text/plain')) } })
    e.focus(); const r = document.createRange(); r.selectNodeContents(e); if (!(fresh && t.kind === 'retext')) r.collapse(false); const g = getSelection(); g.removeAllRanges(); g.addRange(r)
  }
  function stopEdit() {
    if (!editing) return
    const { t, i, e, o } = editing; editing = null
    e.contentEditable = 'false'; e.blur(); getSelection().removeAllRanges(); t.w = o.offsetWidth; t.h = o.offsetHeight
    if (!t.text.trim() && t.kind === 'text') { items[i] = on(i).filter(q => q !== t); sel = null } else if (t.kind === 'retext' && t.text === t.was) { items[i] = on(i).filter(q => q !== t); sel = null }
    paintItems(i); paintLines(sheets[i]); panel()
  }
  /** Where the browser wrapped the text, so the PDF breaks lines in the same places. */
  function wrapped(t) {
    if (t.auto || t.kind === 'retext') return t.text.split('\n')
    const e = h('div', { style: { position: 'fixed', left: 0, top: 0, visibility: 'hidden', width: t.w + 'px', font: fontCss(t), lineHeight: '1.2', whiteSpace: 'pre-wrap', overflowWrap: 'break-word' } }); document.body.append(e)
    const out = [], r = document.createRange()
    for (const para of t.text.split('\n')) {
      e.textContent = para; const nd = e.firstChild; if (!nd) { out.push(''); continue }
      let line = '', y = null
      for (let k = 0; k < para.length;) { const len = para.codePointAt(k) > 0xffff ? 2 : 1; r.setStart(nd, k); r.setEnd(nd, k + len); const q = r.getClientRects(), top = q.length ? q[q.length - 1].top : y; if (y != null && top > y + t.size * 0.5) { out.push(line.trimEnd()); line = '' } y = top; line += para.slice(k, k + len); k += len }
      out.push(line)
    }
    e.remove(); return out
  }
  function paintLines(s) {
    if (mode !== 'retext' || !s.text) return clear(s.lines)
    const done = new Set(on(s.i).filter(t => t.kind === 'retext').map(t => t.line))
    s.lines.replaceChildren(...s.text.map((l, k) => { if (done.has(k) || l.dir[0] < 0.99) return null; const e = h('div', { class: 'ln', title: 'Change this text', onpointerdown: ev => { ev.stopPropagation(); ev.preventDefault(); stopEdit(); change(s, l, k) } }); put(e, l.bbox); return e }).filter(Boolean))
  }
  function change(s, l, k) {
    const family = l.mono ? 'mono' : l.serif || /times|georgia|garamond|serif|roman|cambria/i.test(l.font) && !/sans/i.test(l.font) ? 'serif' : 'sans', f = { size: Math.round(l.size * 100) / 100, family, bold: l.bold || /bold|black|heavy|semibold/i.test(l.font), italic: l.italic || /italic|oblique/i.test(l.font) }
    meas.font = fontCss(f); const span = l.bbox[2] - l.bbox[0], text = l.text.trimEnd(), sx = clamp(span / (meas.measureText(l.text).width || span), 0.75, 1.3), M = { sans: [0.905, 0.212], serif: [0.891, 0.216], mono: [0.833, 0.3] }[family], asc = (1.2 - M[0] - M[1]) / 2 + M[0]
    const t = { kind: 'retext', line: k, was: text, text, x: l.x, y: l.y - asc * f.size, baseline: l.y, span, sx, back: paper(s, l.bbox), color: '#' + (l.color.length === 3 ? l.color : [0, 0, 0]).map(v => Math.round(v * 255).toString(16).padStart(2, '0')).join(''), ...f, remove: [[l.bbox[0] + 0.2, l.y - l.size * 0.42, l.bbox[2] - 0.2, l.y - l.size * 0.12]] }
    addItem(s.i, t); past.pop(); past.push(...[(on(s.i).pop(), snap())]); on(s.i).push(t); dirty(); paintLines(s); edit(t, s.i, true)
  }
  /** The most common colour just around a line, to preview the replacement on. */
  function paper(s, b) {
    try { const k = s.canvas.width / s.w, x = Math.max(0, Math.floor((b[0] - 2) * k)), y = Math.max(0, Math.floor(b[1] * k)), w = Math.max(1, Math.min(s.canvas.width - x, Math.ceil((b[2] - b[0] + 4) * k))), hh = Math.max(1, Math.min(s.canvas.height - y, Math.ceil((b[3] - b[1]) * k))), d = s.canvas.getContext('2d').getImageData(x, y, w, hh).data, m = {}; let best = '255,255,255', top = 0; for (let i = 0; i < d.length; i += 16) { const c = d[i] + ',' + d[i + 1] + ',' + d[i + 2]; if ((m[c] = (m[c] || 0) + 1) > top) { top = m[c]; best = c } } return `rgb(${best})` } catch { return '#fff' }
  }

  /* ---------- pointer on a page ---------- */
  const at = (e, s) => { const r = s.el.getBoundingClientRect(); return [clamp((e.clientX - r.left) / z, 0, s.w), clamp((e.clientY - r.top) / z, 0, s.h)] }
  function press(e, s) {
    if (e.button || e.target.closest('.fld,.obj.edit,.float')) return
    hideFloat(); unpick()
    const had = editing || sel
    if (editing) stopEdit()
    if (sel && !e.target.closest('.obj')) select(null)
    const p = at(e, s), kind = mode === 'shape' ? shapeKind : mode
    if (mode === 'text') { if (had && sel === null && had.t?.kind === 'text') return; e.preventDefault(); const t = addItem(s.i, { kind: 'text', x: p[0], y: p[1] - S.text.size * 0.6, w: 10, h: S.text.size * 1.2, text: '', auto: true, ...S.text }); return edit(t, s.i, true) }
    if (mode === 'note') { e.preventDefault(); return addEventListener('pointerup', () => setTimeout(note, 30, s.i, p), { once: true }) }
    if (kind === 'select' && e.pointerType === 'touch') { const x = e.clientX, y = e.clientY, id = setTimeout(() => { off(); navigator.vibrate?.(15); pickWord(e, s) }, 450), off = ev => { if (ev && ev.type === 'pointermove' && Math.hypot(ev.clientX - x, ev.clientY - y) < 8) return; clearTimeout(id); for (const q2 of ['pointermove', 'pointerup', 'pointercancel']) removeEventListener(q2, off) }; for (const q2 of ['pointermove', 'pointerup', 'pointercancel']) addEventListener(q2, off) }
    const touch = e.pointerType === 'touch', marker = ['highlight', 'underline', 'strike', 'redact'].includes(kind)
    if (marker || (kind === 'select' && !touch)) { const k = nearest(s, p, marker ? 5 : 40); if (k) return pickFrom(e, s, k) }
    const area = ['rect', 'ellipse', 'line', 'arrow', 'cover', 'link', 'ink'].includes(kind) || ['redact', 'highlight'].includes(kind)
    if (!area) return
    e.preventDefault()
    const t = kind === 'ink' ? { kind: 'ink', paths: [[p]], ...S.ink } : kind === 'cover' ? { kind: 'cover', rect: [...p, ...p], ...S.cover } : kind === 'redact' ? { kind: 'redact', rect: [...p, ...p] } : kind === 'link' ? { kind: 'link', rect: [...p, ...p] } : kind === 'highlight' ? { kind: 'mark', style: 'highlight', rects: [[...p, ...p]], area: true, ...S.highlight } : { kind: 'shape', shape: kind, rect: [...p, ...p], ...S.shape }
    let g = markup(t); s.marks.append(g)
    s.el.setPointerCapture(e.pointerId)
    const mv = ev => { if (ev.pointerId !== e.pointerId) return; for (const v of t.kind === 'ink' ? ev.getCoalescedEvents?.() || [ev] : [ev]) { let q = at(v, s); if (t.kind === 'ink') { const l = t.paths[0].at(-1); if (Math.hypot(q[0] - l[0], q[1] - l[1]) > 0.8) t.paths[0].push(q) } else { if (ev.shiftKey) { const w = q[0] - p[0], hh = q[1] - p[1]; if (['line', 'arrow'].includes(kind)) q = Math.abs(w) > Math.abs(hh) ? [q[0], p[1]] : [p[0], q[1]]; else { const m = Math.max(Math.abs(w), Math.abs(hh)); q = [p[0] + Math.sign(w) * m, p[1] + Math.sign(hh) * m] } } if (t.rects) t.rects = [[Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])]]; else t.rect = [...p, ...q] } } const x = markup(t); g.replaceWith(x); g = x }
    const up = async ev => {
      if (ev.pointerId !== e.pointerId) return
      s.el.removeEventListener('pointermove', mv); s.el.removeEventListener('pointerup', up); s.el.removeEventListener('pointercancel', up); g.remove()
      const b = box(t)
      if (t.kind !== 'ink' && Math.max(b[2] - b[0], b[3] - b[1]) < 3) return
      if (t.kind === 'link') { const u = await ask({ title: 'Add a link', label: 'Web address', value: 'https://', ok: 'Add link' }); if (!u || u === 'https://') return; t.uri = u.trim() }
      addItem(s.i, t, ['shape', 'link'].includes(t.kind))
      if (t.kind === 'shape' || t.kind === 'link') setMode('select', true)
    }
    s.el.addEventListener('pointermove', mv); s.el.addEventListener('pointerup', up); s.el.addEventListener('pointercancel', up)
  }
  async function note(i, p, t) { const v = await ask({ title: t ? 'Change note' : 'Add a note', label: 'Note', multiline: true, value: t?.text || '', ok: 'Save note' }); if (v == null) return; if (t) { keep(); t.text = v; paintItems(i) } else if (v.trim()) addItem(i, { kind: 'note', x: p[0] - 10, y: p[1] - 10, text: v, ...S.note }) }
  const renote = (t, i) => note(i, null, t)

  /* ---------- words: selecting and marking ---------- */
  // Text is selected by character position, not by the browser, so it behaves the same with mouse, pen and finger.
  let pick = null // { page, a: [line, char], b: [line, char] }
  const codes = l => l.$c ||= [...l.text], level = l => Math.abs(l.dir[0]) > 0.7
  function nearest(s, p, reach = Infinity) {
    let best = null, bd = reach
    s.text?.forEach((l, i) => { const b = l.bbox, dx = Math.max(0, b[0] - p[0], p[0] - b[2]), dy = Math.max(0, b[1] - p[1], p[1] - b[3]), d = dx + dy * 3; if (d < bd || (d === bd && best && Math.abs((b[1] + b[3]) / 2 - p[1]) < Math.abs((s.text[best[0]].bbox[1] + s.text[best[0]].bbox[3]) / 2 - p[1]))) { bd = d; best = [i, 0] } })
    if (!best) return null
    const l = s.text[best[0]], n2 = l.chars.length / 2
    if (!level(l)) return [best[0], p[1] > (l.bbox[1] + l.bbox[3]) / 2 ? n2 : 0]
    const rtl = l.dir[0] > 0 && n2 > 1 && l.chars[0] > l.chars[(n2 - 1) * 2]
    let k = 0; while (k < n2 && (rtl ? p[0] < (l.chars[k * 2] + l.chars[k * 2 + 1]) / 2 : p[0] > (l.chars[k * 2] + l.chars[k * 2 + 1]) / 2)) k++
    return [best[0], k]
  }
  function spans() { // [line, from, to] for the current selection
    if (!pick?.b) return []
    let { a: x, b: y } = pick
    if (x[0] > y[0] || (x[0] === y[0] && x[1] > y[1])) [x, y] = [y, x]
    const t = sheets[pick.page].text, out = []
    for (let i = x[0]; i <= y[0]; i++) { const f = i === x[0] ? x[1] : 0, e = i === y[0] ? y[1] : t[i].chars.length / 2; if (e > f) out.push([t[i], f, e]) }
    return out
  }
  const pickRects = () => spans().map(([l, f, e]) => { if (!level(l)) return l.bbox; const c = l.chars.slice(f * 2, e * 2); return [Math.min(...c), Math.max(l.bbox[1], l.y - l.size * 0.95), Math.max(...c), Math.min(l.bbox[3], l.y + l.size * 0.26)] })
  const pickText = () => spans().map(([l, f, e]) => codes(l).slice(f, e).join('')).join('\n')
  function paintPick() { const s = pick && sheets[pick.page]; for (const q of sheets) if (q.live && q !== s && q.sels.firstChild) clear(q.sels); if (s?.live) s.sels.replaceChildren(...pickRects().map(r => { const e = h('div', { class: 'pick' }); put(e, r); return e })) }
  const unpick = () => { if (!pick) return; pick = null; paintPick() }
  function picked() { const r = pickRects(); return r.length ? { [pick.page]: r } : {} }
  const markWords = style => { const p = picked(), k = Object.keys(p); if (!k.length) return false; keep(); for (const i of k) if (style === 'redact') for (const r of p[i]) on(+i).push({ kind: 'redact', rect: r }); else on(+i).push({ kind: 'mark', style, rects: p[i], ...S[style] }); unpick(); for (const i of k) paintItems(+i); hideFloat(); panel(); return true }
  let float = null
  const hideFloat = () => { float?.remove(); float = null }
  function offer() {
    hideFloat(); const p = picked(), i = +Object.keys(p)[0]
    if (Number.isNaN(i)) return
    const r = p[i][0], s = sheets[i]
    float = h('div', { class: 'float', onpointerdown: ev => { ev.preventDefault(); ev.stopPropagation() } }, ibtn('copy', 'Copy', copyPick, { size: 18 }), ibtn('highlighter', 'Highlight', () => markWords('highlight'), { size: 18 }), ibtn('underline', 'Underline', () => markWords('underline'), { size: 18 }), ibtn('strike', 'Strike out', () => markWords('strike'), { size: 18 }), ibtn('redact', 'Black out', () => markWords('redact'), { size: 18 }))
    float.style.left = clamp(r[0] * z, 0, Math.max(0, s.w * z - 200)) + 'px'; float.style.top = Math.max(-6, r[1] * z - 48) + 'px'; s.el.append(float)
  }
  async function copyPick() {
    const t = pickText()
    if (!t) return
    try { await navigator.clipboard.writeText(t) } catch { const e = h('textarea', { value: t, style: { position: 'fixed', opacity: 0 } }); document.body.append(e); e.select(); document.execCommand('copy'); e.remove() }
    toast('Copied.'); hideFloat()
  }
  /** Drags out a selection. Marking tools apply it at once; Select offers what to do with it. */
  function pickFrom(e, s, a) {
    e.preventDefault(); pick = { page: s.i, a, b: null }; s.el.setPointerCapture(e.pointerId)
    const mv = ev => { if (ev.pointerId !== e.pointerId) return; pick.b = nearest(s, at(ev, s)); paintPick() }
    const up = ev => { if (ev.pointerId !== e.pointerId) return; s.el.removeEventListener('pointermove', mv); s.el.removeEventListener('pointerup', up); s.el.removeEventListener('pointercancel', up); if (!spans().length) return unpick(); mode === 'select' ? offer() : markWords(mode) }
    s.el.addEventListener('pointermove', mv); s.el.addEventListener('pointerup', up); s.el.addEventListener('pointercancel', up)
  }
  function pickWord(e, s) {
    if (!['select', 'highlight', 'underline', 'strike', 'redact'].includes(mode)) return
    const k = nearest(s, at(e, s), 6); if (!k) return
    const c = codes(s.text[k[0]]); let f = Math.min(k[1], c.length - 1), t = f; if (!/\S/.test(c[f] || '')) f = t = Math.max(0, f - 1); while (f > 0 && /\S/.test(c[f - 1])) f--; while (t < c.length && /\S/.test(c[t])) t++
    pick = { page: s.i, a: [k[0], f], b: [k[0], t] }; paintPick(); if (spans().length) mode === 'select' ? offer() : markWords(mode)
  }

  /* ---------- forms ---------- */
  function paintFields(s) {
    clear(s.fields)
    if (!s.flds?.length) return
    const vals = i => fieldVals[s.i + ':' + i]
    const set = (f, v) => { keep(); fieldVals[s.i + ':' + f.index] = v }
    for (const f of s.flds) {
      const v = vals(f.index), hh = f.rect[3] - f.rect[1]
      let e = null
      if (f.type === 'text') { e = h(f.multiline ? 'textarea' : 'input', { class: 'fld', value: v?.value ?? f.value ?? '', onchange: ev => set(f, { type: 'text', value: ev.target.value }) }); if (!f.multiline) e.type = f.password ? 'password' : 'text'; if (f.max > 0) e.maxLength = f.max; e.style.fontSize = (f.size || clamp(hh * 0.62, 6, 12)) + 'px' }
      else if (f.type === 'combobox' || f.type === 'listbox') { const now = v?.value ?? f.value; e = h('select', { class: 'fld', size: f.type === 'listbox' ? Math.max(2, f.options.length) : undefined, onchange: ev => set(f, { type: f.type, value: ev.target.value }) }, !f.options.includes(now) && h('option', { selected: true }, now || ''), f.options.map(o => h('option', { selected: o === now }, o))); e.style.fontSize = clamp(hh * 0.58, 6, 12) + 'px' }
      else if (f.type === 'checkbox') e = h('input', { type: 'checkbox', class: 'fld', checked: v ? v.on : f.on, onchange: ev => set(f, { type: 'checkbox', on: ev.target.checked }) })
      else if (f.type === 'radiobutton') e = h('input', { type: 'radio', name: rec.id + f.name, class: 'fld', checked: v ? v.on : f.on, onchange: () => { keep(); for (const q of s.flds) if (q.type === 'radiobutton' && q.name === f.name) fieldVals[s.i + ':' + q.index] = { type: 'radiobutton', on: q === f } } })
      if (!e) continue
      e.disabled = f.readOnly; e.title = f.label || f.name; e.setAttribute('aria-label', f.label || f.name); put(e, f.rect); s.fields.append(e)
    }
  }

  /* ---------- search ---------- */
  const q = h('input', { class: 'in', type: 'search', placeholder: 'Find in this file', 'aria-label': 'Find in this file', onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); q.value === q.$last ? step(e.shiftKey ? -1 : 1) : look() } if (e.key === 'Escape') toggleFind(false) } }), qn = h('span', { role: 'status' })
  find.append(q, btn('Find', () => look(), { kind: 'small' }), ibtn('up', 'Previous', () => step(-1)), ibtn('down', 'Next', () => step(1)), qn, btn('Highlight all', () => allHits('highlight'), { kind: 'small' }), btn('Black out all', () => allHits('redact'), { kind: 'small' }), ibtn('x', 'Close search', () => toggleFind(false)))
  async function look() { const v = q.value.trim(); q.$last = q.value; hits = []; hit = -1; if (v) try { qn.textContent = 'Searching'; hits = await engine.call('search', { id: rec.id, needle: v }, { onProgress: (d, t) => { qn.textContent = `Page ${d} of ${t}` } }) } catch (e) { fail(e) } for (const s of sheets) paintHits(s); qn.textContent = !v ? '' : hits.length ? plural(hits.length, 'match', 'matches') : 'Not found'; if (hits.length) { hit = Math.max(0, hits.findIndex(x => x.page >= cur)) - 1; step(1) } }
  const step = d => { if (!hits.length) return; hit = (hit + d + hits.length) % hits.length; qn.textContent = `${hit + 1} of ${hits.length}`; const x = hits[hit]; goto(x.page, x.rects[0][1] - scroll.clientHeight / z * 0.35); for (const s of sheets) if (s.live) paintHits(s) }
  const paintHits = s => { if (s.live) s.hits.replaceChildren(...hits.flatMap((x, k) => x.page === s.i ? x.rects.map(r => { const e = h('div', { class: 'hit' + (k === hit ? ' now' : '') }); put(e, r); return e }) : [])) }
  const allHits = kind => { if (!hits.length) return toast('Search for something first.'); keep(); for (const x of hits) for (const r of x.rects) { const hh = r[3] - r[1], rr = [r[0], r[1] + hh * 0.06, r[2], r[3] - hh * 0.06]; on(x.page).push(kind === 'redact' ? { kind: 'redact', rect: rr } : { kind: 'mark', style: 'highlight', rects: [rr], ...S.highlight }) } for (const s of sheets) paintItems(s.i); panel(); toast(`${plural(hits.length, 'match', 'matches')} marked${kind === 'redact' ? '. They are deleted when you save.' : '.'}`) }
  const toggleFind = v => { find.hidden = v === undefined ? !find.hidden : !v; if (!find.hidden) { q.focus(); q.select() } else { hits = []; for (const s of sheets) paintHits(s); qn.textContent = ''; q.$last = null } }

  /* ---------- adding pictures, signatures, stamps ---------- */
  const centre = (w, hh) => { const s = sheets[cur], y = clamp((scroll.scrollTop + scroll.clientHeight / 2 - s.el.offsetTop) / z, hh / 2 + 10, s.h - hh / 2 - 10); return [(s.w - w) / 2, y - hh / 2] }
  async function placeImage(blob, width) {
    const bytes = await imageBytes(blob), bmp = await bitmap(new Blob([bytes])), id = uid(), s = sheets[cur], w = Math.min(width || s.w * 0.45, s.w * 0.9), hh = Math.min(w * bmp.height / bmp.width, s.h * 0.8), ww = hh * bmp.width / bmp.height
    // re-encode photos that carry a rotation flag, so the PDF shows them the same way up
    const turned = await (async () => { if (bytes[0] !== 0xff) return bytes; const raw = await createImageBitmap(new Blob([bytes]), { imageOrientation: 'none' }).catch(() => bmp); if (raw.width === bmp.width) return bytes; const c = new OffscreenCanvas(bmp.width, bmp.height); c.getContext('2d').drawImage(bmp, 0, 0); return new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: 0.93 })).arrayBuffer()) })()
    assets[id] = { bytes: turned, url: URL.createObjectURL(new Blob([turned])) }
    const [x, y] = centre(ww, hh); setMode('select', true); addItem(cur, { kind: 'image', asset: id, x, y, w: ww, h: hh })
  }
  async function sign() { const u = await chooseSignature(); if (!u) return setMode('select'); const c = atob(u.split(',')[1]), b = Uint8Array.from(c, q2 => q2.charCodeAt(0)); try { await placeImage(new Blob([b], { type: 'image/png' }), 170) } catch (e) { fail(e) } }
  const stampText = (text, o) => { const f = { family: 'sans', size: 20, color: '#111111', ...o, text }; meas.font = fontCss(f); const w = meas.measureText(text).width, [x, y] = centre(w, f.size); setMode('select', true); addItem(cur, { kind: 'text', x, y, w, h: f.size * 1.2, auto: true, align: 'left', ...f }) }
  const stamps = a => menu(a, [{ label: 'Tick', icon: 'check', run: () => stampText('✓', { size: 22 }) }, { label: 'Cross', icon: 'x', run: () => stampText('✗', { size: 22 }) }, { label: 'Filled dot', icon: 'circle', run: () => stampText('●', { size: 14 }) }, { label: "Today's date", icon: 'date', run: () => stampText(new Date().toLocaleDateString(), { size: 12 }) }, '-', ...['APPROVED', 'PAID', 'DRAFT', 'CONFIDENTIAL', 'COPY', 'VOID'].map(w => ({ label: w[0] + w.slice(1).toLowerCase(), icon: 'stamp', run: () => stampText(w, { size: 34, bold: true, color: ['VOID', 'CONFIDENTIAL'].includes(w) ? '#c62828' : w === 'DRAFT' || w === 'COPY' ? '#1f5fbf' : '#1b7f3b', opacity: 0.85 }) }))])

  /* ---------- tools and properties ---------- */
  function setMode(m, quiet, anchor) {
    if (m === 'sign') return sign(); if (m === 'image') return pickFiles('image/*', false).then(f => f[0] && placeImage(f[0])).catch(fail); if (m === 'stamp') return stamps(anchor || strip)
    if (m === 'highlight' && anchor) return menu(anchor, [['highlight', 'highlighter', 'Highlight'], ['underline', 'underline', 'Underline'], ['strike', 'strike', 'Strike out']].map(([k, ic, l]) => ({ label: l, icon: ic, run: () => setMode(k) })))
    if (m === 'shape' && anchor) return menu(anchor, [['rect', 'square', 'Rectangle'], ['ellipse', 'circle', 'Oval'], ['line', 'line', 'Line'], ['arrow', 'arrow', 'Arrow']].map(([k, ic, l]) => ({ label: l, icon: ic, run: () => { shapeKind = k; setMode('shape') } })))
    stopEdit(); if (!quiet) select(null); mode = m; hideFloat()
    for (const s of sheets) { s.el.dataset.tool = m === 'shape' ? shapeKind : m; if (s.live) paintLines(s) }
    strip.querySelectorAll('.lab').forEach(b => { const o = b.dataset.t === (['underline', 'strike'].includes(m) ? 'highlight' : m); b.classList.toggle('on', o); b.setAttribute('aria-pressed', o) }); panel()
  }
  const swatch = (list, now, set, none) => h('div', { class: 'swatches' }, none && h('button', { type: 'button', class: !now ? 'on' : '', title: 'None', 'aria-label': 'None', style: { background: 'linear-gradient(135deg,transparent 46%,#c62828 46%,#c62828 54%,transparent 54%)' }, onclick: () => set(null) }), list.map(c => h('button', { type: 'button', class: now === c ? 'on' : '', style: { background: c }, 'aria-label': 'Colour ' + c, onclick: () => set(c) })), h('input', { type: 'color', value: /^#/.test(now || '') ? now : '#000000', 'aria-label': 'Other colour', onchange: e => set(e.target.value) }))
  function panel() {
    const t = sel?.item, kind = t ? (t.kind === 'retext' ? 'text' : t.kind === 'mark' ? t.style : t.kind) : ['retext', 'select', 'erase', 'redact', 'link'].includes(mode) ? null : mode
    clear(props)
    const label = (s, e) => h('div', { class: 'field' }, h('span', {}, s), e), o = t || S[kind]
    let last = 0
    const set = (k, v) => { if (t) { const now = Date.now(); if (now - last > 600) keep(); last = now; t[k] = v; paintItems(sel.page); if (t.kind === 'text') { const el = sheets[sel.page].objs.querySelector('.obj.sel'); if (el) { t.w = el.offsetWidth; t.h = el.offsetHeight } } } if (S[kind] && k !== 'opacity') { S[kind][k] = v; prefs.set('edit', S) } else if (S[kind] && kind === 'ink') { S.ink.opacity = v; prefs.set('edit', S) } }
    const redo2 = (k, v) => { set(k, v); panel() }, slider = (k, l, min, max, stepv, show) => form([{ key: k, type: 'range', label: l, min, max, step: stepv, show }], { [k]: o[k] ?? (k === 'opacity' ? 1 : min) }, (_, v) => set(k, v))
    if (kind === 'text') props.append(label('Colour', swatch(COLORS, o.color, c => redo2('color', c))), form([{ key: 'family', type: 'select', label: 'Font', options: [['sans', 'Sans'], ['serif', 'Serif'], ['mono', 'Typewriter']] }, { key: 'size', type: 'number', label: 'Size', min: 3, max: 400, step: 0.5, default: 14 }], { family: o.family, size: o.size }, (k, v) => set(k, k === 'size' ? clamp(v || 14, 3, 400) : v)), h('div', { class: 'strip' }, ibtn('bold', 'Bold', () => redo2('bold', !o.bold), { class: o.bold ? 'on' : '' }), ibtn('italic', 'Italic', () => redo2('italic', !o.italic), { class: o.italic ? 'on' : '' }), ibtn('underline', 'Underline', () => redo2('underline', !o.underline), { class: o.underline ? 'on' : '' })), t?.kind !== 'retext' && form([{ key: 'align', type: 'seg', label: 'Line up', options: [['left', 'Left'], ['center', 'Centre'], ['right', 'Right']] }], { align: o.align || 'left' }, (k, v) => set(k, v)), t?.kind !== 'retext' && label('Background', swatch(['#ffffff', '#fff3a8', '#d9f2e3'], o.bg, c => redo2('bg', c), true)))
    if (['highlight', 'underline', 'strike'].includes(kind)) props.append(label('Colour', swatch(kind === 'highlight' ? MARKS : COLORS.slice(0, 6), o.color, c => redo2('color', c))))
    if (kind === 'ink') props.append(label('Colour', swatch(COLORS, o.color, c => redo2('color', c))), slider('width', 'Thickness', 0.5, 30, 0.5), slider('opacity', 'Opacity', 0.1, 1, 0.05, v => Math.round(v * 100) + '%'), !t && h('div', { class: 'row' }, btn('Pen', () => { Object.assign(S.ink, { width: 2, opacity: 1, color: '#1f5fbf' }); panel() }, { kind: 'small' }), btn('Marker', () => { Object.assign(S.ink, { width: 14, opacity: 0.4, color: '#ffe13a' }); panel() }, { kind: 'small' })))
    if (kind === 'shape') props.append(label('Line', swatch(COLORS, o.color, c => redo2('color', c))), slider('width', 'Thickness', 0.5, 20, 0.5), !['line', 'arrow'].includes(t?.shape || shapeKind) && label('Fill', swatch(COLORS.slice(1), o.fill, c => redo2('fill', c), true)))
    if (kind === 'cover') props.append(label('Paint', swatch(['#ffffff', '#111111', '#f4f1e8'], o.fill, c => redo2('fill', c))))
    if (t && ['image', 'shape', 'text'].includes(t.kind)) props.append(slider('opacity', 'Opacity', 0.1, 1, 0.05, v => Math.round(v * 100) + '%'))
    if (t?.kind === 'note') props.append(h('p', {}, t.text), btn('Change note', () => renote(t, sel.page), { icon: 'pen' }))
    if (t?.kind === 'link') props.append(h('p', { class: 'note', style: { overflowWrap: 'anywhere' } }, t.uri), btn('Change address', async () => { const u = await ask({ title: 'Change link', label: 'Web address', value: t.uri }); if (u?.trim()) { keep(); t.uri = u.trim(); panel() } }, { icon: 'link' }))
    if (t && (t.kind === 'text' || t.kind === 'retext')) props.append(btn('Edit words', () => edit(t, sel.page), { icon: 'textCursor' }))
    if (t && t.kind !== 'retext') props.append(btn('Repeat on every page', () => { keep(); const b = box(t), a = sizes[sel.page]; for (let i = 0; i < n; i++) if (i !== sel.page) { const c = structuredClone(t); refit(c, b, [b[0] * sizes[i][0] / a[0], b[1] * sizes[i][1] / a[1], b[0] * sizes[i][0] / a[0] + b[2] - b[0], b[1] * sizes[i][1] / a[1] + b[3] - b[1]]); on(i).push(c); paintItems(i) } toast(`Added to ${plural(n - 1, 'other page')}.`) }, { icon: 'layers', disabled: n < 2 }))
    if (t) props.append(btn('Remove', () => drop(t, sel.page), { icon: 'trash' }))
    if (!t) props.append(h('p', { class: 'tool-hint' }, params.form && mode === 'select' ? (rec.info.hasForm ? 'Fill in the blue boxes, then save.' : 'This file has no form fields. Use Add text and Stamps to write on it.') : HINTS[mode === 'shape' ? shapeKind : mode] || ''))
    props.hidden = !props.children.length
    const r = Object.values(items).flat().filter(x => x.kind === 'redact').length
    saveB.querySelector('span').textContent = r ? `Save, deleting ${plural(r, 'area')}` : 'Save PDF'
  }

  /* ---------- saving ---------- */
  async function build(flatten, box2) {
    stopEdit()
    const pages = {}
    for (const i in items) if (items[i].length) pages[i] = { items: items[i].map(t => t.kind === 'text' || t.kind === 'retext' ? { ...t, lines: wrapped(t), ...(t.kind === 'retext' && !t.text.trim() ? { lines: [] } : {}) } : t) }
    for (const k in fieldVals) { const [i, f] = k.split(':'); (pages[i] ||= {}).fields = [...(pages[i].fields || []), { index: +f, ...fieldVals[k] }] }
    const used = new Set(Object.values(items).flat().map(t => t.asset).filter(Boolean)), data = Object.fromEntries([...used].map(k => [k, assets[k].bytes]))
    return working(box2, 'Saving', c => engine.call('applyEdits', { id: rec.id, pages, assets: data, flatten, name: stem(name) + (count() ? '-edited.pdf' : '.pdf') }, c))
  }
  async function save(flatten) { const b = h('div', { class: 'toasts' }); document.body.append(b); saveB.disabled = true; try { const gone = Object.values(items).flat().some(t => t.kind === 'redact'), r = await build(flatten, b); root.removeAttribute('data-dirty'); resultDialog({ ...r, note: gone ? 'The text and picture areas under the black boxes are gone from this copy. Document properties and bookmarks are not changed, so check those with Remove hidden data.' : null }) } catch (e) { fail(e) } finally { b.remove(); saveB.disabled = false } }
  async function print() {
    const b = h('div', { class: 'toasts' }); document.body.append(b)
    try {
      const r = await build(true, b), id = 'print' + uid(); await engine.call('open', { id, bytes: r.files[0].bytes, name: 'p.pdf', password: rec.password })
      const im = await working(b, 'Preparing to print', c => engine.call('toImages', { id, pages: [...Array(n).keys()], dpi: n > 30 ? 130 : 200, format: 'jpg', quality: 88 }, c)); engine.call('close', { id })
      document.querySelector('.printout')?.remove()
      const urls = im.files.map(f => URL.createObjectURL(new Blob([f.bytes], { type: f.type }))), sheet = h('div', { class: 'printout' }, urls.map(u => h('img', { src: u, alt: '' }))); document.body.append(sheet); await Promise.all([...sheet.children].map(q2 => q2.decode().catch(() => {}))); document.body.classList.add('printing')
      window.print(); setTimeout(() => { document.body.classList.remove('printing'); sheet.remove(); urls.forEach(URL.revokeObjectURL) }, 1000)
    } catch (e) { fail(e) } finally { b.remove() }
  }

  /* ---------- toolbar ---------- */
  const zoomT = h('button', { type: 'button', class: 'lab zoom', title: 'Fit to width', onclick: () => fitWidth() }), pageIn = h('input', { class: 'in', type: 'number', min: 1, max: n, value: 1, 'aria-label': 'Page', style: { width: '64px', minHeight: '34px' }, onchange: e => goto((+e.target.value || 1) - 1) }), saveB = btn('Save PDF', () => save(false), { kind: 'primary', icon: 'download' })
  slot.append(ibtn('sidebar', 'Show or hide pages', () => { side = side ? null : 'pages'; sidebar() }), h('div', { class: 'pager' }, pageIn, h('span', {}, 'of ' + n)), h('i', { class: 'gap' }), ibtn('zoomOut', 'Zoom out', () => setZoom(z / 1.2)), zoomT, ibtn('zoomIn', 'Zoom in', () => setZoom(z * 1.2)), h('i', { class: 'gap' }), undoB, redoB, ibtn('search', 'Find', () => toggleFind()))
  right.append(ibtn('more', 'More', e => menu(e.currentTarget, [{ label: 'Print', icon: 'print', run: print }, { label: 'Save flattened (nothing can be edited later)', icon: 'flatten', run: () => save(true) }, { label: 'Fit page to width', icon: 'resize', run: fitWidth }, { label: 'Whole page', icon: 'file', run: () => setZoom(Math.min((scroll.clientWidth - 48) / sizes[cur][0], (scroll.clientHeight - 40) / sizes[cur][1]), 'page') }])), saveB)
  strip.append(...TOOLS.map(t => t === '-' ? h('i', { class: 'gap' }) : h('button', { type: 'button', class: 'lab', 'data-t': t[0], onclick: e => setMode(t[0], false, e.currentTarget) }, icon(t[1], 18), t[2])))
  async function sidebar() {
    thumbs.hidden = !side; if (!side) return requestAnimationFrame(() => zoomMode === 'width' && fitWidth())
    clear(thumbs)
    if (rec.info.hasOutline) thumbs.append(form([{ key: 'v', type: 'seg', label: '', options: [['pages', 'Pages'], ['toc', 'Contents']] }], { v: side }, (_, v) => { side = v; sidebar() }))
    thumbs.style.width = rec.info.hasOutline ? '196px' : ''
    if (side === 'toc') { const w = (l, d) => l.flatMap(o => [h('button', { type: 'button', style: { paddingLeft: d * 12 + 'px' }, onclick: () => o.page >= 0 && goto(o.page, o.y || 0) }, o.title), ...w(o.children, d + 1)]); thumbs.append(h('div', { class: 'toc' }, w(await engine.call('outline', { id: rec.id }), 0))) } else for (let i = 0; i < n; i++) thumbs.append(h('button', { type: 'button', 'data-p': i, class: i === cur ? 'on' : '', onclick: () => goto(i) }, thumb(rec, i, 112), i + 1))
    requestAnimationFrame(() => zoomMode === 'width' && fitWidth())
  }
  const keys = e => {
    if (document.querySelector('dialog[open]') || dead) return
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase(), typing = /INPUT|TEXTAREA|SELECT/.test(e.target.tagName) || e.target.isContentEditable
    if (mod && k === 'f') { e.preventDefault(); return toggleFind(true) } if (mod && k === 's') { e.preventDefault(); return save(false) } if (mod && k === 'p') { e.preventDefault(); return print() }
    if (typing) return
    if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? back(future, past) : back(past, future) } else if (mod && k === 'y') { e.preventDefault(); back(future, past) }
    else if (mod && (k === '=' || k === '+')) { e.preventDefault(); setZoom(z * 1.2) } else if (mod && k === '-') { e.preventDefault(); setZoom(z / 1.2) } else if (mod && k === '0') { e.preventDefault(); fitWidth() }
    else if (mod && k === 'a') { e.preventDefault(); const t = sheets[cur].text; if (t?.length) { pick = { page: cur, a: [0, 0], b: [t.length - 1, t.at(-1).chars.length / 2] }; paintPick(); offer() } } else if (k === 'escape') { hideFloat(); unpick(); sel ? select(null) : setMode('select') } else if (sel && (k === 'delete' || k === 'backspace')) { e.preventDefault(); drop(sel.item, sel.page) }
    else if (sel && mod && k === 'd') { e.preventDefault(); const c = structuredClone(sel.item), b = box(c); if (c.kind !== 'retext') { refit(c, b, [b[0] + 12, b[1] + 12, b[2] + 12, b[3] + 12]); addItem(sel.page, c) } }
    else if (sel && k.startsWith('arrow')) { e.preventDefault(); const d = e.shiftKey ? 10 : 1, m = { arrowleft: [-d, 0], arrowright: [d, 0], arrowup: [0, -d], arrowdown: [0, d] }[k], b = box(sel.item); keep(); refit(sel.item, b, [b[0] + m[0], b[1] + m[1], b[2] + m[0], b[3] + m[1]]); paintItems(sel.page) }
  }
  addEventListener('keydown', keys)
  const oncopy = e => { if (/INPUT|TEXTAREA/.test(e.target.tagName) || editing || !spans().length) return; e.preventDefault(); e.clipboardData.setData('text/plain', pickText()) }
  document.addEventListener('copy', oncopy)
  const pics = e => { const f = e.detail.filter(x => x.type.startsWith('image/')); if (f.length && f.length === e.detail.length) { e.preventDefault(); e.stopImmediatePropagation(); placeImage(f[0]).catch(fail) } }
  addEventListener('files', pics, true)
  const ro = new ResizeObserver(() => { if (zoomMode === 'width') fitWidth() }); ro.observe(scroll)
  dirty(); fitWidth(); sheets.forEach(s => near.observe(s.el)); sidebar(); setMode(params.tool && params.tool !== 'sign' ? params.tool : 'select', true); mark()
  if (params.tool === 'sign') setTimeout(sign, 250)
  return () => { dead = true; root.classList.remove('ed-full'); near.disconnect(); ro.disconnect(); removeEventListener('keydown', keys); document.removeEventListener('copy', oncopy); removeEventListener('files', pics, true); for (const a of Object.values(assets)) URL.revokeObjectURL(a.url) }
})
