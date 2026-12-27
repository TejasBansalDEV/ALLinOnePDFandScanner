// Every PDF operation the app offers. Each takes (args, ctx) and returns plain data or {files:[...]}.
import {
  Document, PDFDocument, Matrix, Buffer, MImage, Pixmap, DrawDevice, Device, DocumentWriter, RGB, GRAY,
  AppError, openDoc, save, SAVE, isNil, pageRotate, upright, ownResources, addResource, addContent, alphaState,
  pageForm, textForm, baselineOf, parseColor, printToPdf, readOutline, writeOutline, combine, toBytes, num, cm, rgbOp, glyphless,
} from './pdfkit.js'
import { Path } from 'mupdf'
import { analysePage } from './layout.js'
import { toDocx, toXlsx, toPptx, toMarkdown, toCsv } from './office-out.js'

const PDF = 'application/pdf'
const store = new Map()
const stem = n => n.replace(/\.[^.]+$/, '')
const pad = (n, total) => String(n).padStart(String(total).length, '0')
const file = (name, bytes, type = PDF) => ({ name, bytes, type })
const one = (name, bytes, type, extra = {}) => ({ files: [file(name, bytes, type)], ...extra })
const entry = id => { const e = store.get(id); if (!e) throw new AppError('gone', 'That file is no longer loaded. Add it again.'); return e }
const view = id => entry(id).doc
/** A private copy to modify; the copy shown on screen is never touched. */
const fresh = id => { const e = entry(id); return openDoc(e.bytes, 'file.pdf', e.password) }
const keepLock = id => entry(id).encrypted ? 'encrypt=keep' : 'encrypt=none'
const finish = (doc, extra) => { if (doc.$needsSubset) try { doc.subsetFonts() } catch { /* keep full fonts */ } return save(doc, extra) }

function pixmapOf(page, scale, { gray = false, annots = true, rotate = 0, alpha = !gray } = {}) {
  const b = page.getBounds(), m = Matrix.concat(Matrix.scale(scale, scale), Matrix.rotate(rotate))
  const c = [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]].map(([x, y]) => [x * m[0] + y * m[2], x * m[1] + y * m[3]])
  const x0 = Math.floor(Math.min(...c.map(p => p[0])) + 0.01), y0 = Math.floor(Math.min(...c.map(p => p[1])) + 0.01)
  const x1 = Math.max(x0 + 1, Math.ceil(Math.max(...c.map(p => p[0])) - 0.01)), y1 = Math.max(y0 + 1, Math.ceil(Math.max(...c.map(p => p[1])) - 0.01))
  const pix = new Pixmap(gray ? GRAY : RGB, [x0, y0, x1, y1], alpha)
  pix.clear(255)
  const dev = new DrawDevice(m, pix)
  if (annots) page.run(dev, Matrix.identity); else page.runPageContents(dev, Matrix.identity)
  dev.close(); dev.destroy()
  return pix
}

/** Same picture in plain RGB, on white where it was transparent. */
function toRGB(pix) {
  if (!pix.getAlpha()) return pix.getColorSpace() ? pix.convertToColorSpace(RGB, false) : pix
  const w = pix.getWidth(), h = pix.getHeight(), out = new Pixmap(RGB, [0, 0, w, h], false)
  out.clear(255)
  const d = new DrawDevice(Matrix.identity, out)
  d.fillImage(new MImage(pix), [w, 0, 0, h, 0, 0], 1); d.close()
  return out
}

/* ================= loading and viewing ================= */
export async function open({ id, bytes, name, password }, ctx) {
  let doc = openDoc(bytes, 'file.pdf', password)
  if (!doc.isPDF()) throw new AppError('unreadable', 'This is not a PDF file.')
  const enc = !!doc.getMetaData('encryption') && doc.getMetaData('encryption') !== 'None'
  const n = doc.countPages(), sizes = []
  if (!n) throw new AppError('unreadable', 'This PDF has no readable pages.')
  for (let i = 0; i < n; i++) {
    try { const u = upright(doc.findPage(i)); sizes.push([u.w, u.h]) } catch { sizes.push([595, 842]) }
    if (i % 200 === 199) await ctx.tick()
  }
  store.get(id)?.doc.destroy()
  store.set(id, { doc, bytes, password, encrypted: enc, name })
  const root = doc.getTrailer().get('Root'), af = root.get('AcroForm')
  return {
    pages: n, sizes, encrypted: enc, title: doc.getMetaData('info:Title') || '', repaired: doc.wasRepaired(),
    hasForm: !isNil(af) && !isNil(af.get('Fields')) && af.get('Fields').length > 0, hasOutline: !isNil(root.get('Outlines')),
  }
}
export function close({ id }) { store.get(id)?.doc.destroy(); store.delete(id) }

export function render({ id, page, width, scale, rotate = 0, annots = true, gray = false }) {
  const doc = view(id), p = doc.loadPage(page), b = p.getBounds()
  let s = scale || width / (rotate % 180 ? b[3] - b[1] : b[2] - b[0])
  const area = (b[2] - b[0]) * (b[3] - b[1]) * s * s
  if (area > 60e6) s *= Math.sqrt(60e6 / area)
  const pix = pixmapOf(p, s, { gray, annots, rotate }), px = pix.getPixels(), st = pix.getStride(), w = pix.getWidth(), h = pix.getHeight()
  let data
  if (gray) { data = new Uint8Array(w * h); for (let y = 0; y < h; y++) data.set(px.subarray(y * st, y * st + w), y * w) } else data = new Uint8ClampedArray(px)
  pix.destroy(); p.destroy()
  return { w, h, scale: s, data }
}

export function textLines({ id, page }) {
  const p = view(id).loadPage(page), lines = []
  let cur = null
  p.toStructuredText('preserve-whitespace').walk({
    beginLine(bbox, wmode, dir) { cur = { bbox, dir, text: '', chars: [] } },
    onChar(c, origin, font, size, q, color) {
      if (!cur.text) Object.assign(cur, { font: font.getName(), size, color, bold: font.isBold(), italic: font.isItalic(), mono: font.isMono(), serif: font.isSerif(), y: origin[1], x: origin[0] })
      cur.chars.push(Math.min(q[0], q[4]), Math.max(q[2], q[6])); cur.text += c
    },
    endLine() { if (cur.text.trim()) lines.push(cur); cur = null },
  })
  p.destroy()
  return lines
}
export async function search({ id, needle }, ctx) {
  const doc = view(id), out = [], n = doc.countPages()
  for (let i = 0; i < n; i++) {
    const p = doc.loadPage(i)
    for (const quads of p.search(needle, 'ignore-case,ignore-diacritics')) out.push({ page: i, rects: quads.map(q => [Math.min(q[0], q[4]), Math.min(q[1], q[3]), Math.max(q[2], q[6]), Math.max(q[5], q[7])]) })
    p.destroy()
    if (out.length > 3000) break
    if (i % 10 === 9) { ctx.progress(i + 1, n); await ctx.tick() }
  }
  return out
}
export function links({ id, page }) {
  const doc = view(id), p = doc.loadPage(page)
  return p.getLinks().map(l => ({ rect: l.getBounds(), uri: l.isExternal() ? l.getURI() : null, page: l.isExternal() ? -1 : doc.resolveLink(l) }))
}
export function fields({ id, page }) {
  const p = view(id).loadPage(page)
  return p.getWidgets().map((w, index) => {
    const type = w.getFieldType(), f = { index, type, rect: w.getBounds(), name: w.getName(), label: w.getLabel(), value: w.getValue(), readOnly: w.isReadOnly() }
    if (type === 'text') { f.multiline = w.isMultiline(); f.max = w.getMaxLen(); f.password = w.isPassword(); f.size = (() => { try { return w.getDefaultAppearance().size } catch { return 0 } })() }
    if (type === 'combobox' || type === 'listbox') f.options = w.getOptions()
    if (type === 'checkbox' || type === 'radiobutton') { const as = w.getObject().get('AS'); f.on = !isNil(as) && as.asName() !== 'Off' }
    return f
  })
}
export const outline = ({ id }) => readOutline(view(id))
export function metadata({ id }) {
  const d = view(id), g = k => d.getMetaData('info:' + k) || ''
  return { Title: g('Title'), Author: g('Author'), Subject: g('Subject'), Keywords: g('Keywords'), Creator: g('Creator'), Producer: g('Producer'), created: g('CreationDate'), modified: g('ModDate'), format: d.getMetaData('format') || '', encryption: d.getMetaData('encryption') || '' }
}

/* ================= organising ================= */
/** pages: [{id, page, rotate} | {blank:[w,h]}] in final order */
export async function assemble({ pages, name = 'document.pdf', titles }, ctx) {
  if (!pages.length) throw new AppError('empty', 'There are no pages to save.')
  const ids = [...new Set(pages.filter(p => p.id).map(p => p.id))], total = pages.length
  const uniq = new Set(pages.map(p => p.page)).size === pages.length
  // One source, nothing repeated: reorder in place, which keeps everything in the file.
  if (ids.length === 1 && uniq && pages.every(p => p.id) && !titles) {
    const doc = fresh(ids[0])
    if (pages.length !== doc.countPages() || pages.some((p, i) => p.page !== i)) doc.rearrangePages(pages.map(p => p.page))
    pages.forEach((p, i) => { if (p.rotate) { const o = doc.findPage(i); o.put('Rotate', (pageRotate(o) + p.rotate + 360) % 360) } })
    return one(name, finish(doc, keepLock(ids[0])), PDF, { pages: total })
  }
  const docs = new Map(ids.map(id => [id, fresh(id)]))
  const { dst, outline: ol } = await combine(pages.map(p => p.blank ? p : { doc: docs.get(p.id), key: p.id, page: p.page, rotate: p.rotate }), ctx.tick, i => ctx.progress(i, total))
  const tree = ol.flatMap(o => titles ? [{ title: titles[o.key] || 'Document', page: o.at, children: o.items, open: false }] : o.items)
  if (tree.length) writeOutline(dst, tree)
  return one(name, finish(dst), PDF, { pages: total })
}
/** groups: [{pages:[..], name}] all from one file */
export async function split({ id, groups }, ctx) {
  const files = [], src = fresh(id)
  for (let g = 0; g < groups.length; g++) {
    const { dst, outline: ol } = await combine(groups[g].pages.map(page => ({ doc: src, key: id, page })), ctx.tick)
    const tree = ol.flatMap(o => o.items)
    if (tree.length) writeOutline(dst, tree)
    files.push(file(groups[g].name, finish(dst)))
    dst.destroy()
    ctx.progress(g + 1, groups.length); await ctx.tick()
  }
  src.destroy()
  return { files }
}
export async function blankPages({ id }, ctx) {
  const doc = view(id), out = [], n = doc.countPages()
  for (let i = 0; i < n; i++) {
    const p = doc.loadPage(i), pix = pixmapOf(p, 0.5, { gray: true }), px = pix.getPixels(), hist = new Uint32Array(256)
    for (let k = 0; k < px.length; k++) hist[px[k]]++
    let bg = 255; for (let k = 0; k < 256; k++) if (hist[k] > hist[bg]) bg = k
    let ink = 0; for (let k = 0; k < 256; k++) if (Math.abs(k - bg) > 28) ink += hist[k]
    if (ink / px.length < 0.0008) out.push(i)
    pix.destroy(); p.destroy()
    if (i % 10 === 9) { ctx.progress(i + 1, n); await ctx.tick() }
  }
  return out
}

/** Draws source pages as artwork onto new sheets. */
async function impose(id, sheets, size, ctx, border) {
  const src = fresh(id)
  src.bake(true, true)
  const dst = new PDFDocument(), map = dst.newGraftMap(), forms = new Map()
  const form = i => { if (!forms.has(i)) forms.set(i, pageForm(dst, map, src, i)); return forms.get(i) }
  for (let s = 0; s < sheets.length; s++) {
    let code = ''
    const xo = {}
    for (const c of sheets[s]) {
      if (c.page == null || c.page < 0) continue
      const f = form(c.page), turn = c.autoTurn && (f.w > f.h) !== (c.w > c.h), fw = turn ? f.h : f.w, fh = turn ? f.w : f.h
      const k = c.scale === 'none' ? 1 : Math.min(c.w / fw, c.h / fh), x = c.x + (c.w - fw * k) * (c.ax ?? 0.5), y = c.y + (c.h - fh * k) * 0.5
      const nm = 'P' + c.page
      xo[nm] = f.ref
      code += 'q\n' + cm(turn ? [0, k, -k, 0, x + fw * k, y] : [k, 0, 0, k, x, y]) + `/${nm} Do\nQ\n`
      if (border) code += `q 0.5 w 0.6 G ${num(x)} ${num(y)} ${num(fw * k)} ${num(fh * k)} re S Q\n`
    }
    const o = dst.addPage([0, 0, ...size(s)], 0, { XObject: xo }, code)
    dst.insertPage(-1, o)
    ctx.progress(s + 1, sheets.length); if (s % 8 === 7) await ctx.tick()
  }
  return dst
}
export async function nup({ id, cols, rows, size, margin = 18, gap = 8, border, order = 'row' }, ctx) {
  const n = view(id).countPages(), per = cols * rows, [W, H] = size, sheets = []
  const cw = (W - 2 * margin - gap * (cols - 1)) / cols, ch = (H - 2 * margin - gap * (rows - 1)) / rows
  for (let i = 0; i < n; i += per) {
    const cells = []
    for (let k = 0; k < per && i + k < n; k++) {
      const c = order === 'row' ? k % cols : Math.floor(k / rows), r = order === 'row' ? Math.floor(k / cols) : k % rows
      cells.push({ page: i + k, x: margin + c * (cw + gap), y: H - margin - (r + 1) * ch - r * gap, w: cw, h: ch })
    }
    sheets.push(cells)
  }
  return one(stem(entry(id).name) + '-' + per + 'up.pdf', finish(await impose(id, sheets, () => size, ctx, border)), PDF, { pages: sheets.length })
}
export async function booklet({ id, size, rtl }, ctx) {
  const n = view(id).countPages(), N = Math.ceil(n / 4) * 4, [W, H] = size, sheets = []
  for (let s = 0; s < N / 2; s++) {
    let l = s % 2 ? s : N - 1 - s, r = s % 2 ? N - 1 - s : s
    if (rtl) [l, r] = [r, l]
    const m = 14
    sheets.push([{ page: l < n ? l : -1, x: m, y: m, w: W / 2 - m, h: H - 2 * m, ax: 1 }, { page: r < n ? r : -1, x: W / 2, y: m, w: W / 2 - m, h: H - 2 * m, ax: 0 }])
  }
  return one(stem(entry(id).name) + '-booklet.pdf', finish(await impose(id, sheets, () => size, ctx)), PDF, { pages: sheets.length })
}
export async function resize({ id, size, margin = 0, orient = 'auto', scale }, ctx) {
  const v = view(id), n = v.countPages(), sizes = []
  for (let i = 0; i < n; i++) {
    const u = upright(v.findPage(i)), land = orient === 'landscape' || (orient === 'auto' && u.w > u.h)
    sizes.push(scale ? [u.w * scale, u.h * scale] : land ? [Math.max(...size), Math.min(...size)] : [Math.min(...size), Math.max(...size)])
  }
  const sheets = sizes.map(([w, h], page) => [{ page, x: margin, y: margin, w: w - 2 * margin, h: h - 2 * margin }])
  return one(stem(entry(id).name) + '-resized.pdf', finish(await impose(id, sheets, i => sizes[i], ctx)), PDF, { pages: n })
}
/** boxes: {pageIndex: [x0,y0,x1,y1]} in displayed coordinates from the top left */
export function crop({ id, boxes }) {
  const doc = fresh(id)
  for (const [i, b] of Object.entries(boxes)) {
    const o = doc.findPage(+i), up = upright(o), inv = Matrix.invert(up.m)
    const pt = (x, y) => [x * inv[0] + (up.h - y) * inv[2] + inv[4], x * inv[1] + (up.h - y) * inv[3] + inv[5]]
    const p = pt(b[0], b[1]), q = pt(b[2], b[3])
    o.put('CropBox', [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])])
  }
  return one(stem(entry(id).name) + '-cropped.pdf', finish(doc, keepLock(id)))
}
export function autoCrop({ id, pages, margin = 8 }) {
  const doc = view(id), out = {}
  for (const i of pages) {
    const p = doc.loadPage(i), pix = pixmapOf(p, 1, { gray: true }), w = pix.getWidth(), h = pix.getHeight(), st = pix.getStride(), px = pix.getPixels()
    let x0 = w, y0 = h, x1 = 0, y1 = 0
    const bg = px[0]
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (Math.abs(px[y * st + x] - bg) > 16) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y }
    out[i] = x1 > x0 && y1 > y0 ? [Math.max(0, x0 - margin), Math.max(0, y0 - margin), Math.min(w, x1 + 1 + margin), Math.min(h, y1 + 1 + margin)] : [0, 0, w, h]
    pix.destroy(); p.destroy()
  }
  return out
}
export function splitSpreads({ id, rtl, skipPortrait = true }) {
  const doc = fresh(id), n = doc.countPages(), plan = []
  for (let i = 0; i < n; i++) {
    const o = doc.findPage(i), up = upright(o)
    if (skipPortrait && up.w <= up.h) { plan.push([o, null]); continue }
    const inv = Matrix.invert(up.m), T = (x, y) => [x * inv[0] + y * inv[2] + inv[4], x * inv[1] + y * inv[3] + inv[5]]
    const box = (a, b) => { const p = T(a, 0), q = T(b, up.h); return [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])] }
    const two = [box(0, up.w / 2), box(up.w / 2, up.w)]
    plan.push([o, rtl ? two.reverse() : two])
  }
  let at = 0
  for (const [o, two] of plan) {
    if (two) {
      const d = doc.newDictionary()
      o.forEach((v, k) => { if (k !== 'Parent') d.put(k, v) })
      for (const k of ['MediaBox', 'Resources', 'Rotate']) { const v = o.getInheritable(k); if (!isNil(v)) d.put(k, v) }
      d.put('CropBox', two[1]); o.put('CropBox', two[0])
      doc.insertPage(at + 1, doc.addObject(d)); at++
    }
    at++
  }
  return one(stem(entry(id).name) + '-split.pdf', finish(doc, keepLock(id)), PDF, { pages: at })
}

/* ================= stamping ================= */
/** Places a form on a page. x,y is the form's bottom-left in upright page coordinates. */
function place(doc, i, ref, { x, y, sx = 1, sy = sx, angle = 0, cx, cy, opacity = 1, under, blend }) {
  const o = doc.findPage(i), up = upright(o), res = ownResources(doc, o)
  let m = [sx, 0, 0, sy, x, y]
  if (angle) { const c = Matrix.translate(-cx, -cy); m = Matrix.concat(Matrix.concat(Matrix.concat(m, c), Matrix.rotate(angle)), Matrix.translate(cx, cy)) }
  let code = cm(Matrix.concat(m, Matrix.invert(up.m)))
  if (opacity < 1 || blend) code = `/${addResource(doc, o, res, 'ExtGState', alphaState(doc, opacity, blend))} gs\n` + code
  code += `/${addResource(doc, o, res, 'XObject', ref)} Do\n`
  addContent(doc, o, code, under)
}
function imageForm(doc, bytes) {
  const img = new MImage(bytes), w = img.getWidth(), h = img.getHeight(), ref = doc.addImage(img)
  return { ref: doc.addStream(toBytes(`${w} 0 0 ${h} 0 0 cm /I Do`), { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, w, h], Resources: { XObject: { I: ref } } }), w, h }
}
export async function watermark({ id, pages, text, image, size = 60, family, bold, color = '#cc2222', opacity = 0.25, angle = 45, layout = 'center', under, width = 0.5 }, ctx) {
  const doc = fresh(id), f = image ? imageForm(doc, image) : textForm(doc, { lines: text.split('\n'), size, family, bold, color, align: 'center' })
  for (let k = 0; k < pages.length; k++) {
    const i = pages[k], up = upright(doc.findPage(i)), s = image ? up.w * width / f.w : 1, w = f.w * s, h = f.h * s, spots = []
    if (layout === 'tile') {
      const dx = Math.max(w, 40) * 1.25, dy = Math.max(h * 3.2, w * 0.55, 60), R = Math.hypot(up.w, up.h) / 2
      for (let r = -Math.ceil(R / dy); r <= Math.ceil(R / dy); r++) for (let c = -Math.ceil(R / dx) - 1; c <= Math.ceil(R / dx); c++) {
        const lx = (c + (r & 1 ? 0.5 : 0)) * dx, ly = r * dy, a = angle * Math.PI / 180, x = up.w / 2 + lx * Math.cos(a) - ly * Math.sin(a), y = up.h / 2 + lx * Math.sin(a) + ly * Math.cos(a)
        if (x > -w && x < up.w + w && y > -w && y < up.h + w) spots.push([x, y])
      }
    } else {
      const m = 28, a = Math.abs(angle * Math.PI / 180), bw = (w * Math.cos(a) + h * Math.sin(a)) / 2, bh = (w * Math.sin(a) + h * Math.cos(a)) / 2
      const [v, hz] = layout === 'center' ? ['c', 'c'] : layout.split('-')
      spots.push([hz === 'l' ? m + bw : hz === 'r' ? up.w - m - bw : up.w / 2, v === 't' ? up.h - m - bh : v === 'b' ? m + bh : up.h / 2])
    }
    for (const [cx, cy] of spots) place(doc, i, f.ref, { x: cx - w / 2, y: cy - h / 2, sx: s, angle, cx, cy, opacity, under })
    ctx.progress(k + 1, pages.length); if (k % 20 === 19) await ctx.tick()
  }
  return one(stem(entry(id).name) + '-watermarked.pdf', finish(doc, keepLock(id)))
}
export async function numberPages({ id, pages, template = '{n}', position = 'b-c', start = 1, digits = 0, size = 10, family, bold, color = '#000000', margin = 28, mirror }, ctx) {
  const doc = fresh(id), total = pages.length + start - 1, date = new Date().toLocaleDateString()
  for (let k = 0; k < pages.length; k++) {
    const n = String(k + start).padStart(digits, '0'), line = template.replace(/\{n\}/g, n).replace(/\{total\}/g, String(total).padStart(digits, '0')).replace(/\{file\}/g, stem(entry(id).name)).replace(/\{date\}/g, date)
    const f = textForm(doc, { lines: line.split('\n'), size, family, bold, color, align: { l: 'left', c: 'center', r: 'right' }[position[2]] }), up = upright(doc.findPage(pages[k]))
    let hz = position[2]
    if (mirror && k % 2 && hz !== 'c') hz = hz === 'l' ? 'r' : 'l'
    place(doc, pages[k], f.ref, { x: hz === 'l' ? margin : hz === 'r' ? up.w - margin - f.w : (up.w - f.w) / 2, y: position[0] === 't' ? up.h - margin - f.h : margin })
    ctx.progress(k + 1, pages.length); if (k % 20 === 19) await ctx.tick()
  }
  return one(stem(entry(id).name) + '-numbered.pdf', finish(doc, keepLock(id)))
}
export async function overlay({ id, stampId, under, repeat = true }, ctx) {
  const doc = fresh(id), st = fresh(stampId), n = doc.countPages(), m = st.countPages(), map = doc.newGraftMap(), forms = []
  st.bake(true, true)
  for (let i = 0; i < n; i++) {
    if (i >= m && !repeat) break
    const f = forms[i % m] ||= pageForm(doc, map, st, i % m), up = upright(doc.findPage(i)), s = Math.min(up.w / f.w, up.h / f.h)
    place(doc, i, f.ref, { x: (up.w - f.w * s) / 2, y: (up.h - f.h * s) / 2, sx: s, under })
    ctx.progress(i + 1, n); if (i % 20 === 19) await ctx.tick()
  }
  return one(stem(entry(id).name) + '-overlaid.pdf', finish(doc, keepLock(id)))
}

/* ================= editor output ================= */
const smooth = pts => {
  if (pts.length < 3) return pts
  const out = [pts[0]]
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2, d = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]), steps = Math.min(6, Math.max(1, Math.round(d / 2)))
    for (let s = 1; s <= steps; s++) {
      const t = s / steps, t2 = t * t, t3 = t2 * t
      out.push([0, 1].map(k => 0.5 * (2 * p1[k] + (p2[k] - p0[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (3 * p1[k] - p0[k] - 3 * p2[k] + p3[k]) * t3)))
    }
  }
  return out
}
const norm = r => [Math.min(r[0], r[2]), Math.min(r[1], r[3]), Math.max(r[0], r[2]), Math.max(r[1], r[3])]
const quad = r => [r[0], r[1], r[2], r[1], r[0], r[3], r[2], r[3]]

function setFields(page, values) {
  const ws = page.getWidgets()
  for (const f of values) {
    const w = ws[f.index]
    if (!w) continue
    try {
      if (f.type === 'text') w.setTextValue(f.value)
      else if (f.type === 'combobox' || f.type === 'listbox') w.setChoiceValue(f.value)
      else if (f.type === 'checkbox' || f.type === 'radiobutton') {
        const as = w.getObject().get('AS'), on = !isNil(as) && as.asName() !== 'Off'
        if (on !== f.on && (f.type === 'checkbox' || f.on)) w.toggle()
      }
      w.update()
    } catch { /* leave a field that refuses its value */ }
  }
}
/** Applies one page worth of editor items to a PDF page. Coordinates run from the top left of the displayed page. */
function drawItems(doc, i, items, assets, solid) {
  let page = doc.loadPage(i)
  const redact = (rects, black, img, art, txt) => {
    for (const r of rects) { if (r.length !== 4 || !r.every(Number.isFinite)) throw new Error('Bad redaction area'); const a = page.createAnnotation('Redact'); a.setRect(norm(r)); a.applyRedaction(black ? 1 : 0, img, art, txt) }
  }
  const gone = items.filter(t => t.kind === 'redact'), swaps = items.filter(t => t.kind === 'retext')
  if (gone.length) redact(gone.map(t => t.rect), true, 2, 1, 0)
  if (swaps.length) redact(swaps.flatMap(t => t.remove), false, 0, 0, 0)
  if (gone.length || swaps.length) { page.update(); page = doc.loadPage(i) }
  const up = upright(doc.findPage(i)), H = up.h
  // artwork that becomes part of the page
  for (const t of items) {
    if (t.kind === 'text' || t.kind === 'retext') {
      if (!t.lines.some(l => l.trim())) continue
      if (t.bg) box(t.x, t.y, t.w, t.h, t.bg)
      const f = textForm(doc, { ...t, width: t.kind === 'text' ? t.w : 0 }), top = t.baseline != null ? t.baseline - baselineOf(t.family, t.size, t.size * (t.lineHeight || 1.2)) : t.y
      place(doc, i, f.ref, { x: t.x, y: H - top - f.h, sx: t.sx || 1, sy: 1, angle: -(t.rotate || 0), cx: t.x + (t.w || f.w) / 2, cy: H - t.y - (t.h || f.h) / 2, opacity: t.opacity ?? 1 })
    } else if (t.kind === 'image') {
      const f = imageForm(doc, assets[t.asset])
      place(doc, i, f.ref, { x: t.x, y: H - t.y - t.h, sx: t.w / f.w, sy: t.h / f.h, angle: -(t.rotate || 0), cx: t.x + t.w / 2, cy: H - t.y - t.h / 2, opacity: t.opacity ?? 1 })
    } else if (solid && t.kind === 'shape') {
      const [a, b, c, d] = t.rect, w = c - a, h = d - b, K = 0.5523, o = doc.findPage(i), y = v => num(H - v)
      let code = rgbOp(parseColor(t.color), 'RG') + num(t.width) + ' w\n' + (t.fill ? rgbOp(parseColor(t.fill)) : '')
      if (t.shape === 'line') code += `${num(a)} ${y(b)} m ${num(c)} ${y(d)} l S\n`
      else if (t.shape === 'ellipse') {
        const mx = a + w / 2, my = b + h / 2, kx = w / 2 * K, ky = h / 2 * K
        code += `${num(a)} ${y(my)} m ${num(a)} ${y(my - ky)} ${num(mx - kx)} ${y(b)} ${num(mx)} ${y(b)} c ${num(mx + kx)} ${y(b)} ${num(c)} ${y(my - ky)} ${num(c)} ${y(my)} c ${num(c)} ${y(my + ky)} ${num(mx + kx)} ${y(d)} ${num(mx)} ${y(d)} c ${num(mx - kx)} ${y(d)} ${num(a)} ${y(my + ky)} ${num(a)} ${y(my)} c h ${t.fill ? 'B' : 'S'}\n`
      } else code += `${num(a)} ${y(d)} ${num(w)} ${num(h)} re ${t.fill ? 'B' : 'S'}\n`
      addContent(doc, o, cm(Matrix.invert(upright(o).m)) + code)
    } else if (t.kind === 'cover') box(...[t.rect[0], t.rect[1], t.rect[2] - t.rect[0], t.rect[3] - t.rect[1]], t.fill)
  }
  function box(x, y, w, h, c) {
    const o = doc.findPage(i)
    addContent(doc, o, cm(Matrix.invert(upright(o).m)) + rgbOp(parseColor(c)) + `${num(x)} ${num(H - y - h)} ${num(w)} ${num(h)} re f\n`)
  }
  // markup that stays editable as standard PDF comments
  page = doc.loadPage(i)
  for (const t of items) {
    if (solid) break
    let a = null
    const c = t.color && parseColor(t.color)
    if (t.kind === 'mark') {
      a = page.createAnnotation({ highlight: 'Highlight', underline: 'Underline', strike: 'StrikeOut', squiggly: 'Squiggly' }[t.style])
      a.setQuadPoints(t.rects.map(quad)); a.setColor(c)
    } else if (t.kind === 'ink') {
      a = page.createAnnotation('Ink'); a.setInkList(t.paths.map(smooth)); a.setColor(c); a.setBorderWidth(t.width)
    } else if (t.kind === 'shape') {
      if (t.shape === 'line' || t.shape === 'arrow') { a = page.createAnnotation('Line'); a.setLine([t.rect[0], t.rect[1]], [t.rect[2], t.rect[3]]); if (t.shape === 'arrow') a.setLineEndingStyles('None', 'ClosedArrow'); if (t.shape === 'arrow') a.setInteriorColor(c) }
      else { a = page.createAnnotation(t.shape === 'ellipse' ? 'Circle' : 'Square'); a.setRect(norm(t.rect)); if (t.fill) a.setInteriorColor(parseColor(t.fill)) }
      a.setColor(c); a.setBorderWidth(t.width)
    } else if (t.kind === 'note') {
      a = page.createAnnotation('Text'); a.setRect([t.x, t.y, t.x + 20, t.y + 20]); a.setContents(t.text); a.setColor(c || [1, 0.85, 0.2])
    } else if (t.kind === 'link') { page.createLink(norm(t.rect), /^[a-z]+:/i.test(t.uri) ? t.uri : 'https://' + t.uri); continue }
    if (!a) continue
    if (t.opacity != null && t.opacity < 1) a.setOpacity(t.opacity)
    if (t.text && t.kind !== 'note') a.setContents(t.text)
    a.update()
  }
  page.update()
}
export async function applyEdits({ id, pages, assets = {}, flatten, name }, ctx) {
  const doc = fresh(id), keys = Object.keys(pages)
  for (let k = 0; k < keys.length; k++) {
    const i = +keys[k], e = pages[keys[k]]
    if (e.fields?.length) { const p = doc.loadPage(i); setFields(p, e.fields); p.update() }
    if (e.items?.length) drawItems(doc, i, e.items, assets)
    ctx.progress(k + 1, keys.length); await ctx.tick()
  }
  if (flatten) doc.bake(true, true)
  return one(name || stem(entry(id).name) + '-edited.pdf', finish(doc, keepLock(id)))
}
/** Builds a PDF from drawing instructions: [{w,h,bg,items}] */
export async function drawDocument({ pages, assets = {}, name }, ctx) {
  const doc = new PDFDocument()
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i]
    doc.insertPage(-1, doc.addPage([0, 0, p.w, p.h], 0, {}, p.bg ? rgbOp(parseColor(p.bg)) + `0 0 ${num(p.w)} ${num(p.h)} re f` : ''))
    if (p.items.length) drawItems(doc, i, p.items, assets, true)
    ctx.progress(i + 1, pages.length); await ctx.tick()
  }
  return one(name, finish(doc))
}

/* ================= to PDF ================= */
export async function htmlToPdf({ parts, size = [595.28, 841.89], margin = 50, css = '', name, title }, ctx) {
  const docs = parts.map(h => {
    const d = Document.openDocument(toBytes(`<html><head><style>@page{margin:${margin}pt}${css}</style></head><body>${h}</body></html>`), 'doc.html')
    d.layout(size[0], size[1], 11)
    return d
  })
  const pdf = await printToPdf(docs, ctx.tick, i => ctx.progress(i, i + 1))
  if (title) pdf.setMetaData('info:Title', title)
  try { pdf.subsetFonts() } catch { /* keep full */ }
  return one(name, save(pdf), PDF, { pages: pdf.countPages() })
}
export async function docToPdf({ bytes, name, size = [595.28, 841.89], fontSize = 11 }, ctx) {
  const d = openDoc(bytes, name)
  if (/\.(epub|mobi|fb2|txt|html?|xhtml|md|markdown)$/i.test(name)) d.layout(size[0], size[1], fontSize)
  const pdf = d.isPDF() ? d : await printToPdf([d], ctx.tick, i => ctx.progress(i, i + 1))
  const t = d.getMetaData('info:Title')
  if (t) pdf.setMetaData('info:Title', t)
  try { pdf.subsetFonts() } catch { /* keep full */ }
  return one(stem(name) + '.pdf', save(pdf), PDF, { pages: pdf.countPages() })
}
function exifOrientation(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) return 1
  let o = 2
  while (o + 10 < b.length && b[o] === 0xff) {
    const len = b[o + 2] << 8 | b[o + 3]
    if (b[o + 1] === 0xe1 && b[o + 4] === 0x45 && b[o + 5] === 0x78) {
      const t = o + 10, le = b[t] === 0x49, u16 = p => le ? b[p] | b[p + 1] << 8 : b[p] << 8 | b[p + 1], u32 = p => le ? u16(p) | u16(p + 2) << 16 : u16(p) << 16 | u16(p + 2)
      const ifd = t + u32(t + 4), n = u16(ifd)
      for (let i = 0; i < n && ifd + 2 + i * 12 + 12 < b.length; i++) if (u16(ifd + 2 + i * 12) === 0x112) return u16(ifd + 2 + i * 12 + 8)
      return 1
    }
    if (b[o + 1] === 0xda) break
    o += 2 + len
  }
  return 1
}
/** images: [{bytes, rotate, ptW, ptH} | {bits, w, h, dpi}] */
export async function imagesToPdf({ images, page = 'fit', margin = 0, orient = 'auto', fit = 'contain', dpi, perPage = 1, name = 'images.pdf', title }, ctx) {
  const doc = new PDFDocument(), cells = []
  for (let k = 0; k < images.length; k++) {
    const im = images[k]
    let ref, w, h, res = dpi || im.dpi || 0, turn = im.rotate || 0
    if (im.bits) {
      ref = doc.addStream(im.bits, { Type: 'XObject', Subtype: 'Image', Width: im.w, Height: im.h, ColorSpace: 'DeviceGray', BitsPerComponent: 1 }); w = im.w; h = im.h
    } else {
      const img = new MImage(im.bytes)
      ref = doc.addImage(img); w = img.getWidth(); h = img.getHeight(); res ||= img.getXResolution()
      turn += { 3: 180, 6: 90, 8: 270 }[exifOrientation(im.bytes)] || 0
    }
    turn = ((turn % 360) + 360) % 360
    if (!res || res < 30 || res === 72) res = 96
    if (Math.max(w, h) / res * 72 > 2000) res = Math.max(w, h) / 11.69
    cells.push({ ref, turn, w: turn % 180 ? h : w, h: turn % 180 ? w : h, res })
    ctx.progress(k + 1, images.length); await ctx.tick()
  }
  for (let i = 0; i < cells.length; i += perPage) {
    const set = cells.slice(i, i + perPage), c0 = set[0]
    let W, H
    if (page === 'fit') { W = c0.w / c0.res * 72 + 2 * margin; H = set.reduce((a, c) => a + c.h / c.res * 72, 0) + 2 * margin } else {
      const land = orient === 'landscape' || (orient === 'auto' && perPage === 1 && c0.w > c0.h)
      W = land ? Math.max(...page) : Math.min(...page); H = land ? Math.min(...page) : Math.max(...page)
    }
    let code = ''
    const xo = {}, slot = (H - 2 * margin) / perPage
    set.forEach((c, k) => {
      const bw = W - 2 * margin, bh = slot - (perPage > 1 ? 12 : 0), y0 = H - margin - (k + 1) * slot + (perPage > 1 ? 6 : 0)
      let s = fit === 'cover' ? Math.max(bw / c.w, bh / c.h) : Math.min(bw / c.w, bh / c.h)
      if (fit === 'actual') s = Math.min(s, 72 / c.res)
      const w = c.w * s, h = c.h * s, x = margin + (bw - w) / 2, y = y0 + (bh - h) / 2
      const m = { 0: [w, 0, 0, h, x, y], 90: [0, -h, w, 0, x, y + h], 180: [-w, 0, 0, -h, x + w, y + h], 270: [0, h, -w, 0, x + w, y] }[c.turn]
      xo['I' + k] = c.ref
      code += 'q\n' + (fit === 'cover' ? `${num(margin)} ${num(y0)} ${num(bw)} ${num(bh)} re W n\n` : '') + cm(m) + `/I${k} Do\nQ\n`
    })
    doc.insertPage(-1, doc.addPage([0, 0, W, H], 0, { XObject: xo }, code))
  }
  if (title) doc.setMetaData('info:Title', title)
  return one(name, save(doc, 'encrypt=none', 'garbage=compact,compress=yes,compress-images=yes,objstms=yes'), PDF, { pages: Math.ceil(cells.length / perPage) })
}

/* ================= from PDF ================= */
export async function toImages({ id, pages, dpi = 150, format = 'png', quality = 85, gray }, ctx) {
  const doc = view(id), files = [], base = stem(entry(id).name), n = doc.countPages()
  for (let k = 0; k < pages.length; k++) {
    const p = doc.loadPage(pages[k]), nm = base + '-' + pad(pages[k] + 1, n)
    if (format === 'svg') {
      const buf = new Buffer(), w = new DocumentWriter(buf, 'svg', 'text=path'), b = p.getBounds()
      p.run(w.beginPage(b), Matrix.identity); w.endPage(); w.close()
      files.push(file(nm + '.svg', buf.asUint8Array().slice(), 'image/svg+xml'))
    } else {
      const b = p.getBounds(), area = (b[2] - b[0]) * (b[3] - b[1]) * (dpi / 72) ** 2, s = dpi / 72 * (area > 120e6 ? Math.sqrt(120e6 / area) : 1)
      const pix = pixmapOf(p, s, { gray, alpha: format === 'webp' })
      pix.setResolution(dpi, dpi)
      if (format === 'webp') files.push({ name: nm + '.webp', type: 'image/webp', w: pix.getWidth(), h: pix.getHeight(), raw: new Uint8ClampedArray(pix.getPixels()) })
      else files.push(format === 'jpg' ? file(nm + '.jpg', pix.asJPEG(quality).slice(), 'image/jpeg') : file(nm + '.png', pix.asPNG().slice(), 'image/png'))
      pix.destroy()
    }
    p.destroy()
    ctx.progress(k + 1, pages.length); await ctx.tick()
  }
  return { files }
}
const imgObjects = function* (doc) {
  const n = doc.countObjects()
  for (let i = 1; i < n; i++) {
    let o
    try { o = doc.newIndirect(i); if (!o.isStream()) continue; const s = o.get('Subtype'); if (isNil(s) || s.asName() !== 'Image') continue } catch { continue }
    yield [i, o]
  }
}
export async function extractImages({ id, min = 32 }, ctx) {
  const doc = view(id), files = [], masks = new Set(), n = doc.countObjects()
  for (const [, o] of imgObjects(doc)) { const m = o.get('SMask'), k = o.get('Mask'); if (!isNil(m) && m.isIndirect()) masks.add(m.asIndirect()); if (!isNil(k) && k.isIndirect()) masks.add(k.asIndirect()) }
  for (const [i, o] of imgObjects(doc)) {
    if (masks.has(i) || o.get('Width').asNumber() < min || o.get('Height').asNumber() < min) continue
    try {
      const nm = stem(entry(id).name) + '-image-' + (files.length + 1), flt = o.get('Filter'), smask = o.get('SMask'), cs = o.get('ColorSpace')
      const f = !isNil(flt) && (flt.isName() ? flt.asName() : flt.length === 1 ? flt.get(0).asName() : '')
      const plain = !isNil(cs) && ((cs.isName() && cs.asName() !== 'DeviceCMYK') || (cs.isArray() && cs.get(0).asName() === 'ICCBased' && cs.get(1).get('N').asNumber() !== 4))
      if (f === 'DCTDecode' && isNil(smask) && plain) files.push(file(nm + '.jpg', o.readRawStream().asUint8Array().slice(), 'image/jpeg'))
      else {
        const img = doc.loadImage(o)
        let pix = img.toPixmap()
        if (pix.getColorSpace() && !pix.getColorSpace().isGray()) pix = toRGB(pix)
        const mk = !isNil(smask) && doc.loadImage(smask)
        if (mk) { const w = img.getWidth(), h = img.getHeight(), out = new Pixmap(RGB, [0, 0, w, h], true); out.clear(); const d = new DrawDevice(Matrix.identity, out); d.fillImage(new MImage(pix, mk), [w, 0, 0, h, 0, 0], 1); d.close(); pix = out }
        files.push(file(nm + '.png', pix.asPNG().slice(), 'image/png'))
      }
    } catch { /* skip one that will not decode */ }
    ctx.progress(i, n); await ctx.tick()
  }
  return { files }
}
export async function toText({ id, pages, format }, ctx) {
  const doc = view(id), base = stem(entry(id).name)
  let out = ''
  const model = []
  for (let k = 0; k < pages.length; k++) {
    const p = doc.loadPage(pages[k])
    if (format === 'txt') out += p.toStructuredText('preserve-whitespace,dehyphenate').asText().trimEnd() + '\n\n'
    else if (format === 'html') out += p.toStructuredText('preserve-images').asHTML(pages[k] + 1)
    else model.push(analysePage(doc, p, { images: false }))
    ctx.progress(k + 1, pages.length); await ctx.tick()
  }
  if (format === 'md') out = toMarkdown(model)
  if (format === 'html') out = `<!DOCTYPE html>\n<html><head><meta charset="utf-8"><title>${base.replace(/[<&]/g, '')}</title><style>body{background:#777;margin:0}body>div{position:relative;background:#fff;margin:1em auto;box-shadow:0 1px 6px #0006}p{position:absolute;white-space:pre;margin:0}</style></head><body>\n${out}</body></html>`
  const T = { txt: ['.txt', 'text/plain'], md: ['.md', 'text/markdown'], html: ['.html', 'text/html'] }[format]
  return one(base + T[0], toBytes(out), T[1], { text: format === 'html' ? '' : out, empty: format !== 'html' && !out.trim() })
}
export async function toOffice({ id, pages, format, headings = true, dpi = 150 }, ctx) {
  const doc = view(id), base = stem(entry(id).name), model = []
  for (let k = 0; k < pages.length; k++) {
    const p = doc.loadPage(pages[k])
    if (format === 'pptx') {
      const pix = pixmapOf(p, dpi / 72, { alpha: false }), b = p.getBounds()
      model.push({ w: b[2] - b[0], h: b[3] - b[1], image: pix.asJPEG(88).slice(), notes: p.toStructuredText('').asText() })
      pix.destroy()
    } else model.push(analysePage(doc, p, { images: format === 'docx', loose: format !== 'docx' }))
    ctx.progress(k + 1, pages.length); await ctx.tick()
  }
  const O = 'application/vnd.openxmlformats-officedocument.'
  if (format === 'docx') return one(base + '.docx', toDocx(model, { headings }), O + 'wordprocessingml.document', { empty: !model.some(m => m.items.length) })
  if (format === 'pptx') return one(base + '.pptx', toPptx(model), O + 'presentationml.presentation')
  if (format === 'csv') return one(base + '.csv', toBytes('\ufeff' + toCsv(model)), 'text/csv')
  return one(base + '.xlsx', toXlsx(model), O + 'spreadsheetml.sheet', { empty: !model.some(m => m.items.length) })
}

/* ================= size ================= */
const LEVELS = { light: [220, 85], balanced: [150, 72], strong: [110, 55], extreme: [72, 38] }
function shownSizes(doc) {
  const seen = new Map()
  const note = (img, m) => { const k = img.getWidth() + 'x' + img.getHeight(), w = Math.hypot(m[0], m[1]), h = Math.hypot(m[2], m[3]), c = seen.get(k) || [0, 0]; seen.set(k, [Math.max(c[0], w), Math.max(c[1], h)]) }
  const dev = new Device({ fillImage: (img, m) => note(img, m), fillImageMask: (img, m) => note(img, m), clipImageMask: (img, m) => note(img, m) })
  for (let i = 0; i < doc.countPages(); i++) try { doc.loadPage(i).run(dev, Matrix.identity) } catch { /* unreadable page */ }
  dev.close()
  return seen
}
async function shrinkImages(doc, dpi, q, gray, ctx) {
  const shown = shownSizes(doc), all = [...imgObjects(doc)]
  let done = 0
  for (const [, o] of all) {
    ctx.progress(++done, all.length); await ctx.tick()
    try {
      const W = o.get('Width').asNumber(), H = o.get('Height').asNumber(), bpc = o.get('BitsPerComponent')
      const mask = o.get('ImageMask'), key = o.get('Mask')
      if (W * H < 4096 || (!isNil(mask) && mask.asBoolean()) || (!isNil(bpc) && bpc.asNumber() === 1) || (!isNil(key) && key.isArray()) || !isNil(o.get('Matte'))) continue
      const raw = o.readRawStream().length, at = shown.get(W + 'x' + H)
      const k = at && at[0] > 1 ? Math.min(1, dpi / 72 * Math.max(at[0] / W, at[1] / H)) : Math.min(1, 1600 / Math.max(W, H))
      const w = k < 0.9 ? Math.max(1, Math.round(W * k)) : W, h = k < 0.9 ? Math.max(1, Math.round(H * k)) : H
      let pix = doc.loadImage(o).toPixmap()
      const wasGray = pix.getColorSpace()?.isGray() ?? true, cs = wasGray || gray ? GRAY : RGB
      if (w !== W || h !== H || pix.getAlpha()) {
        const s = new Pixmap(cs, [0, 0, w, h], false); s.clear(255)
        const d = new DrawDevice(Matrix.identity, s); d.fillImage(new MImage(pix), [w, 0, 0, h, 0, 0], 1); d.close()
        pix.destroy(); pix = s
      } else if (pix.getColorSpace()?.getNumberOfComponents() !== cs.getNumberOfComponents()) { const c = pix.convertToColorSpace(cs, false); pix.destroy(); pix = c }
      const jpg = pix.asJPEG(q).slice()
      pix.destroy()
      if (jpg.length > raw * 0.92 && !(gray && !wasGray)) continue
      o.writeRawStream(jpg)
      o.put('Filter', doc.newName('DCTDecode')); o.put('ColorSpace', doc.newName(wasGray || gray ? 'DeviceGray' : 'DeviceRGB')); o.put('BitsPerComponent', 8); o.put('Width', w); o.put('Height', h)
      o.delete('DecodeParms'); o.delete('Decode'); o.delete('Intent')
    } catch { /* leave images that will not decode */ }
  }
}
async function squeeze(id, dpi, q, ctx) {
  const doc = fresh(id)
  await shrinkImages(doc, dpi, q, false, ctx)
  try { doc.subsetFonts() } catch { /* keep fonts */ }
  for (let i = 0; i < doc.countPages(); i++) { const o = doc.findPage(i); o.delete('Thumb'); o.delete('PieceInfo') }
  doc.getTrailer().get('Root').delete('PieceInfo')
  const out = save(doc, keepLock(id), SAVE + ',compress-fonts=yes,compression-effort=90')
  doc.destroy()
  return out
}
export async function compress({ id, level = 'balanced', target }, ctx) {
  const e = entry(id), before = e.bytes.length
  let out
  if (target) {
    for (const [dpi, q] of [[220, 85], [170, 78], [150, 70], [125, 60], [100, 50], [80, 40], [60, 32], [45, 25]]) {
      ctx.progress(0, 1, `Trying ${dpi} dpi`)
      const o = await squeeze(id, dpi, q, ctx)
      if (!out || o.length < out.length) out = o
      if (o.length <= target) break
    }
  } else out = await squeeze(id, ...LEVELS[level], ctx)
  const kept = out.length >= before
  return one(stem(e.name) + '-compressed.pdf', kept ? e.bytes.slice() : out, PDF, { before, after: Math.min(before, out.length), missed: target ? Math.min(before, out.length) > target : false, kept })
}

/* ================= colour ================= */
/** Replays every page through a device that rewrites colours, so text stays text. */
export async function recolor({ id, mode }, ctx) {
  const src = fresh(id), n = src.countPages(), buf = new Buffer(), w = new DocumentWriter(buf, 'pdf', '')
  src.bake(true, true)
  const lum = (cs, c) => { const k = cs.getNumberOfComponents(); if (k === 1 && cs.isGray()) return c[0]; if (k === 3 && cs.isRGB()) return 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]; if (cs.isCMYK()) return Math.max(0, 1 - c[3] - (0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]) * (1 - c[3])); const p = new Pixmap(cs, [0, 0, 1, 1], false); p.getPixels().set(c.map(v => v * 255)); const g = p.convertToColorSpace(GRAY).getPixels()[0] / 255; return g }
  const map = (cs, c) => { const l = lum(cs, c); return [mode === 'invert' ? 1 - l * 0.93 : mode === 'black' ? (l > 0.85 ? 1 : 0) : l] }
  const cache = new Map(), held = [] // keep sources alive so their pointers stay unique
  const conv = img => {
    if (cache.has(img.pointer)) return cache.get(img.pointer)
    let pix = img.toPixmap()
    pix = pix.convertToColorSpace(GRAY, false)
    if (mode === 'invert') pix.invert()
    const m = img.getMask(), r = m ? new MImage(pix, m) : pix.getWidth() * pix.getHeight() > 40000 ? new MImage(pix.asJPEG(88)) : new MImage(pix)
    cache.set(img.pointer, r); held.push(img)
    return r
  }
  for (let i = 0; i < n; i++) {
    const p = src.loadPage(i), b = p.getBounds(), out = w.beginPage([0, 0, b[2] - b[0], b[3] - b[1]])
    if (mode === 'invert') { const path = new Path(); path.rect(0, 0, b[2] - b[0], b[3] - b[1]); out.fillPath(path, false, Matrix.identity, GRAY, [0.07], 1) }
    const dev = new Device({
      fillPath: (a, eo, m, cs, c, al) => out.fillPath(a, eo, m, GRAY, map(cs, c), al),
      strokePath: (a, s, m, cs, c, al) => out.strokePath(a, s, m, GRAY, map(cs, c), al),
      clipPath: (a, eo, m) => out.clipPath(a, eo, m), clipStrokePath: (a, s, m) => out.clipStrokePath(a, s, m),
      fillText: (t, m, cs, c, al) => out.fillText(t, m, GRAY, map(cs, c), al), strokeText: (t, s, m, cs, c, al) => out.strokeText(t, s, m, GRAY, map(cs, c), al),
      clipText: (t, m) => out.clipText(t, m), clipStrokeText: (t, s, m) => out.clipStrokeText(t, s, m), ignoreText: (t, m) => out.ignoreText(t, m),
      fillShade: (s, m, al) => {
        const r = [0, 0, b[2] - b[0], b[3] - b[1]], k = 1.5, pix = new Pixmap(RGB, [0, 0, Math.ceil(r[2] * k), Math.ceil(r[3] * k)], true); pix.clear()
        const d = new DrawDevice(Matrix.scale(k, k), pix); d.fillShade(s, m, 1); d.close()
        const px = pix.getPixels(), g = new Pixmap(GRAY, pix.getBounds(), false), a = new Pixmap(GRAY, pix.getBounds(), false), gp = g.getPixels(), ap = a.getPixels()
        for (let j = 0, q = 0; q < gp.length; j += 4, q++) { const A = px[j + 3], l = A ? (0.299 * px[j] + 0.587 * px[j + 1] + 0.114 * px[j + 2]) * 255 / A : 0; gp[q] = mode === 'invert' ? 255 - l * 0.93 : l; ap[q] = A }
        out.fillImage(new MImage(g, new MImage(a)), [r[2], 0, 0, r[3], 0, 0], al)
      },
      fillImage: (img, m, al) => out.fillImage(conv(img), m, al),
      fillImageMask: (img, m, cs, c, al) => out.fillImageMask(img, m, GRAY, map(cs, c), al), clipImageMask: (img, m) => out.clipImageMask(img, m),
      popClip: () => out.popClip(), beginMask: (a, l, cs, c) => out.beginMask(a, l, cs, c), endMask: () => out.endMask(),
      beginGroup: (a, cs, i2, k, bm, al) => out.beginGroup(a, GRAY, i2, k, mode === 'invert' ? 'Normal' : bm, al), endGroup: () => out.endGroup(),
    })
    p.run(dev, [1, 0, 0, 1, -b[0], -b[1]]); dev.close()
    w.endPage()
    ctx.progress(i + 1, n); await ctx.tick()
  }
  w.close()
  const pdf = new PDFDocument(buf.asUint8Array().slice()), ol = readOutline(src)
  if (ol.length) writeOutline(pdf, ol)
  try { pdf.subsetFonts() } catch { /* keep */ }
  return one(stem(entry(id).name) + (mode === 'invert' ? '-dark.pdf' : mode === 'black' ? '-black.pdf' : '-gray.pdf'), save(pdf))
}

/* ================= security and properties ================= */
const PERMS = { print: 4 | 2048, modify: 8, copy: 16, annotate: 32, fill: 256, assemble: 1024 }
function optionValue(v) {
  if (!v.includes(',') && !v.startsWith('"')) return v
  if (!v.includes('"')) return '"' + v + '"'
  throw new AppError('password', 'A password cannot contain both a comma and a double quote. Remove one of them.')
}
export function protect({ id, user = '', owner = '', allow = {} }) {
  const doc = fresh(id), own = owner || user
  let p = -3904 // every reserved bit as the spec wants them, nothing allowed
  for (const [k, bit] of Object.entries(PERMS)) if (allow[k]) p |= bit
  p |= 512 // screen readers may always read
  const out = save(doc, `encrypt=aes-256,user-password=${optionValue(user)},owner-password=${optionValue(own)},permissions=${p}`)
  const chk = Document.openDocument(out.slice(), 'a.pdf')
  if (user && (!chk.needsPassword() || !chk.authenticatePassword(user))) throw new AppError('password', 'The file could not be locked with that password. Try letters, digits and simple symbols.')
  return one(stem(entry(id).name) + '-locked.pdf', out)
}
export const unlock = ({ id }) => one(stem(entry(id).name).replace(/-locked$/, '') + '-unlocked.pdf', finish(fresh(id), 'encrypt=none'))
export function setMetadata({ id, values }) {
  const doc = fresh(id)
  for (const [k, v] of Object.entries(values)) doc.setMetaData('info:' + k, v)
  doc.getTrailer().get('Root').delete('Metadata')
  return one(entry(id).name, finish(doc, keepLock(id)))
}
export function sanitize({ id, meta = true, scripts = true, files = true, annots, links: lk, forms }) {
  const doc = fresh(id), root = doc.getTrailer().get('Root'), names = root.get('Names'), did = []
  if (forms) doc.bake(false, true)
  if (meta) {
    // Empty the record itself: in files with a compressed index, removing it from the trailer has no effect.
    const info = doc.getTrailer().get('Info'), keys = []
    if (!isNil(info)) { info.forEach((v, k) => keys.push(k)); for (const k of keys) info.delete(k) }
    doc.getTrailer().delete('Info'); root.delete('Metadata'); root.delete('PieceInfo'); did.push('document properties')
  }
  if (scripts) { root.delete('OpenAction'); root.delete('AA'); if (!isNil(names)) names.delete('JavaScript'); const af = root.get('AcroForm'); if (!isNil(af)) af.delete('XFA'); did.push('scripts and automatic actions') }
  if (files) { try { for (const k of Object.keys(doc.getEmbeddedFiles())) doc.deleteEmbeddedFile(k) } catch { /* none */ } if (!isNil(names)) names.delete('EmbeddedFiles'); root.delete('AF'); did.push('attached files') }
  for (let i = 0; i < doc.countPages(); i++) {
    const o = doc.findPage(i)
    if (meta) { o.delete('Metadata'); o.delete('PieceInfo'); o.delete('LastModified'); o.delete('Thumb') }
    if (scripts) o.delete('AA')
    const an = o.get('Annots')
    if (isNil(an) || !an.isArray()) continue
    const keep = doc.newArray()
    an.forEach(a => {
      const t = isNil(a.get('Subtype')) ? '' : a.get('Subtype').asName()
      if (files && t === 'FileAttachment') return
      if (lk && t === 'Link') return
      if (annots && !['Link', 'Widget'].includes(t)) return
      if (scripts) { a.delete('AA'); const act = a.get('A'); if (!isNil(act) && !isNil(act.get('S')) && ['JavaScript', 'Launch'].includes(act.get('S').asName())) a.delete('A') }
      keep.push(a)
    })
    o.put('Annots', keep)
  }
  if (annots) did.push('comments')
  if (lk) did.push('links')
  return one(stem(entry(id).name) + '-clean.pdf', save(doc, keepLock(id), SAVE + ',regenerate-id=yes'), PDF, { did })
}
export function flatten({ id, annots = true, forms = true }) {
  const doc = fresh(id)
  doc.bake(annots, forms)
  return one(stem(entry(id).name) + '-flat.pdf', finish(doc, keepLock(id)))
}
export async function repair({ bytes, name, password }) {
  let doc = openDoc(bytes, 'file.pdf', password), n = doc.countPages(), fixed = doc.wasRepaired()
  if (!n) { // the page list itself is lost: collect whatever pages are still in the file
    const dst = new PDFDocument(), map = dst.newGraftMap()
    for (let i = 1; i < doc.countObjects(); i++) try {
      const o = doc.newIndirect(i), t = o.isDictionary() && o.get('Type')
      if (!t || isNil(t) || t.asName() !== 'Page') continue
      o.delete('Parent'); o.delete('Annots')
      if (isNil(o.get('MediaBox'))) o.put('MediaBox', [0, 0, 595, 842])
      dst.insertPage(-1, map.graftObject(o))
    } catch { /* damaged object */ }
    doc = dst; n = dst.countPages(); fixed = true
    if (!n) throw new AppError('unreadable', 'No pages could be recovered from this file.')
  }
  const out = save(doc, doc.getMetaData('encryption') ? 'encrypt=keep' : 'encrypt=none', SAVE + ',clean=yes')
  return one(stem(name) + '-repaired.pdf', out, PDF, { fixed, pages: n })
}
export const setOutline = ({ id, items }) => { const doc = fresh(id); writeOutline(doc, items); return one(entry(id).name, finish(doc, keepLock(id))) }
export function guessOutline({ id }) {
  const doc = view(id), lines = [], sizes = {}
  for (let i = 0; i < doc.countPages(); i++) for (const l of textLines({ id, page: i })) { const s = Math.round(l.size * 2) / 2; sizes[s] = (sizes[s] || 0) + l.text.length; lines.push({ s, l, page: i }) }
  const body = +Object.entries(sizes).sort((a, b) => b[1] - a[1])[0]?.[0] || 11
  const heads = lines.filter(x => (x.s > body * 1.15 || (x.l.bold && x.s >= body)) && x.l.text.trim().length > 2 && x.l.text.length < 110 && /\p{L}/u.test(x.l.text)), tiers = [...new Set(heads.map(h => h.s))].sort((a, b) => b - a).slice(0, 3)
  const out = []
  for (const h of heads) {
    const lv = tiers.indexOf(h.s)
    if (lv < 0) continue
    const it = { title: h.l.text.trim(), page: h.page, y: Math.max(0, h.l.bbox[1] - 6), children: [] }
    let list = out
    for (let d = 0; d < lv && list.length; d++) list = list[list.length - 1].children
    list.push(it)
  }
  return out
}
export function attachments({ id }) {
  const doc = view(id), out = []
  try { for (const [key, ref] of Object.entries(doc.getEmbeddedFiles())) { const p = doc.getFilespecParams(ref), b = doc.getEmbeddedFileContents(ref); out.push({ key, name: p.filename || key, type: p.mimetype, size: b ? b.length : 0 }) } } catch { /* none */ }
  return out
}
export function getAttachment({ id, key }) {
  const doc = view(id), ref = doc.getEmbeddedFiles()[key], p = doc.getFilespecParams(ref)
  return one(p.filename || key, doc.getEmbeddedFileContents(ref).asUint8Array().slice(), p.mimetype || 'application/octet-stream')
}
export function editAttachments({ id, add = [], remove = [] }) {
  const doc = fresh(id)
  for (const k of remove) doc.deleteEmbeddedFile(k)
  for (const f of add) doc.insertEmbeddedFile(f.name, doc.addEmbeddedFile(f.name, f.type || 'application/octet-stream', f.bytes, new Date(), new Date(), true))
  return one(entry(id).name, finish(doc, keepLock(id)))
}

/* ================= OCR text layer ================= */
/** pages: {index: {dpi, words:[{t,x0,y0,x1,y1}]}}; coordinates in rendered pixels */
export async function addTextLayer({ id, pages, name }, ctx) {
  const doc = fresh(id), keys = Object.keys(pages)
  const ff = doc.addStream(glyphless(), { Length1: glyphless().length })
  const desc = doc.addObject({ Type: 'FontDescriptor', FontName: 'GlyphLess', Flags: 4, FontBBox: [0, -250, 500, 1000], ItalicAngle: 0, Ascent: 1000, Descent: -250, CapHeight: 1000, StemV: 80, FontFile2: ff })
  const gid = doc.addStream(new Uint8Array(131072), {})
  const cmap = doc.addStream(toBytes('/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n1 beginbfrange\n<0000> <FFFF> <0000>\nendbfrange\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n'), {})
  const cid = doc.addObject({ Type: 'Font', Subtype: 'CIDFontType2', BaseFont: 'GlyphLess', CIDSystemInfo: { Registry: '(Adobe)', Ordering: '(Identity)', Supplement: 0 }, FontDescriptor: desc, DW: 500, CIDToGIDMap: gid })
  const font = doc.addObject({ Type: 'Font', Subtype: 'Type0', BaseFont: 'GlyphLess', Encoding: 'Identity-H', DescendantFonts: [cid], ToUnicode: cmap })
  let count = 0
  for (let k = 0; k < keys.length; k++) {
    const i = +keys[k], { dpi, words } = pages[keys[k]], o = doc.findPage(i), up = upright(o), s = 72 / dpi
    if (words.length) {
      const res = ownResources(doc, o), f = addResource(doc, o, res, 'Font', font)
      let code = cm(Matrix.invert(up.m)) + 'BT\n3 Tr\n'
      for (const w of words) {
        const u = [...w.t + (w.space ? ' ' : '')].flatMap(c => { const p = c.codePointAt(0); return p > 0xffff ? [0xd800 + ((p - 0x10000) >> 10), 0xdc00 + ((p - 0x10000) & 1023)] : [p] })
        const size = Math.max(2, (w.y1 - w.y0) * s), width = ((w.nx ?? w.x1) - w.x0) * s, tz = width / (u.length * size * 0.5) * 100
        code += `/${f} ${num(size)} Tf ${num(tz)} Tz 1 0 0 1 ${num(w.x0 * s)} ${num(up.h - w.y1 * s + size * 0.2)} Tm <${u.map(v => v.toString(16).padStart(4, '0')).join('')}> Tj\n`
        count++
      }
      addContent(doc, o, code + 'ET\n')
    }
    ctx.progress(k + 1, keys.length); await ctx.tick()
  }
  return one(name || stem(entry(id).name) + '-searchable.pdf', finish(doc, keepLock(id)), PDF, { words: count })
}
export function pageHasText({ id, page }) { return view(id).loadPage(page).toStructuredText('').asText().trim().length > 12 }
