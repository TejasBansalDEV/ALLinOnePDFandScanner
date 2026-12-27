// Reads a page's structure (paragraphs, ruled tables, pictures) for Word, Excel and Markdown export.
import { Device, Matrix, RGB } from './pdfkit.js'

function rules(page) {
  const H = [], V = []
  const seg = (a, b) => {
    const dx = Math.abs(a[0] - b[0]), dy = Math.abs(a[1] - b[1])
    if (dy < 0.8 && dx > 4) H.push([(a[1] + b[1]) / 2, Math.min(a[0], b[0]), Math.max(a[0], b[0])])
    else if (dx < 0.8 && dy > 4) V.push([(a[0] + b[0]) / 2, Math.min(a[1], b[1]), Math.max(a[1], b[1])])
  }
  const points = (path, m, line, done) => {
    const T = (x, y) => [x * m[0] + y * m[2] + m[4], x * m[1] + y * m[3] + m[5]]
    let start = null, cur = null, pts = []
    const end = () => { if (pts.length) done?.(pts); pts = [] }
    path.walk({
      moveTo(x, y) { end(); start = cur = T(x, y); pts = [cur] },
      lineTo(x, y) { const p = T(x, y); line?.(cur, p); cur = p; pts.push(p) },
      curveTo(a, b, c, d, x, y) { cur = T(x, y); pts.push(null) },
      closePath() { if (cur && start) line?.(cur, start); cur = start },
    })
    end()
  }
  const dev = new Device({
    strokePath: (path, s, m) => points(path, m, seg),
    fillPath: (path, eo, m) => points(path, m, null, p => {
      if (p.length < 4 || p.length > 6 || p.includes(null)) return
      const xs = p.map(q => q[0]), ys = p.map(q => q[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys)
      if (y1 - y0 < 2.5 && x1 - x0 > 6) H.push([(y0 + y1) / 2, x0, x1]); else if (x1 - x0 < 2.5 && y1 - y0 > 6) V.push([(x0 + x1) / 2, y0, y1])
    }),
  })
  try { page.run(dev, Matrix.identity) } catch { /* text still works without rules */ }
  dev.close()
  return { H: merge(H), V: merge(V) }
}
function merge(list) {
  list.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const out = []
  for (const s of list) {
    const m = out.find(o => Math.abs(o[0] - s[0]) < 1.6 && s[1] <= o[2] + 2.5 && s[2] >= o[1] - 2.5)
    if (m) { m[1] = Math.min(m[1], s[1]); m[2] = Math.max(m[2], s[2]) } else out.push([...s])
  }
  return out
}
const uniq = (v, tol = 2.2) => { const o = []; for (const x of [...v].sort((a, b) => a - b)) if (!o.length || x - o[o.length - 1] > tol) o.push(x); return o }

function grids({ H, V }) {
  const nodes = [...H.map(h => ({ h })), ...V.map(v => ({ v }))], id = nodes.map((_, i) => i)
  const root = i => id[i] === i ? i : (id[i] = root(id[i]))
  for (let i = 0; i < H.length; i++) for (let j = 0; j < V.length; j++) {
    const h = H[i], v = V[j]
    if (v[0] >= h[1] - 3 && v[0] <= h[2] + 3 && h[0] >= v[1] - 3 && h[0] <= v[2] + 3) id[root(i)] = root(H.length + j)
  }
  const sets = new Map()
  nodes.forEach((n, i) => { const r = root(i); if (!sets.has(r)) sets.set(r, { H: [], V: [] }); n.h ? sets.get(r).H.push(n.h) : sets.get(r).V.push(n.v) })
  const out = []
  for (const s of sets.values()) {
    const xs = uniq(s.V.map(v => v[0])), ys = uniq(s.H.map(h => h[0]))
    if (xs.length < 2 || ys.length < 2 || (xs.length - 1) * (ys.length - 1) < 2) continue
    const vAt = (x, y) => s.V.some(v => Math.abs(v[0] - x) < 2.5 && y > v[1] - 1 && y < v[2] + 1), hAt = (y, x) => s.H.some(h => Math.abs(h[0] - y) < 2.5 && x > h[1] - 1 && x < h[2] + 1)
    const R = ys.length - 1, C = xs.length - 1, used = Array.from({ length: R }, () => Array(C).fill(false)), cells = []
    for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
      if (used[r][c]) continue
      const my = (ys[r] + ys[r + 1]) / 2, mx = (xs[c] + xs[c + 1]) / 2
      let cs = 1, rs = 1
      while (c + cs < C && !used[r][c + cs] && !vAt(xs[c + cs], my)) cs++
      while (r + rs < R && !hAt(ys[r + rs], mx)) rs++
      for (let a = r; a < r + rs; a++) for (let b = c; b < c + cs; b++) used[a][b] = true
      cells.push({ r, c, rs, cs, box: [xs[c], ys[r], xs[c + cs], ys[r + rs]], chars: [] })
    }
    if (cells.length < 2) continue
    out.push({ xs, ys, cells, box: [xs[0], ys[0], xs[C], ys[R]] })
  }
  return out
}

const styleOf = ch => ({ font: ch.font, size: ch.size, bold: ch.bold, italic: ch.italic, color: ch.color })
const same = (a, b) => a.font === b.font && Math.abs(a.size - b.size) < 0.6 && a.bold === b.bold && a.italic === b.italic && a.color === b.color
function runsOf(chars) {
  const runs = []
  for (const ch of chars) { const last = runs[runs.length - 1]; if (last && (same(last, ch) || !ch.c.trim())) last.text += ch.c; else runs.push({ ...styleOf(ch), text: ch.c }) }
  return runs
}
function linesOf(chars) { // regroup loose characters (from a table cell) into lines
  const rows = []
  for (const ch of chars) { const r = rows.find(q => Math.abs(q.y - ch.y) < ch.size * 0.45); r ? r.chars.push(ch) : rows.push({ y: ch.y, chars: [ch] }) }
  rows.sort((a, b) => a.y - b.y)
  return rows.map(r => r.chars)
}
const textOf = runs => runs.map(r => r.text).join('')
const BULLET = /^\s*([•●▪◦‣■□○\u2013\u2014-]|\(?\d{1,3}[.)]|\(?[a-zA-Z][.)])\s+/

export function analysePage(doc, page, { images = true, loose = false } = {}) {
  const b = page.getBounds(), W = b[2] - b[0], Hh = b[3] - b[1], blocks = [], pics = []
  let block = null, line = null
  page.toStructuredText('preserve-whitespace' + (images ? ',preserve-images' : '')).walk({
    onImageBlock(bbox, m, img) { if (images) pics.push({ bbox, img }) },
    beginTextBlock(bbox) { block = { bbox, lines: [] } },
    beginLine(bbox, wmode, dir) { line = { bbox, dir, chars: [] } },
    onChar(c, origin, font, size, q, color) {
      line.chars.push({ c, x0: Math.min(q[0], q[4]), x1: Math.max(q[2], q[6]), y: origin[1], size, font: font.getName(), bold: font.isBold(), italic: font.isItalic(), color: color.length === 3 ? '#' + color.map(v => Math.round(v * 255).toString(16).padStart(2, '0')).join('') : '#000000' })
    },
    endLine() { if (line.chars.some(c => c.c.trim())) block.lines.push(line) },
    endTextBlock() { if (block.lines.length) blocks.push(block) },
  })
  const items = [], tables = grids(rules(page))
  for (const t of tables) t.n = 0
  for (const bl of blocks) bl.lines = bl.lines.filter(l => {
    const y = (l.bbox[1] + l.bbox[3]) / 2, x = (l.bbox[0] + l.bbox[2]) / 2, t = tables.find(t => x > t.box[0] && x < t.box[2] && y > t.box[1] && y < t.box[3])
    if (!t) return true
    for (const ch of l.chars) { const cx = (ch.x0 + ch.x1) / 2, cell = t.cells.find(c => cx >= c.box[0] - 1 && cx < c.box[2] + 1 && y >= c.box[1] && y < c.box[3]); if (cell) { cell.chars.push(ch); t.n++ } }
    return false
  })
  const real = tables.filter(t => t.n && t.cells.filter(c => c.chars.length).length > 1)
  // a box around text is a frame, not a table: give its text back
  for (const t of tables) if (!real.includes(t) && t.n) blocks.push({ bbox: t.box, lines: t.cells.flatMap(c => linesOf(c.chars)).map(chars => ({ chars, dir: [1, 0], bbox: [chars[0].x0, chars[0].y - chars[0].size, chars[chars.length - 1].x1, chars[0].y + chars[0].size * 0.2] })) })
  for (const t of real) {
    const R = t.ys.length - 1, C = t.xs.length - 1
    items.push({ type: 'table', y: t.box[1], x: t.box[0], cols: t.xs.slice(1).map((x, i) => x - t.xs[i]), nrows: R, ncols: C, cells: t.cells.map(c => ({ r: c.r, c: c.c, rs: c.rs, cs: c.cs, lines: linesOf(c.chars).map(runsOf) })) })
  }
  const live = blocks.filter(bl => bl.lines.length)
  let L = Infinity, Rr = 0
  for (const bl of live) for (const l of bl.lines) { L = Math.min(L, l.bbox[0]); Rr = Math.max(Rr, l.bbox[2]) }
  if (!Number.isFinite(L)) { L = W * 0.1; Rr = W * 0.9 }
  if (loose && !real.length) { const g = looseTable(live); if (g) items.push(g) } else for (const bl of live) {
    let para = null
    const right = Math.max(...bl.lines.map(l => l.bbox[2])), bw = right - Math.min(...bl.lines.map(l => l.bbox[0]))
    bl.lines.forEach((l, i) => {
      const runs = runsOf(l.chars), txt = textOf(runs), prev = bl.lines[i - 1], size = l.chars[0].size
      const brk = !prev || BULLET.test(txt) || Math.abs(prev.chars[0].size - size) > size * 0.12 || l.bbox[1] - prev.bbox[3] > size * 0.9 || (prev.bbox[2] < right - bw * 0.22 && /[.:;!?]\s*$/.test(textOf(runsOf(prev.chars)))) || Math.abs(l.bbox[1] - prev.bbox[1]) < size * 0.4
      if (brk || !para) { para = { type: 'para', y: l.bbox[1], x: l.bbox[0], lines: [], size }; items.push(para) }
      para.lines.push({ runs, x0: l.bbox[0], x1: l.bbox[2], y0: l.bbox[1], y1: l.bbox[3] })
    })
  }
  for (const it of items) if (it.type === 'para') {
    const ls = it.lines, x0 = Math.min(...ls.map(l => l.x0)), x1 = Math.max(...ls.map(l => l.x1)), tw = Rr - L
    const centred = ls.every(l => Math.abs((l.x0 - L) - (Rr - l.x1)) < tw * 0.03) && x0 - L > tw * 0.05
    it.align = centred ? 'center' : x0 - L > tw * 0.35 && Rr - x1 < 3 ? 'right' : ls.length > 2 && ls.slice(0, -1).every(l => x1 - l.x1 < 2) ? 'both' : 'left'
    it.indent = centred || it.align === 'right' ? 0 : Math.max(0, x0 - L); it.first = ls[0].x0 - x0
    it.y1 = ls[ls.length - 1].y1
    // join lines, mending words split with a hyphen
    it.runs = []
    ls.forEach((l, i) => {
      const rs = l.runs.map(r => ({ ...r })), last = it.runs[it.runs.length - 1]
      if (i && last) { if (/\p{L}-$/u.test(last.text) && /^\p{Ll}/u.test(rs[0].text)) last.text = last.text.slice(0, -1); else if (!/\s$/.test(last.text)) last.text += ' ' }
      for (const r of rs) { const e = it.runs[it.runs.length - 1]; if (e && same(e, r)) e.text += r.text; else it.runs.push(r) }
    })
    it.text = textOf(it.runs).trim()
    delete it.lines
  }
  if (images) for (const p of pics) {
    try {
      const w = p.bbox[2] - p.bbox[0], h = p.bbox[3] - p.bbox[1]
      if (w < 8 || h < 8) continue
      let pix = p.img.toPixmap()
      const cs = pix.getColorSpace()
      if (cs && !cs.isGray() && !pix.getAlpha()) pix = pix.convertToColorSpace(RGB, false)
      const png = pix.getAlpha() || pix.getWidth() * pix.getHeight() < 120000
      items.push({ type: 'image', y: p.bbox[1], x: p.bbox[0], w, h, ext: png ? 'png' : 'jpg', bytes: (png ? pix.asPNG() : pix.asJPEG(90)).slice() })
      pix.destroy()
    } catch { /* skip */ }
  }
  // stext gives reading order for text; slot tables and pictures in by position
  const order = items.filter(i => i.type === 'para')
  for (const it of items) if (it.type !== 'para') { let k = order.findIndex(o => o.y > it.y - 1); if (k < 0) k = order.length; order.splice(k, 0, it) }
  return { w: W, h: Hh, left: L, right: W - Rr, items: order }
}

/** Text laid out in columns without ruling lines. */
function looseTable(blocks) {
  const cells = []
  for (const bl of blocks) for (const l of bl.lines) {
    if (Math.abs(l.dir[0]) < 0.9) continue
    let cur = null
    for (const ch of l.chars) {
      if (cur && ch.x0 - cur.x1 > ch.size * 1.1) cur = null
      if (!ch.c.trim() && !cur) continue
      if (!cur) cells.push(cur = { x0: ch.x0, x1: ch.x1, y: ch.y, size: ch.size, chars: [] })
      cur.chars.push(ch); if (ch.c.trim()) cur.x1 = ch.x1
    }
  }
  if (!cells.length) return null
  cells.sort((a, b) => a.y - b.y)
  const rows = []
  for (const c of cells) { const r = rows[rows.length - 1]; if (r && Math.abs(r.y - c.y) < c.size * 0.5) r.cells.push(c); else rows.push({ y: c.y, cells: [c] }) }
  const spans = []
  for (const r of rows) if (r.cells.length > 1) for (const c of r.cells) spans.push([c.x0, c.x1])
  spans.sort((a, b) => a[0] - b[0])
  const cols = []
  for (const s of spans) { const l = cols[cols.length - 1]; if (l && s[0] < l[1] + 1) l[1] = Math.max(l[1], s[1]); else cols.push([...s]) }
  if (!cols.length) cols.push([0, 1e4])
  const out = []
  rows.forEach((r, ri) => {
    const at = {}
    for (const c of r.cells.sort((a, b) => a.x0 - b.x0)) {
      let k = r.cells.length === 1 ? 0 : cols.findIndex(q => c.x0 < q[1] + 1 && c.x1 > q[0] - 1)
      if (r.cells.length === 1 && c.x0 > cols[0][1]) k = cols.findIndex(q => c.x0 < q[1] + 1)
      if (k < 0) k = 0
      if (at[k]) at[k].lines[0].push(...runsOf(c.chars)); else out.push(at[k] = { r: ri, c: k, rs: 1, cs: 1, lines: [runsOf(c.chars)] })
    }
  })
  return { type: 'table', loose: true, y: rows[0].y, x: cols[0][0], cols: cols.map((c, i) => (cols[i + 1]?.[0] ?? c[1] + 6) - c[0]), nrows: rows.length, ncols: cols.length, cells: out }
}
