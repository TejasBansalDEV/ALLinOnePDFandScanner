import { h, clear, ibtn, btn, fail, pickFiles, stem, icon, toast } from '../lib.js'
import { desk, addFiles, asPdf, ACCEPT, drawPage } from '../files.js'
import { engine } from '../engine.js'

/** Word-level difference using Myers' algorithm. Returns [type, text] pairs: 0 same, -1 only in a, 1 only in b. */
export function wordDiff(a, b) {
  const A = a.match(/\s+|[^\s]+/g) || [], B = b.match(/\s+|[^\s]+/g) || []
  let s = 0, ea = A.length, eb = B.length
  while (s < ea && s < eb && A[s] === B[s]) s++
  while (ea > s && eb > s && A[ea - 1] === B[eb - 1]) { ea--; eb-- }
  const x = A.slice(s, ea), y = B.slice(s, eb), N = x.length, M = y.length, out = [], push = (t, w) => { const l = out[out.length - 1]; if (l && l[0] === t) l[1] += w; else out.push([t, w]) }
  for (let i = 0; i < s; i++) push(0, A[i])
  if (N + M > 24000) { if (N) push(-1, x.join('')); if (M) push(1, y.join('')) } else if (N + M) {
    const max = N + M, off = max + 1, v = new Int32Array(2 * max + 3), trace = []
    let done = false
    for (let d = 0; d <= max && !done; d++) {
      trace.push(v.slice(off - d - 1, off + d + 2))
      for (let k = -d; k <= d; k += 2) {
        let i = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1, j = i - k
        while (i < N && j < M && x[i] === y[j]) { i++; j++ }
        v[off + k] = i
        if (i >= N && j >= M) { done = true; break }
      }
    }
    const steps = []
    let i = N, j = M
    for (let d = trace.length - 1; d >= 0; d--) {
      const t = trace[d], at = q => t[q + d + 1], k = i - j, pk = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1, pi = d ? at(pk) : 0, pj = d ? pi - pk : 0
      while (i > pi && j > pj) { steps.push([0, x[i - 1]]); i--; j-- }
      if (d) { if (i > pi) { steps.push([-1, x[i - 1]]); i-- } else if (j > pj) { steps.push([1, y[j - 1]]); j-- } }
    }
    for (const q of steps.reverse()) push(...q)
  }
  for (let i = ea; i < A.length; i++) push(0, A[i])
  return out
}

export function compare(root, tool) {
  root.className = 'full'
  let a = null, b = null, at = 0, mode = 'marks', job = 0
  const pane = h('section', { class: 'mat scroll' }), strip = h('div', { class: 'strip' })
  root.append(h('div', { class: 'head' }, h('a', { href: '#', class: 'ibtn', title: 'All tools', 'aria-label': 'All tools' }, icon('back')), h('h1', {}, tool.name), strip), pane)
  const choose = async () => addFiles(await pickFiles(ACCEPT))
  const files = () => desk.files.filter(f => !f.broken)
  const px = (cv) => cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, cv.width, cv.height)
  const paint = async () => {
    const l = files(), me = ++job
    a = l.includes(a) ? a : l.find(f => f !== b); b = l.includes(b) && b !== a ? b : l.find(f => f !== a)
    clear(strip)
    if (!a || !b) { pane.replaceChildren(h('div', { class: 'drop' }, h('h2', {}, a ? 'Add the second version' : 'Add two versions of a file'), h('p', {}, 'Changed words are marked, and so is anything that looks different on the page.'), btn('Choose files', choose, { kind: 'mark', icon: 'upload' }))); return }
    const sel = (cur, set, label) => h('select', { class: 'in', style: { width: 'auto', maxWidth: '200px' }, 'aria-label': label, onchange: e => { set(l[e.target.selectedIndex]); at = 0; paint() } }, l.map(f => h('option', { selected: f === cur }, f.name)))
    try {
      const A = await asPdf(a), B = await asPdf(b)
      if (me !== job) return
      const n = Math.max(A.info.pages, B.info.pages)
      strip.append(sel(a, f => { if (f === b) b = a; a = f }, 'Older file'), h('span', {}, 'and'), sel(b, f => { if (f === a) a = b; b = f }, 'Newer file'), h('i', { class: 'gap' }), h('div', { class: 'pager' }, ibtn('left', 'Previous page', () => { at--; paint() }, { disabled: !at }), h('span', {}, `Page ${at + 1} of ${n}`), ibtn('right', 'Next page', () => { at++; paint() }, { disabled: at >= n - 1 })), h('i', { class: 'gap' }),
        ...[['marks', 'Side by side'], ['over', 'On top of each other'], ['text', 'Words']].map(([m, t]) => btn(t, () => { mode = m; paint() }, { kind: mode === m ? 'on' : '' })), btn('Next change', () => hunt(A, B, n).catch(fail), { icon: 'search' }))
      if (mode === 'text') {
        const [x, y] = await Promise.all([A, B].map(f => text(f, at)))
        if (me !== job) return
        const d = wordDiff(x, y), k = d.filter(q => q[0]).length
        pane.replaceChildren(h('div', { class: 'vs one' }, h('p', {}, k ? 'Red words were taken out, green words were added.' : 'The words on this page are the same.'), h('div', { class: 'dtext' }, d.map(([t, w]) => t ? h(t < 0 ? 'del' : 'ins', {}, w) : w))))
        return
      }
      const [ca, cb] = [A, B].map(() => h('canvas', { class: 'pg' })), W = 900
      await Promise.all([[A, ca], [B, cb]].map(([f, c]) => at < f.info.pages ? drawPage(f, at, c, W) : (c.width = W, c.height = W * 1.3)))
      if (me !== job) return
      const w = Math.max(ca.width, cb.width), hh = Math.max(ca.height, cb.height), fit = c => { const o = h('canvas', { class: 'pg' }); o.width = w; o.height = hh; const q = o.getContext('2d', { willReadFrequently: true }); q.fillStyle = '#fff'; q.fillRect(0, 0, w, hh); q.drawImage(c, 0, 0); return o }, fa = fit(ca), fb = fit(cb), da = px(fa), db = px(fb)
      let changed = 0
      if (mode === 'over') {
        const o = h('canvas', { class: 'pg' }); o.width = w; o.height = hh
        const im = new ImageData(w, hh)
        for (let i = 0; i < im.data.length; i += 4) { const la = (da.data[i] * 77 + da.data[i + 1] * 150 + da.data[i + 2] * 29) >> 8, lb = (db.data[i] * 77 + db.data[i + 1] * 150 + db.data[i + 2] * 29) >> 8, same = Math.abs(la - lb) < 24; im.data[i] = same ? 200 + la / 4.6 : lb; im.data[i + 1] = same ? 200 + la / 4.6 : la; im.data[i + 2] = same ? 200 + la / 4.6 : Math.min(la, lb); im.data[i + 3] = 255; if (!same) changed++ }
        o.getContext('2d').putImageData(im, 0, 0)
        pane.replaceChildren(h('div', { class: 'vs one' }, h('figure', {}, h('figcaption', {}, changed ? 'Red is only in the older file, green only in the newer one.' : 'These pages look the same.'), o)))
        return
      }
      const cell = 12, gw = Math.ceil(w / cell), gh = Math.ceil(hh / cell), g = new Uint8Array(gw * gh)
      for (let i = 0, p = 0; i < da.data.length; i += 4, p++) if (Math.abs(da.data[i] - db.data[i]) + Math.abs(da.data[i + 1] - db.data[i + 1]) + Math.abs(da.data[i + 2] - db.data[i + 2]) > 60) { g[((p / w | 0) / cell | 0) * gw + ((p % w) / cell | 0)] = 1; changed++ }
      for (const c of [fa, fb]) { const q = c.getContext('2d'); q.globalCompositeOperation = 'multiply'; q.fillStyle = c === fa ? '#ffb3ab' : '#a8e6b8'; for (let i = 0; i < g.length; i++) if (g[i]) q.fillRect((i % gw) * cell, (i / gw | 0) * cell, cell, cell) }
      pane.replaceChildren(h('div', { class: 'vs' }, h('figure', {}, h('figcaption', {}, stem(a.name) + (at >= A.info.pages ? ' has no such page' : '')), fa), h('figure', {}, h('figcaption', {}, stem(b.name) + (at >= B.info.pages ? ' has no such page' : changed ? '' : ' looks the same')), fb)))
    } catch (e) { fail(e) }
  }
  const text = async (f, i) => i < f.info.pages ? (await engine.call('toText', { id: f.id, pages: [i], format: 'txt' })).text.trim() : ''
  const hunt = async (A, B, n) => {
    for (let i = 1; i <= n; i++) {
      const p = (at + i) % n
      if (p >= A.info.pages || p >= B.info.pages) { at = p; return paint() }
      const [x, y] = await Promise.all([A, B].map(f => engine.call('render', { id: f.id, page: p, width: 320, gray: true })))
      if (x.w !== y.w || x.h !== y.h) { at = p; return paint() }
      let d = 0; for (let k = 0; k < x.data.length; k++) if (Math.abs(x.data[k] - y.data[k]) > 40) d++
      if (d > 3) { at = p; return paint() }
    }
    toast('No differences found.')
  }
  desk.subs.add(paint); paint()
  return () => { desk.subs.delete(paint); job = -1 }
}
