// Shared PDF building blocks on top of MuPDF: opening, saving, grafting, content streams.
import * as M from 'mupdf'

export const { Document, PDFDocument, ColorSpace, Matrix, Buffer, Image: MImage, Pixmap, DrawDevice, Device, DocumentWriter, Font } = M
export const RGB = ColorSpace.DeviceRGB, GRAY = ColorSpace.DeviceGray

export class AppError extends Error {
  constructor(code, message) { super(message); this.code = code }
}

const enc = new TextEncoder(), dec = new TextDecoder('latin1')
export const toBytes = s => enc.encode(s)
export const num = v => { const r = Math.round(v * 1e4) / 1e4; return Object.is(r, -0) ? '0' : String(r) }
export const cm = m => m.map(num).join(' ') + ' cm\n'

/* ---------- fonts for scripts MuPDF does not carry ---------- */
const FONT_FILES = {
  Devanagari: 'NotoSansDevanagari', Arabic: 'NotoSansArabic', Hebrew: 'NotoSansHebrew', Thai: 'NotoSansThai', Tamil: 'NotoSansTamil',
  Bengali: 'NotoSansBengali', Gujarati: 'NotoSansGujarati', Gurmukhi: 'NotoSansGurmukhi', Kannada: 'NotoSansKannada',
  Malayalam: 'NotoSansMalayalam', Telugu: 'NotoSansTelugu', Symbols: 'Symbols',
}
let fontData = {}
const fontCache = {}
export function setFonts(files) { fontData = files }
export const glyphless = () => fontData.glyphless
M.installLoadFontFunction((name, script) => {
  const key = FONT_FILES[script] || (name === 'Symbols' ? 'Symbols' : null)
  if (!key || !fontData[key]) return null
  return fontCache[key] ||= new Font(key, fontData[key])
})
let lastErrors = []
M.setLog({ error: m => { lastErrors.push(m); if (lastErrors.length > 20) lastErrors.shift() }, warning() {} })

/* ---------- opening and saving ---------- */
export function openDoc(bytes, name = 'file.pdf', password = '') {
  let doc
  try { doc = Document.openDocument(bytes, name) } catch (e) { throw new AppError('unreadable', 'This file could not be opened. It may be damaged or not really a ' + (name.split('.').pop() || 'document').toUpperCase() + ' file.') }
  if (doc.needsPassword()) {
    if (!password || !doc.authenticatePassword(password)) { doc.destroy(); throw new AppError('password', password ? 'That password did not work.' : 'This file needs a password.') }
  }
  return doc
}

// Not garbage=deduplicate: in MuPDF 1.28.6 it can drop the data of a form object that is used more than once.
export const SAVE = 'garbage=compact,compress=yes,objstms=yes'
export function save(doc, extra = 'encrypt=none', base = SAVE) {
  const buf = doc.saveToBuffer(base + (extra ? ',' + extra : ''))
  const out = buf.asUint8Array().slice()
  buf.destroy()
  return out
}

/* ---------- object helpers ---------- */
export const isNil = o => !o || o.isNull()
export function rectOf(o) {
  if (isNil(o) || !o.isArray() || o.length < 4) return null
  const v = [0, 1, 2, 3].map(i => o.get(i).asNumber())
  const r = [Math.min(v[0], v[2]), Math.min(v[1], v[3]), Math.max(v[0], v[2]), Math.max(v[1], v[3])]
  return r[2] - r[0] > 0.01 && r[3] - r[1] > 0.01 ? r : null
}
export function pageBox(page) {
  const media = rectOf(page.getInheritable('MediaBox')) || [0, 0, 612, 792]
  const crop = rectOf(page.getInheritable('CropBox'))
  if (!crop) return media
  const r = [Math.max(media[0], crop[0]), Math.max(media[1], crop[1]), Math.min(media[2], crop[2]), Math.min(media[3], crop[3])]
  return r[2] > r[0] && r[3] > r[1] ? r : media
}
export function pageRotate(page) {
  const r = page.getInheritable('Rotate')
  return isNil(r) ? 0 : (((Math.round(r.asNumber() / 90) * 90) % 360) + 360) % 360
}
/** Matrix from the page's own space to an upright space with its origin bottom-left, plus the upright size. */
export function upright(page) {
  const [x0, y0, x1, y1] = pageBox(page), r = pageRotate(page), w = x1 - x0, h = y1 - y0
  const m = r === 90 ? [0, -1, 1, 0, -y0, x1] : r === 180 ? [-1, 0, 0, -1, x1, y1] : r === 270 ? [0, 1, -1, 0, y1, -x0] : [1, 0, 0, 1, -x0, -y0]
  return { m, w: r % 180 ? h : w, h: r % 180 ? w : h }
}
export function contentBytes(page) {
  const c = page.get('Contents'), parts = []
  const add = s => { if (s.isStream()) try { parts.push(s.readStream().asUint8Array().slice()) } catch { /* unreadable stream: skip */ } }
  if (c.isArray()) c.forEach(add); else add(c)
  const n = parts.reduce((a, p) => a + p.length + 1, 0), out = new Uint8Array(n)
  let o = 0
  for (const p of parts) { out.set(p, o); o += p.length; out[o++] = 10 }
  return out
}
function ownDict(doc, parent, key) {
  const cur = parent.get(key), d = doc.newDictionary()
  if (!isNil(cur) && cur.isDictionary()) cur.forEach((v, k) => d.put(k, v))
  parent.put(key, d)
  return parent.get(key)
}
/** Gives a page its own copy of Resources so additions never leak into other pages. */
export function ownResources(doc, page) {
  const inh = page.getInheritable('Resources'), d = doc.newDictionary()
  if (!isNil(inh)) inh.forEach((v, k) => d.put(k, v))
  page.put('Resources', d)
  return page.get('Resources')
}
let uid = 0
export function addResource(doc, page, res, kind, ref) {
  const sub = ownDict(doc, res, kind), name = 'Az' + (++uid).toString(36)
  sub.put(name, ref)
  return name
}
/** Appends (or prepends) drawing code to a page without disturbing what is there. */
export function addContent(doc, page, code, under = false) {
  const old = page.get('Contents'), arr = doc.newArray(), s = t => doc.addStream(toBytes(t), {})
  if (under) arr.push(s('q\n' + code + '\nQ\n'))
  if (!under) arr.push(s('q\n'))
  if (old.isArray()) old.forEach(v => arr.push(v)); else if (old.isStream()) arr.push(old)
  if (!under) arr.push(s('\nQ\nq\n' + code + '\nQ\n'))
  page.put('Contents', arr)
}
export function alphaState(doc, a, blend) {
  return doc.addObject({ Type: 'ExtGState', ca: a, CA: a, ...(blend ? { BM: doc.newName(blend) } : {}) })
}

/** Turns a page into a reusable form object drawn upright with its corner at 0,0. */
export function pageForm(dst, map, src, index) {
  const page = src.findPage(index), { m, w, h } = upright(page), box = pageBox(page)
  const d = dst.newDictionary()
  d.put('Type', dst.newName('XObject')); d.put('Subtype', dst.newName('Form'))
  d.put('BBox', box); d.put('Matrix', m)
  const res = page.getInheritable('Resources')
  d.put('Resources', isNil(res) ? dst.newDictionary() : map.graftObject(res))
  const grp = page.get('Group')
  if (!isNil(grp)) d.put('Group', map.graftObject(grp))
  return { ref: dst.addStream(contentBytes(page), d), w, h }
}

/* ---------- text ---------- */
const WIN = {}
'€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ'.split('').forEach((c, i) => { WIN[c] = [128, 130, 131, 132, 133, 134, 135, 136, 137, 138, 139, 140, 142, 145, 146, 147, 148, 149, 150, 151, 152, 153, 154, 155, 156, 158, 159][i] })
export function winAnsi(s) {
  const out = []
  for (const ch of s) {
    const c = ch.codePointAt(0)
    if ((c >= 32 && c < 127) || (c >= 160 && c < 256)) out.push(c)
    else if (WIN[ch]) out.push(WIN[ch])
    else if (c === 9) out.push(32, 32, 32, 32)
    else return null
  }
  return out
}
const BASE = {
  sans: ['Helvetica', 'Helvetica-Bold', 'Helvetica-Oblique', 'Helvetica-BoldOblique'],
  serif: ['Times-Roman', 'Times-Bold', 'Times-Italic', 'Times-BoldItalic'],
  mono: ['Courier', 'Courier-Bold', 'Courier-Oblique', 'Courier-BoldOblique'],
}
export const baseFont = (family, bold, italic) => (BASE[family] || BASE.sans)[(bold ? 1 : 0) + (italic ? 2 : 0)]
const measureFonts = {}
export function textWidth(text, fontName, size) {
  const f = measureFonts[fontName] ||= new Font(fontName)
  let w = 0
  for (const c of text) w += f.advanceGlyph(f.encodeCharacter(c.codePointAt(0)))
  return w * size
}
const hex = a => a.map(v => v.toString(16).padStart(2, '0')).join('')
export const rgbOp = (c, op = 'rg') => c.map(num).join(' ') + ' ' + op + '\n'
export const parseColor = c => Array.isArray(c) ? c : [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16) / 255)

export const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const SYM = /[\u2010\u2011\u2015\u2030-\u205e\u20a0-\u20ab\u20ad-\u20cf\u2100-\u214f\u2150-\u218f\u2190-\u21ff\u2200-\u23ff\u2500-\u27bf\u27f0-\u27ff\u2900-\u297f\u2b00-\u2bff]+/g
export const wrapSymbols = html => html.replace(/(<[^>]*>)|([^<]+)/g, (all, tag, text) => tag || text.replace(SYM, s => `<span style="font-family:Symbols">${s}</span>`))

/** Runs a reflowable or fixed document through MuPDF's PDF writer and returns a PDFDocument. */
export async function printToPdf(docs, tick, onPage) {
  const buf = new Buffer(), w = new DocumentWriter(buf, 'pdf', ''), links = [], outline = []
  let base = 0
  for (const doc of docs) {
    const n = doc.countPages()
    for (let i = 0; i < n; i++) {
      const page = doc.loadPage(i), b = page.getBounds(), dev = w.beginPage([0, 0, b[2] - b[0], b[3] - b[1]])
      page.run(dev, [1, 0, 0, 1, -b[0], -b[1]])
      w.endPage()
      try { for (const l of page.getLinks()) links.push({ page: base + i, rect: l.getBounds(), uri: l.getURI(), to: l.isExternal() ? -1 : base + doc.resolveLink(l) }) } catch { /* no links */ }
      page.destroy()
      onPage?.(base + i + 1)
      if (tick) await tick()
    }
    const walk = items => (items || []).map(o => ({ title: o.title || '', page: base + (o.page ?? 0), children: walk(o.down) }))
    try { outline.push(...walk(doc.loadOutline())) } catch { /* none */ }
    base += n
  }
  w.close()
  const pdf = new PDFDocument(buf.asUint8Array().slice())
  for (const l of links) {
    try {
      const uri = l.to >= 0 ? pdf.formatLinkURI({ type: 'Fit', chapter: 0, page: l.to, x: 0, y: 0, width: 0, height: 0, zoom: 0 }) : /^(https?|mailto|tel):/i.test(l.uri) ? l.uri : null
      if (uri) pdf.loadPage(l.page).createLink(l.rect, uri)
    } catch { /* skip a bad link */ }
  }
  if (outline.length) writeOutline(pdf, outline)
  return pdf
}

/** Distance from the top of a line box to its baseline, matching how browsers place the same fonts. */
const METRIC = { sans: [0.905, 0.212], serif: [0.891, 0.216], mono: [0.833, 0.3] }
export const baselineOf = (family, size, lead) => { const [a, d] = METRIC[family] || METRIC.sans; return (lead - (a + d) * size) / 2 + a * size }

/**
 * Lines of text as a form object. Plain Latin text uses the standard PDF fonts;
 * anything else is shaped by the HTML engine with embedded fonts.
 */
export function textForm(doc, o) {
  const { lines, size = 12, family = 'sans', bold, italic, align = 'left', lineHeight = 1.2 } = o
  const color = parseColor(o.color || '#000000'), lead = size * lineHeight
  const encd = lines.map(winAnsi), asc = baselineOf(family, size, lead)
  if (encd.every(Boolean)) {
    const fname = baseFont(family, bold, italic), ws = lines.map(l => textWidth(l.replace(/\t/g, '    '), fname, size))
    const w = Math.max(o.width || 0, ...ws, 1), h = lead * lines.length
    let code = rgbOp(color) + 'BT\n/F ' + num(size) + ' Tf\n'
    encd.forEach((b, i) => {
      if (!b.length) return
      const x = align === 'center' ? (w - ws[i]) / 2 : align === 'right' ? w - ws[i] : 0
      code += `1 0 0 1 ${num(x)} ${num(h - asc - i * lead)} Tm\n<${hex(b)}> Tj\n`
    })
    code += 'ET\n'
    if (o.underline) encd.forEach((b, i) => { const x = align === 'center' ? (w - ws[i]) / 2 : align === 'right' ? w - ws[i] : 0; code += `${num(x)} ${num(h - asc - i * lead - size * 0.13)} ${num(ws[i])} ${num(size * 0.06)} re f\n` })
    const font = doc.addObject({ Type: 'Font', Subtype: 'Type1', BaseFont: doc.newName(fname), Encoding: 'WinAnsiEncoding' })
    const pad = size * 0.3
    const ref = doc.addStream(toBytes(code), { Type: 'XObject', Subtype: 'Form', BBox: [-pad, -pad, w + pad, h + pad], Resources: { Font: { F: font } } })
    return { ref, w, h }
  }
  if (!o.width && align !== 'left') return textForm(doc, { ...o, width: textForm(new PDFDocument(), { ...o, align: 'left' }).w })
  const W = 6000 // laid out on a very wide page so nothing is cut off, then shifted into place
  const css = `@page{margin:0}body{margin:0;font-family:${family === 'mono' ? 'monospace' : family === 'serif' ? 'serif' : 'sans-serif'};font-size:${size}pt;line-height:${lineHeight};color:rgb(${color.map(c => Math.round(c * 255)).join(',')})}p{margin:0;white-space:pre;text-align:${align};${bold ? 'font-weight:bold;' : ''}${italic ? 'font-style:italic;' : ''}${o.underline ? 'text-decoration:underline;' : ''}}`
  const html = `<html><head><style>${css}</style></head><body>${lines.map(l => `<p>${wrapSymbols(esc(l)) || '\u00a0'}</p>`).join('')}</body></html>`
  const d = Document.openDocument(toBytes(html), 'text.html')
  d.layout(W, Math.max(50, lead * lines.length * 1.5 + 20), size)
  const p = d.loadPage(0), b = p.getBounds()
  let right = 1
  p.toStructuredText('').walk({ beginLine(r) { right = Math.max(right, r[2]) } })
  const buf = new Buffer(), wr = new DocumentWriter(buf, 'pdf', '')
  p.run(wr.beginPage(b), Matrix.identity); wr.endPage(); wr.close()
  const tmp = new PDFDocument(buf.asUint8Array().slice()), map = doc.newGraftMap()
  const f = pageForm(doc, map, tmp, 0), w = o.width || right, h = lead * lines.length, dx = align === 'center' ? (w - W) / 2 : align === 'right' ? w - W : 0
  // re-anchor so the first line starts at the top of a w x h box
  const wrap = doc.addStream(toBytes(`/Span <</ActualText <FEFF${[...lines.join('\n')].flatMap(c => c.length > 1 ? [c.charCodeAt(0), c.charCodeAt(1)] : [c.charCodeAt(0)]).map(v => v.toString(16).padStart(4, '0')).join('')}>>> BDC\nq 1 0 0 1 ${num(dx)} ${num(h - f.h)} cm /T Do Q\nEMC\n`), { Type: 'XObject', Subtype: 'Form', BBox: [Math.min(0, w - right) - size, -size, Math.max(w, align === 'left' ? right : w) + size, h + size], Resources: { XObject: { T: f.ref } } })
  doc.$needsSubset = true
  return { ref: wrap, w, h }
}

/* ---------- outlines ---------- */
export function readOutline(doc) {
  const walk = items => (items || []).map(o => {
    let page = o.page ?? -1, y = null
    try { if (o.uri) { const d = doc.resolveLinkDestination(o.uri); page = d.page; if (Number.isFinite(d.y)) y = d.y } } catch { /* external or broken */ }
    return { title: o.title || '', page, y, open: !!o.open, uri: page < 0 ? o.uri : undefined, children: walk(o.down) }
  })
  try { return walk(doc.loadOutline()) } catch { return [] }
}
export function writeOutline(doc, items) {
  const root = doc.getTrailer().get('Root')
  if (!items.length) { root.delete('Outlines'); return }
  const n = doc.countPages(), make = (list, parent) => {
    const refs = list.map(() => doc.addObject(doc.newDictionary()))
    let count = 0
    list.forEach((it, i) => {
      const o = refs[i]
      o.put('Title', doc.newString(it.title || 'Untitled')); o.put('Parent', parent)
      if (i) o.put('Prev', refs[i - 1])
      if (i < refs.length - 1) o.put('Next', refs[i + 1])
      if (it.page >= 0 && it.page < n) {
        const pg = doc.findPage(it.page), dest = doc.newArray(), up = upright(pg)
        dest.push(pg); dest.push(doc.newName('XYZ'))
        if (it.y != null) { const p = Matrix.invert(up.m), y = up.h - it.y; dest.push(p[4] + p[2] * y); dest.push(p[5] + p[3] * y) } else { dest.push(null); dest.push(null) }
        dest.push(0)
        o.put('Dest', dest)
      } else if (it.uri) o.put('A', { S: doc.newName('URI'), URI: doc.newString(it.uri) })
      count++
      if (it.children?.length) {
        const c = make(it.children, o)
        o.put('First', c.first); o.put('Last', c.last); o.put('Count', it.open === false ? -c.count : c.count)
        if (it.open !== false) count += c.count
      }
    })
    return { first: refs[0], last: refs[refs.length - 1], count }
  }
  const top = doc.addObject({ Type: 'Outlines' }), r = make(items, top)
  top.put('First', r.first); top.put('Last', r.last); top.put('Count', r.count)
  root.put('Outlines', top)
}

/* ---------- combining pages from several documents ---------- */
/**
 * specs: [{ doc, key, page, rotate } | { blank: [w, h] }]
 * Copies pages with annotations, links between copied pages, and form fields.
 */
export async function combine(specs, tick, onPage) {
  const dst = new PDFDocument(), srcs = new Map(), where = new Map()
  const prep = (doc, key) => {
    if (srcs.has(key)) return srcs.get(key)
    const s = { doc, map: dst.newGraftMap(), widgets: new Set() }
    srcs.set(key, s)
    return s
  }
  specs.forEach((s, i) => { if (s.doc) { const k = s.key + ':' + s.page; if (!where.has(k)) where.set(k, i) } })
  const todo = []
  for (let i = 0; i < specs.length; i++) {
    const s = specs[i]
    if (s.blank) dst.insertPage(-1, dst.addPage([0, 0, ...s.blank], 0, {}, ''))
    else {
      const src = prep(s.doc, s.key), po = s.doc.findPage(s.page)
      src.map.graftPage(-1, s.doc, s.page)
      const np = dst.findPage(i)
      if (s.rotate) np.put('Rotate', (pageRotate(np) + s.rotate + 360) % 360)
      const an = po.get('Annots')
      if (!isNil(an) && an.isArray() && an.length) {
        const out = dst.newArray(), page = s.doc.loadPage(s.page)
        try { for (const l of page.getLinks()) if (!l.isExternal()) { const t = s.doc.resolveLink(l), at = where.get(s.key + ':' + t); if (at != null) todo.push({ i, rect: l.getBounds(), to: at }) } } catch { /* ignore */ }
        an.forEach(a => {
          if (!a.isDictionary()) return
          const st = a.get('Subtype')
          if (isNil(st) || st.asName() === 'Popup') return
          if (st.asName() === 'Link') { const act = a.get('A'); if (isNil(act) || isNil(act.get('URI'))) return }
          for (const k of ['P', 'Popup', 'StructParent', 'IRT']) a.delete(k)
          const g = src.map.graftObject(a)
          g.put('P', np)
          if (st.asName() === 'Widget') { let top = a; for (let d = 0; d < 32 && !isNil(top.get('Parent')); d++) top = top.get('Parent'); if (top.isIndirect()) src.widgets.add(top.asIndirect()) }
          out.push(g)
        })
        if (out.length) np.put('Annots', out)
      }
    }
    onPage?.(i + 1)
    if (tick && i % 8 === 7) await tick()
  }
  for (const t of todo) try { dst.loadPage(t.i).createLink(t.rect, dst.formatLinkURI({ type: 'Fit', chapter: 0, page: t.to, x: 0, y: 0, width: 0, height: 0, zoom: 0 })) } catch { /* ignore */ }
  // form fields
  const used = new Set()
  let form = null
  for (const s of srcs.values()) {
    if (!s.widgets.size) continue
    const af = s.doc.getTrailer().get('Root').get('AcroForm')
    if (isNil(af)) continue
    if (!form) {
      form = dst.newDictionary(); form.put('Fields', dst.newArray())
      for (const k of ['DA', 'Q', 'NeedAppearances']) if (!isNil(af.get(k))) form.put(k, s.map.graftObject(af.get(k)))
      form.put('DR', dst.newDictionary()); form.get('DR').put('Font', dst.newDictionary())
    }
    const fonts = af.get('DR').get('Font')
    if (!isNil(fonts)) fonts.forEach((v, k) => { if (isNil(form.get('DR').get('Font').get(k))) form.get('DR').get('Font').put(k, s.map.graftObject(v)) })
    for (const id of s.widgets) {
      const f = s.map.graftObject(s.doc.newIndirect(id)), t = f.get('T')
      let name = isNil(t) ? 'field' : t.asString()
      if (used.has(name)) { let k = 2; while (used.has(name + '_' + k)) k++; name += '_' + k; f.put('T', dst.newString(name)) }
      used.add(name)
      form.get('Fields').push(f)
    }
  }
  if (form) dst.getTrailer().get('Root').put('AcroForm', dst.addObject(form))
  // bookmarks that still point at a copied page
  const outline = []
  const first = new Map()
  specs.forEach((s, i) => { if (s.doc && !first.has(s.key)) first.set(s.key, i) })
  for (const [key, at] of first) {
    const src = srcs.get(key), keep = list => list.flatMap(o => {
      const kids = keep(o.children), to = where.get(key + ':' + o.page)
      return to != null ? [{ ...o, page: to, children: kids }] : kids
    })
    outline.push({ key, at, items: keep(readOutline(src.doc)) })
  }
  return { dst, outline }
}
