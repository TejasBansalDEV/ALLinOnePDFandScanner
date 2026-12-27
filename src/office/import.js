// Reads Word, Excel and PowerPoint files into HTML or drawing instructions. Runs on the page thread (needs DOMParser).
import { unzipSync, strFromU8 } from 'fflate'

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const SYM = /[\u2010\u2011\u2015\u2030-\u205e\u20a0-\u20ab\u20ad-\u20cf\u2100-\u214f\u2150-\u218f\u2190-\u21ff\u2200-\u23ff\u2500-\u27bf\u27f0-\u27ff\u2900-\u297f\u2b00-\u2bff]+/g
const text = s => esc(s).replace(SYM, m => `<span style="font-family:Symbols">${m}</span>`)
const kids = (n, name) => n ? [...n.children].filter(c => c.localName === name) : []
const kid = (n, ...path) => { for (const p of path) { n = n && [...n.children].find(c => c.localName === p); if (!n) return null } return n }
const at = (n, name) => { if (!n) return null; for (const a of n.attributes) if (a.localName === name) return a.value; return null }
const deep = (n, name) => n ? [...n.getElementsByTagNameNS('*', name)] : []

function openZip(bytes) {
  let z
  try { z = unzipSync(bytes) } catch { throw new Error('This file is damaged or is an older Office format. Save it as .docx, .xlsx or .pptx and try again.') }
  const xml = p => { const b = z[p.replace(/^\//, '')]; if (!b) return null; const d = new DOMParser().parseFromString(strFromU8(b), 'application/xml'); return d.documentElement.localName === 'parsererror' ? null : d.documentElement }
  const rels = p => { const i = p.lastIndexOf('/'), dir = p.slice(0, i), r = xml(`${dir}/_rels/${p.slice(i + 1)}.rels`), out = {}; for (const e of kids(r, 'Relationship')) { const t = e.getAttribute('Target'), ext = e.getAttribute('TargetMode') === 'External'; out[e.getAttribute('Id')] = { type: e.getAttribute('Type').split('/').pop(), target: ext ? t : resolve(dir, t) } } return out }
  return { z, xml, rels }
}
const resolve = (dir, t) => { if (t.startsWith('/')) return t.slice(1); const p = dir.split('/'); for (const s of t.split('/')) if (s === '..') p.pop(); else if (s !== '.') p.push(s); return p.join('/') }
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', tif: 'image/tiff', tiff: 'image/tiff' }
function dataUri(bytes, path) {
  const m = MIME[path.split('.').pop().toLowerCase()]
  if (!m || !bytes) return null
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000))
  return `data:${m};base64,${btoa(s)}`
}
const generic = f => /cour|mono|consol|menlo/i.test(f || '') ? 'monospace' : /times|georgia|garamond|serif|cambria|book|roman|palatino/i.test(f || '') && !/sans/i.test(f) ? 'serif' : 'sans-serif'
const HILITE = { yellow: '#ff0', green: '#0f0', cyan: '#0ff', magenta: '#f0f', blue: '#00f', red: '#f00', darkYellow: '#808000', lightGray: '#d3d3d3', darkGray: '#a9a9a9' }

/* ---------- Word ---------- */
export function docxToHtml(bytes) {
  const { z, xml, rels } = openZip(bytes), main = 'word/document.xml', doc = xml(main)
  if (!doc) throw new Error('This Word file has no readable document inside.')
  const rel = rels(main), styles = {}, sx = xml('word/styles.xml'), on = n => { const v = at(n, 'val'); return !(v === '0' || v === 'false' || v === 'none') }
  const rp = n => {
    const o = {}
    if (!n) return o
    for (const c of n.children) {
      const v = at(c, 'val')
      if (c.localName === 'b') o.b = on(c); else if (c.localName === 'i') o.i = on(c)
      else if (c.localName === 'u') o.u = v !== 'none'; else if (c.localName === 'strike') o.s = on(c)
      else if (c.localName === 'color' && v && v !== 'auto') o.color = '#' + v; else if (c.localName === 'sz') o.size = +v / 2
      else if (c.localName === 'highlight') o.bg = HILITE[v]; else if (c.localName === 'shd' && /^[0-9a-f]{6}$/i.test(at(c, 'fill') || '')) o.bg = '#' + at(c, 'fill')
      else if (c.localName === 'vertAlign') o.v = v; else if (c.localName === 'rFonts') { const f = at(c, 'ascii') || at(c, 'hAnsi'); if (f) o.font = generic(f) }
      else if (c.localName === 'caps') o.caps = on(c); else if (c.localName === 'vanish') o.hide = on(c)
    }
    return o
  }
  const pp = n => {
    const o = {}
    if (!n) return o
    const ind = kid(n, 'ind'), sp = kid(n, 'spacing'), num = kid(n, 'numPr')
    if (kid(n, 'jc')) o.jc = at(kid(n, 'jc'), 'val')
    if (ind) { const l = at(ind, 'left') || at(ind, 'start'); if (l) o.left = +l / 20; if (at(ind, 'firstLine')) o.first = +at(ind, 'firstLine') / 20; if (at(ind, 'hanging')) o.first = -at(ind, 'hanging') / 20 }
    if (sp) { if (at(sp, 'before')) o.before = +at(sp, 'before') / 20; if (at(sp, 'after')) o.after = +at(sp, 'after') / 20; if (at(sp, 'line') && (at(sp, 'lineRule') || 'auto') === 'auto') o.line = +at(sp, 'line') / 240 }
    if (num) o.num = { id: at(kid(num, 'numId'), 'val'), lvl: +(at(kid(num, 'ilvl'), 'val') || 0) }
    if (kid(n, 'pageBreakBefore')) o.brk = on(kid(n, 'pageBreakBefore'))
    if (kid(n, 'outlineLvl')) o.out = +at(kid(n, 'outlineLvl'), 'val')
    const shd = at(kid(n, 'shd'), 'fill'); if (/^[0-9a-f]{6}$/i.test(shd || '')) o.fill = '#' + shd
    if (kid(n, 'pBdr', 'bottom') && at(kid(n, 'pBdr', 'bottom'), 'val') !== 'nil') o.rule = true
    return o
  }
  const base = { r: { size: 11, ...rp(kid(sx, 'docDefaults', 'rPrDefault', 'rPr')) }, p: pp(kid(sx, 'docDefaults', 'pPrDefault', 'pPr')) }
  let normal = null
  for (const s of kids(sx, 'style')) { const id = at(s, 'styleId'); styles[id] = { name: at(kid(s, 'name'), 'val') || '', on: at(kid(s, 'basedOn'), 'val'), r: rp(kid(s, 'rPr')), p: pp(kid(s, 'pPr')), tbl: kid(s, 'tblPr') }; if (at(s, 'type') === 'paragraph' && at(s, 'default') === '1') normal = id }
  const chain = (id, k, d = 0) => { const s = styles[id]; return !s || d > 12 ? {} : { ...chain(s.on, k, d + 1), ...s[k] } }
  // numbering
  const nx = xml('word/numbering.xml'), abs = {}, nums = {}, count = {}
  for (const a of kids(nx, 'abstractNum')) abs[at(a, 'abstractNumId')] = kids(a, 'lvl').map(l => ({ fmt: at(kid(l, 'numFmt'), 'val'), txt: at(kid(l, 'lvlText'), 'val') || '', start: +(at(kid(l, 'start'), 'val') || 1), p: pp(kid(l, 'pPr')) }))
  for (const n of kids(nx, 'num')) nums[at(n, 'numId')] = abs[at(kid(n, 'abstractNumId'), 'val')]
  const alpha = n => { let s = ''; while (n > 0) { n--; s = String.fromCharCode(97 + n % 26) + s; n = Math.floor(n / 26) } return s }
  const roman = n => [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']].reduce((s, [v, r]) => { while (n >= v) { s += r; n -= v } return s }, '')
  const fmt = (n, f) => f === 'lowerLetter' ? alpha(n) : f === 'upperLetter' ? alpha(n).toUpperCase() : f === 'lowerRoman' ? roman(n) : f === 'upperRoman' ? roman(n).toUpperCase() : String(n)
  const marker = num => {
    const lv = nums[num.id]?.[num.lvl]
    if (!lv || lv.fmt === 'none') return null
    if (lv.fmt === 'bullet') return { t: ['•', '◦', '▪'][num.lvl % 3], p: lv.p }
    const c = count[num.id] ||= []
    c[num.lvl] = (c[num.lvl] ?? lv.start - 1) + 1; c.length = num.lvl + 1
    return { t: lv.txt.replace(/%(\d)/g, (_, d) => fmt(c[d - 1] ?? nums[num.id][d - 1]?.start ?? 1, nums[num.id][d - 1]?.fmt)), p: lv.p }
  }
  const css = (o, b) => {
    const s = []
    if (o.b) s.push('font-weight:bold'); if (o.i) s.push('font-style:italic'); if (o.u) s.push('text-decoration:underline'); if (o.s) s.push('text-decoration:line-through')
    if (o.color && o.color !== '#000000') s.push('color:' + o.color); if (o.bg) s.push('background-color:' + o.bg)
    if (o.size !== b.size) s.push(`font-size:${o.size}pt`); if (o.font && o.font !== b.font) s.push('font-family:' + o.font)
    if (o.v === 'superscript') s.push('vertical-align:super;font-size:65%'); if (o.v === 'subscript') s.push('vertical-align:sub;font-size:65%')
    return s.join(';')
  }
  const PB = '\u0001'
  const image = n => {
    const b = deep(n, 'blip')[0] || deep(n, 'imagedata')[0], id = b && (at(b, 'embed') || at(b, 'id')), r = id && rel[id], u = r && dataUri(z[r.target], r.target), e = deep(n, 'extent')[0]
    if (!u) return ''
    const w = e ? +at(e, 'cx') / 12700 : 0
    return `<img src="${u}"${w ? ` style="width:${Math.min(w, 520).toFixed(1)}pt"` : ''}/>`
  }
  const runs = (n, pr, b) => {
    let out = ''
    for (const c of n.children) {
      const nm = c.localName
      if (nm === 'r') {
        const o = { ...pr, ...chain(at(kid(c, 'rPr', 'rStyle'), 'val'), 'r'), ...rp(kid(c, 'rPr')) }
        if (o.hide) continue
        let t = ''
        for (const e of c.children) {
          const en = e.localName
          if (en === 't') t += text(o.caps ? e.textContent.toUpperCase() : e.textContent)
          else if (en === 'tab') t += '\u2003'; else if (en === 'noBreakHyphen') t += '-'; else if (en === 'cr') t += '<br/>'
          else if (en === 'br') t += at(e, 'type') === 'page' ? PB : '<br/>'
          else if (en === 'lastRenderedPageBreak') continue
          else if (en === 'drawing' || en === 'pict' || en === 'object') t += image(e) + deep(e, 'txbxContent').slice(0, 1).map(boxText).join('')
          else if (en === 'AlternateContent') { const ch = kid(e, 'Choice') || kid(e, 'Fallback'); t += image(ch) + deep(ch, 'txbxContent').slice(0, 1).map(boxText).join('') }
          else if (en === 'sym') t += '•'
        }
        const s = css(o, b)
        out += t && s ? `<span style="${s}">${t}</span>` : t
      } else if (nm === 'hyperlink') { const r = rel[at(c, 'id')], inner = runs(c, pr, b); out += r && /^(https?|mailto):/i.test(r.target) ? `<a href="${esc(r.target)}">${inner}</a>` : inner }
      else if (['ins', 'smartTag', 'fldSimple', 'moveTo'].includes(nm)) out += runs(c, pr, b)
      else if (nm === 'sdt') out += runs(kid(c, 'sdtContent') || c, pr, b)
    }
    return out
  }
  const boxText = n => kids(n, 'p').map(p => runs(p, base.r, base.r)).filter(Boolean).join('<br/>')
  const para = (n, cell) => {
    const px = kid(n, 'pPr'), sid = at(kid(px, 'pStyle'), 'val') || normal, name = styles[sid]?.name || '', own = pp(px)
    const st = chain(sid, 'p'), num = own.num || st.num, mk = num && num.id !== '0' ? marker(num) : null
    const p = { ...base.p, ...st, ...(mk?.p || {}), ...own }, r = { ...base.r, ...chain(sid, 'r') }, inner = runs(n, r, r)
    const h = /^heading (\d)/i.exec(name)?.[1] || (/^title$/i.test(name) ? 1 : 0), s = [`margin:${(p.before ?? 0).toFixed(1)}pt 0 ${(p.after ?? (cell ? 0 : 6)).toFixed(1)}pt ${(p.left || 0).toFixed(1)}pt`, `font-size:${r.size}pt`, `font-weight:${r.b ? 'bold' : 'normal'}`]
    if (p.first) s.push(`text-indent:${p.first.toFixed(1)}pt`); if (p.line) s.push(`line-height:${(p.line * 1.17).toFixed(2)}`)
    if (['center', 'right', 'both', 'end'].includes(p.jc)) s.push('text-align:' + ({ both: 'justify', end: 'right' }[p.jc] || p.jc))
    if (r.color && r.color !== '#000000') s.push('color:' + r.color); if (r.i) s.push('font-style:italic'); if (r.font) s.push('font-family:' + r.font); if (p.fill) s.push('background-color:' + p.fill)
    if (p.rule) s.push('border-bottom:1px solid #888')
    const tag = h ? 'h' + Math.min(h, 6) : 'p'
    return (p.brk ? PB : '') + `<${tag} style="${s.join(';')}">${mk ? text(mk.t) + '\u2002' : ''}${inner || '\u00a0'}</${tag}>`
  }
  const table = n => {
    const pr = kid(n, 'tblPr'), own = kid(pr, 'tblBorders'), sid = at(kid(pr, 'tblStyle'), 'val'), sb = own || kid(styles[sid]?.tbl, 'tblBorders') || kid(styles[styles[sid]?.on]?.tbl, 'tblBorders')
    const line = sb && [...sb.children].some(b => !['nil', 'none'].includes(at(b, 'val'))) ? '1px solid #808080' : null, rows = kids(n, 'tr'), grid = rows.map(tr => { let c = 0; return kids(tr, 'tc').map(tc => { const x = kid(tc, 'tcPr'), sp = +(at(kid(x, 'gridSpan'), 'val') || 1), vm = kid(x, 'vMerge'), e = { tc, c, sp, vm: vm ? at(vm, 'val') || 'continue' : null, x }; c += sp; return e }) })
    const total = kids(kid(n, 'tblGrid'), 'gridCol').reduce((a, g) => a + (+at(g, 'w') || 0), 0) / 20
    return `<table style="border-collapse:collapse;margin:4pt 0;${total ? `width:${Math.min(total, 560).toFixed(0)}pt` : ''}">${grid.map((row, ri) => `<tr>${row.map(e => {
      if (e.vm === 'continue') return ''
      let rs = 1
      if (e.vm === 'restart') while (grid[ri + rs]?.some(q => q.c === e.c && q.vm === 'continue')) rs++
      const fill = at(kid(e.x, 'shd'), 'fill'), w = +at(kid(e.x, 'tcW'), 'w') / 20, bd = kid(e.x, 'tcBorders'), l = line || (bd && [...bd.children].some(b => !['nil', 'none'].includes(at(b, 'val'))) ? '1px solid #808080' : null)
      return `<td${e.sp > 1 ? ` colspan="${e.sp}"` : ''}${rs > 1 ? ` rowspan="${rs}"` : ''} style="padding:2pt 5pt;vertical-align:top;${l ? 'border:' + l + ';' : ''}${/^[0-9a-f]{6}$/i.test(fill || '') ? `background-color:#${fill};` : ''}${w > 4 && at(kid(e.x, 'tcW'), 'type') !== 'pct' ? `width:${w.toFixed(0)}pt` : ''}">${blocks(e.tc, true).replaceAll(PB, '') || '\u00a0'}</td>`
    }).join('')}</tr>`).join('')}</table>`
  }
  const blocks = (n, cell) => [...n.children].map(c => c.localName === 'p' ? para(c, cell) + (kid(c, 'pPr', 'sectPr') && at(kid(c, 'pPr', 'sectPr', 'type'), 'val') !== 'continuous' ? PB : '') : c.localName === 'tbl' ? table(c) : c.localName === 'sdt' ? blocks(kid(c, 'sdtContent') || c, cell) : '').join('')
  const body = kid(doc, 'body'), html = blocks(body), sec = kid(body, 'sectPr') || deep(body, 'sectPr')[0], sz = kid(sec, 'pgSz'), mg = kid(sec, 'pgMar'), m = k => Math.max(18, +(at(mg, k) || 1440) / 20)
  // a page break inside a paragraph: close and reopen it
  const parts = html.split(PB).map((h, i, all) => { let s = h; if (i) { const open = /<(h\d|p)( style="[^"]*")>(?:(?!<\/\1>)[\s\S])*$/.exec(all[i - 1]); if (open) s = `<${open[1]}${open[2]}>` + s } const last = /<(h\d|p)( style="[^"]*")>(?:(?!<\/\1>)[\s\S])*$/.exec(s); if (last && i < all.length - 1) s += `</${last[1]}>`; return s }).map(s => s.replace(/<(p|h\d)( style="[^"]*")?>(\s|\u00a0)*<\/\1>$/, '')).filter(s => s.replace(/<(?!img)[^>]*>|\s|\u00a0/g, ''))
  const core = xml('docProps/core.xml')
  return { parts: parts.length ? parts : ['<p>\u00a0</p>'], size: sz ? [+at(sz, 'w') / 20, +at(sz, 'h') / 20] : [595.28, 841.89], margin: [m('top'), m('right'), m('bottom'), m('left')].map(v => v.toFixed(0)).join('pt '), css: `body{font-family:${base.r.font || generic(at(kid(sx, 'docDefaults', 'rPrDefault', 'rPr', 'rFonts'), 'ascii'))};font-size:${base.r.size}pt}a{color:#0563c1}`, title: kid(core, 'title')?.textContent || '' }
}

/* ---------- Excel and CSV ---------- */
const DATEFMT = new Set([14, 15, 16, 17, 22, 27, 30, 36, 50, 57])
const colNo = ref => { let n = 0; for (const c of ref.replace(/\d/g, '')) n = n * 26 + c.charCodeAt(0) - 64; return n - 1 }
function showNumber(v, id, code) {
  if (DATEFMT.has(id) || (code && /[dy]/i.test(code.replace(/"[^"]*"|\[[^\]]*\]/g, '')))) { const d = new Date(Math.round((v - 25569) * 864e5)); if (!isNaN(d)) { const s = d.toISOString(); return v % 1 ? s.slice(0, 16).replace('T', ' ') : s.slice(0, 10) } }
  if ([18, 19, 20, 21, 45, 46, 47].includes(id)) { const s = Math.round((v % 1) * 86400); return [s / 3600, s / 60 % 60, s % 60].map(q => String(Math.floor(q)).padStart(2, '0')).join(':') }
  const c = code || { 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%' }[id] || ''
  const dec = /\.(0+)/.exec(c)?.[1].length
  if (/%/.test(c)) return (v * 100).toFixed(dec || 0) + '%'
  if (/[0#]/.test(c)) { const pre = /^("[^"]*"|\[\$([^\-\]]*)[^\]]*\]|[$£€₹¥])/.exec(c), cur = pre ? (pre[2] ?? pre[1].replace(/"/g, '')) : ''; return cur + (/,/.test(c) ? v.toLocaleString('en-US', { minimumFractionDigits: dec || 0, maximumFractionDigits: dec || 0 }) : v.toFixed(dec || 0)) }
  return String(+v.toPrecision(12))
}
export function xlsxToHtml(bytes) {
  const { xml, rels } = openZip(bytes), wb = xml('xl/workbook.xml')
  if (!wb) throw new Error('This Excel file has no readable workbook inside.')
  const rel = rels('xl/workbook.xml'), shared = kids(xml('xl/sharedStrings.xml'), 'si').map(s => deep(s, 't').filter(t => t.parentElement.localName !== 'rPh').map(t => t.textContent).join(''))
  const st = xml('xl/styles.xml'), fmts = Object.fromEntries(kids(kid(st, 'numFmts'), 'numFmt').map(n => [n.getAttribute('numFmtId'), n.getAttribute('formatCode')])), fonts = kids(kid(st, 'fonts'), 'font'), fills = kids(kid(st, 'fills'), 'fill')
  const xfs = kids(kid(st, 'cellXfs'), 'xf').map(x => { const f = fonts[+x.getAttribute('fontId')], fg = at(kid(fills[+x.getAttribute('fillId')], 'patternFill', 'fgColor'), 'rgb'), al = kid(x, 'alignment'), fc = at(kid(f, 'color'), 'rgb'); return { b: !!kid(f, 'b'), i: !!kid(f, 'i'), color: fc ? '#' + fc.slice(-6) : null, bg: fg && kid(fills[+x.getAttribute('fillId')], 'patternFill').getAttribute('patternType') === 'solid' ? '#' + fg.slice(-6) : null, h: al?.getAttribute('horizontal'), n: +x.getAttribute('numFmtId') } })
  const parts = [], list = kids(kid(wb, 'sheets'), 'sheet').filter(s => !/hidden/i.test(s.getAttribute('state') || ''))
  let wide = 0
  for (const s of list) {
    const r = rel[at(s, 'id')], sh = r && xml(r.target)
    if (!sh) continue
    const rows = kids(kid(sh, 'sheetData'), 'row'), merges = {}, skip = new Set()
    for (const m of kids(kid(sh, 'mergeCells'), 'mergeCell')) { const [a, b] = m.getAttribute('ref').split(':'), r0 = +a.replace(/\D/g, ''), r1 = +b.replace(/\D/g, ''), c0 = colNo(a), c1 = colNo(b); merges[r0 + ',' + c0] = [r1 - r0 + 1, c1 - c0 + 1]; for (let y = r0; y <= r1 && y - r0 < 500; y++) for (let x = c0; x <= c1; x++) if (y !== r0 || x !== c0) skip.add(y + ',' + x) }
    const data = [], seen = new Set()
    let last = 0
    for (const row of rows) {
      const n = +row.getAttribute('r') || last + 1, cells = {}; last = n
      kids(row, 'c').forEach((c, k) => {
        const ci = c.getAttribute('r') ? colNo(c.getAttribute('r')) : k, t = c.getAttribute('t'), v = kid(c, 'v')?.textContent, x = xfs[+c.getAttribute('s')] || {}
        let o = ''
        if (t === 's') o = shared[+v] ?? ''; else if (t === 'inlineStr') o = deep(c, 't').map(q => q.textContent).join(''); else if (t === 'b') o = v === '1' ? 'TRUE' : 'FALSE'; else if (t === 'str' || t === 'e') o = v ?? ''; else if (v != null && v !== '') o = showNumber(+v, x.n, fmts[x.n])
        if (o !== '' || x.bg) { cells[ci] = { o, x, num: !t || t === 'n' }; seen.add(ci) }
      })
      if (Object.keys(cells).length) data.push([n, cells])
    }
    if (!data.length) continue
    const cols = [...seen].sort((a, b) => a - b), c0 = cols[0], c1 = Math.min(cols[cols.length - 1], c0 + 60)
    wide = Math.max(wide, c1 - c0 + 1)
    const fs = Math.max(5, Math.min(9.5, 92 / (c1 - c0 + 1) + 1.5))
    parts.push((list.length > 1 ? `<h2 style="font-size:13pt;margin:0 0 6pt">${text(s.getAttribute('name'))}</h2>` : '') + `<table style="border-collapse:collapse;font-size:${fs.toFixed(1)}pt">${data.map(([n, cells]) => `<tr>${Array.from({ length: c1 - c0 + 1 }, (_, k) => {
      const c = c0 + k, key = n + ',' + c, e = cells[c], m = merges[key], x = e?.x || {}
      if (skip.has(key)) return ''
      const s2 = ['border:0.5pt solid #bbb', 'padding:1.5pt 3pt']
      if (x.b) s2.push('font-weight:bold'); if (x.i) s2.push('font-style:italic'); if (x.bg) s2.push('background-color:' + x.bg); if (x.color && x.color !== '#000000') s2.push('color:' + x.color)
      const al = ['center', 'right', 'left'].includes(x.h) ? x.h : e?.num ? 'right' : null; if (al) s2.push('text-align:' + al)
      return `<td${m && m[1] > 1 ? ` colspan="${m[1]}"` : ''}${m && m[0] > 1 ? ` rowspan="${m[0]}"` : ''} style="${s2.join(';')}">${e ? text(e.o).replace(/\n/g, '<br/>') : '\u00a0'}</td>`
    }).join('')}</tr>`).join('')}</table>`)
  }
  if (!parts.length) throw new Error('This workbook has no cells with content.')
  return { parts, size: wide > 7 ? [841.89, 595.28] : [595.28, 841.89], margin: 32, css: 'body{font-family:sans-serif}' }
}
export function csvToHtml(str) {
  const head = str.slice(0, 3000), sep = [',', ';', '\t'].map(s => [head.split(s).length, s]).sort((a, b) => b[0] - a[0])[0][1], rows = [[]]
  let cell = '', q = false
  for (let i = 0; i < str.length; i++) {
    const c = str[i]
    if (q) { if (c === '"') { if (str[i + 1] === '"') { cell += '"'; i++ } else q = false } else cell += c }
    else if (c === '"' && !cell) q = true
    else if (c === sep) { rows[rows.length - 1].push(cell); cell = '' }
    else if (c === '\n') { rows[rows.length - 1].push(cell.replace(/\r$/, '')); cell = ''; rows.push([]) } else cell += c
  }
  rows[rows.length - 1].push(cell)
  const data = rows.filter(r => r.some(c => c.trim())), n = Math.max(1, ...data.map(r => r.length)), fs = Math.max(5, Math.min(9.5, 92 / n + 1.5))
  return { parts: [`<table style="border-collapse:collapse;font-size:${fs}pt">${data.map((r, i) => `<tr>${Array.from({ length: n }, (_, k) => `<td style="border:0.5pt solid #bbb;padding:1.5pt 3pt;${i ? '' : 'font-weight:bold;background-color:#eee'}">${text(r[k] || '') || '\u00a0'}</td>`).join('')}</tr>`).join('')}</table>`], size: n > 7 ? [841.89, 595.28] : [595.28, 841.89], margin: 32, css: 'body{font-family:sans-serif}' }
}

/* ---------- PowerPoint ---------- */
export function pptxToPages(bytes) {
  const { z, xml, rels } = openZip(bytes), pres = xml('ppt/presentation.xml')
  if (!pres) throw new Error('This PowerPoint file has no readable slides inside.')
  const E = 12700, prel = rels('ppt/presentation.xml'), sz = kid(pres, 'sldSz'), W = +sz.getAttribute('cx') / E, H = +sz.getAttribute('cy') / E, assets = {}, pages = []
  const cx = document.createElement('canvas').getContext('2d')
  const rank = (r, t) => Object.values(r).find(q => q.type === t)?.target
  for (const s of kids(kid(pres, 'sldIdLst'), 'sldId')) {
    const path = prel[at(s, 'id') && [...s.attributes].find(a => a.localName === 'id' && a.value.startsWith('r'))?.value]?.target || prel[s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id')]?.target
    if (!path) continue
    const sl = xml(path), rel = rels(path), lp = rank(rel, 'slideLayout'), lay = lp && xml(lp), lrel = lp ? rels(lp) : {}, mp = lp && rank(lrel, 'slideMaster'), mas = mp && xml(mp), mrel = mp ? rels(mp) : {}, theme = mp && rank(mrel, 'theme') && xml(rank(mrel, 'theme'))
    const scheme = {}
    for (const c of kid(theme, 'themeElements', 'clrScheme')?.children || []) scheme[c.localName] = '#' + (at(kid(c, 'srgbClr'), 'val') || at(kid(c, 'sysClr'), 'lastClr') || '000000')
    const cm = kid(mas, 'clrMap')
    const color = n => {
      const f = n && [...n.children].find(c => ['srgbClr', 'schemeClr', 'sysClr', 'prstClr'].includes(c.localName))
      if (!f) return null
      let c = f.localName === 'srgbClr' ? '#' + at(f, 'val') : f.localName === 'sysClr' ? '#' + (at(f, 'lastClr') || '000000') : f.localName === 'schemeClr' ? scheme[cm?.getAttribute(at(f, 'val')) || at(f, 'val')] || '#000000' : { black: '#000000', white: '#ffffff', red: '#ff0000' }[at(f, 'val')] || '#808080'
      let [r, g, b] = [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16))
      const mod = +(at(kid(f, 'lumMod'), 'val') || 1e5) / 1e5, off = +(at(kid(f, 'lumOff'), 'val') || 0) / 1e5
      return '#' + [r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v * mod + 255 * off))).toString(16).padStart(2, '0')).join('')
    }
    const fillOf = n => kid(n, 'noFill') ? 'none' : color(kid(n, 'solidFill')) || (kid(n, 'gradFill') ? color(kid(n, 'gradFill', 'gsLst', 'gs')) : null)
    const ph = n => kid(n, 'nvSpPr', 'nvPr', 'ph') || kid(n, 'nvPicPr', 'nvPr', 'ph')
    const find = (root, p) => { if (!root || !p) return null; const t = p.getAttribute('type') || 'body', i = p.getAttribute('idx'), all = kids(kid(root, 'cSld', 'spTree'), 'sp').filter(ph), norm = q => ({ ctrTitle: 'title', subTitle: 'body', obj: 'body' }[q] || q); return all.find(q => i && ph(q).getAttribute('idx') === i) || all.find(q => norm(ph(q).getAttribute('type') || 'body') === norm(t)) }
    const items = [], geom = (sp, inh, T) => { const x = kid(sp, 'spPr', 'xfrm') || kid(sp, 'xfrm') || inh.map(q => kid(q, 'spPr', 'xfrm')).find(Boolean); if (!x || !kid(x, 'off')) return null; const o = kid(x, 'off'), e = kid(x, 'ext'); return { x: T.x + +o.getAttribute('x') / E * T.sx, y: T.y + +o.getAttribute('y') / E * T.sy, w: +e.getAttribute('cx') / E * T.sx, h: +e.getAttribute('cy') / E * T.sy, rot: +(x.getAttribute('rot') || 0) / 60000 } }
    const texts = (body, g, inh, type) => {
      const bodies = [body, ...inh.map(q => kid(q, 'txBody'))].filter(Boolean), bp = bodies.map(b => kid(b, 'bodyPr')).filter(Boolean), get = k => bp.map(b => b.getAttribute(k)).find(v => v != null), ins = (k, d) => +(get(k) ?? d) / E
      const kind = /title/i.test(type || '') ? 'titleStyle' : type && type !== 'other' ? 'bodyStyle' : 'otherStyle', scale = +(at(kid(kid(body, 'bodyPr'), 'normAutofit'), 'fontScale') || 1e5) / 1e5
      const L = g.x + ins('lIns', 91440), R = g.x + g.w - ins('rIns', 91440), blocks = []
      let h = 0
      for (const p of kids(body, 'p')) {
        const pr = kid(p, 'pPr'), lvl = +(pr?.getAttribute('lvl') || 0), lk = `lvl${lvl + 1}pPr`, lst = [...bodies.map(b => kid(b, 'lstStyle', lk)), kid(mas, 'txStyles', kind, lk)].filter(Boolean), rs = kids(p, 'r').concat(kids(p, 'fld')), r0 = kid(rs[0], 'rPr')
        const pick = f => { for (const q of [r0, ...lst.map(l => kid(l, 'defRPr'))]) { const v = q && f(q); if (v != null) return v } return null }
        const size = +(pick(q => q.getAttribute('sz')) || 1800) / 100 * scale, bold = pick(q => q.getAttribute('b')) === '1', italic = pick(q => q.getAttribute('i')) === '1', col = pick(q => color(kid(q, 'solidFill'))) || scheme[cm?.getAttribute('tx1') || 'dk1'] || '#000000'
        const algn = [pr, ...lst].map(q => q?.getAttribute('algn')).find(Boolean) || 'l', bu = [pr, ...lst].find(q => q && (kid(q, 'buNone') || kid(q, 'buChar') || kid(q, 'buAutoNum'))), bullet = bu && !kid(bu, 'buNone') ? '•  ' : '', mar = +([pr, ...lst].map(q => q?.getAttribute('marL')).find(v => v != null) || 0) / E
        const raw = [...p.children].map(c => c.localName === 'br' ? '\n' : ['r', 'fld'].includes(c.localName) ? kid(c, 't')?.textContent || '' : '').join('')
        cx.font = `${italic ? 'italic ' : ''}${bold ? 'bold ' : ''}${size}px Arial, Helvetica, sans-serif`
        const x = L + (bullet ? Math.max(0, mar - size * 0.8) : mar), width = Math.max(20, R - x), lines = []
        for (const seg of (raw ? bullet + raw : '').split('\n')) { let cur = ''; for (const w of seg.split(/(?<=\s)/)) { if (cur && cx.measureText((cur + w).trimEnd()).width > width) { lines.push(cur.trimEnd()); cur = w } else cur += w } lines.push(cur) }
        const sp = blocks.length ? size * 0.2 : 0
        blocks.push({ kind: 'text', x, dy: h + sp, w: width, h: lines.length * size * 1.2, lines, size, bold, italic, color: col, align: { ctr: 'center', r: 'right' }[algn] || 'left' }); h += sp + lines.length * size * 1.2
      }
      const an = get('anchor') || 't', top = g.y + ins('tIns', 45720), room = g.h - ins('tIns', 45720) - ins('bIns', 45720), y0 = an === 'ctr' ? top + (room - h) / 2 : an === 'b' ? top + room - h : top
      for (const b of blocks) if (b.lines.some(l => l.trim())) items.push({ ...b, y: y0 + b.dy })
    }
    const shape = (g, sp) => { const p = kid(sp, 'spPr'), f = fillOf(p) || color(kid(sp, 'style', 'fillRef')), ln = kid(p, 'ln'), lc = ln && !kid(ln, 'noFill') ? color(kid(ln, 'solidFill')) : null, pre = kid(p, 'prstGeom')?.getAttribute('prst')
      if ((f && f !== 'none') || lc) { if (pre === 'line' || /Connector/.test(pre || '')) items.push({ kind: 'shape', shape: 'line', rect: [g.x, g.y, g.x + g.w, g.y + g.h], color: lc || f, width: 1 }); else items.push({ kind: 'shape', shape: pre === 'ellipse' ? 'ellipse' : 'rect', rect: [g.x, g.y, g.x + g.w, g.y + g.h], color: lc || f, fill: f && f !== 'none' ? f : undefined, width: lc ? +(ln.getAttribute('w') || E) / E : 0.1 }) } }
    const walk = (tree, r, T, own) => {
      for (const n of tree?.children || []) {
        const nm = n.localName
        if (nm === 'grpSp') { const x = kid(n, 'grpSpPr', 'xfrm'), o = kid(x, 'off'), e = kid(x, 'ext'), co = kid(x, 'chOff'), ce = kid(x, 'chExt'); if (!o || !co) { walk(n, r, T, own); continue } const sx = T.sx * (+e.getAttribute('cx') / (+ce.getAttribute('cx') || 1)), sy = T.sy * (+e.getAttribute('cy') / (+ce.getAttribute('cy') || 1)); walk(n, r, { x: T.x + +o.getAttribute('x') / E * T.sx - +co.getAttribute('x') / E * sx, y: T.y + +o.getAttribute('y') / E * T.sy - +co.getAttribute('y') / E * sy, sx, sy }, own) }
        else if (nm === 'pic') { const q = ph(n), g = geom(n, q ? [find(lay, q), find(mas, q)].filter(Boolean) : [], T), t = r[at(deep(n, 'blip')[0], 'embed')]?.target; if (g && t && MIME[t.split('.').pop().toLowerCase()] && z[t]) { assets[t] = z[t]; items.push({ kind: 'image', asset: t, x: g.x, y: g.y, w: g.w, h: g.h, rotate: g.rot }) } }
        else if (nm === 'sp' || nm === 'cxnSp') {
          const q = ph(n)
          if (!own && q) continue
          const inh = q ? [find(lay, q), find(mas, q)].filter(Boolean) : [], g = geom(n, inh, T)
          if (!g) continue
          shape(g, n)
          if (kid(n, 'txBody')) texts(kid(n, 'txBody'), g, inh, q ? q.getAttribute('type') || 'body' : null)
        } else if (nm === 'graphicFrame') {
          const g = geom(n, [], T), tb = deep(n, 'tbl')[0]
          if (!g || !tb) continue
          const ws = kids(kid(tb, 'tblGrid'), 'gridCol').map(c => +c.getAttribute('w') / E * T.sx)
          let y = g.y
          for (const tr of kids(tb, 'tr')) { const h = +tr.getAttribute('h') / E * T.sy; let x = g.x; kids(tr, 'tc').forEach((tc, i) => { const w = ws.slice(i, i + +(tc.getAttribute('gridSpan') || 1)).reduce((a, b) => a + b, 0); if (tc.getAttribute('hMerge') !== '1') { const f = fillOf(kid(tc, 'tcPr')); items.push({ kind: 'shape', shape: 'rect', rect: [x, y, x + w, y + h], color: '#999999', fill: f && f !== 'none' ? f : undefined, width: 0.5 }); if (kid(tc, 'txBody')) texts(kid(tc, 'txBody'), { x, y, w, h }, [], 'other') } x += ws[i] }); y += h }
        }
      }
    }
    const T0 = { x: 0, y: 0, sx: 1, sy: 1 }, bgOf = r => { const b = kid(r, 'cSld', 'bg'); return b && (fillOf(kid(b, 'bgPr')) || color(kid(b, 'bgRef'))) }
    if (mas && lay?.getAttribute('showMasterSp') !== '0') walk(kid(mas, 'cSld', 'spTree'), mrel, T0, false)
    if (lay) walk(kid(lay, 'cSld', 'spTree'), lrel, T0, false)
    walk(kid(sl, 'cSld', 'spTree'), rel, T0, true)
    const bg = bgOf(sl) || bgOf(lay) || bgOf(mas)
    pages.push({ w: W, h: H, bg: bg && bg !== 'none' && bg !== '#ffffff' ? bg : null, items })
  }
  if (!pages.length) throw new Error('This presentation has no slides.')
  return { pages, assets }
}
export { text as htmlText }
