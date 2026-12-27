// Signature dialog: draw, type or photograph. Saved ones stay in this browser only.
import { h, clear, ibtn, btn, dialog, drag, pickFiles, prefs, toast, fail, form } from '../lib.js'
import { bitmap, pixels } from '../files.js'
import { vision } from '../engine.js'

/** Cuts away empty margins. Returns a PNG data URL, or null when nothing is there. */
function trim(c) {
  const x = c.getContext('2d', { willReadFrequently: true }), { data } = x.getImageData(0, 0, c.width, c.height)
  let a = c.width, b = c.height, r = 0, d = 0
  for (let i = 3, p = 0; i < data.length; i += 4, p++) if (data[i] > 12) { const px = p % c.width, py = p / c.width | 0; if (px < a) a = px; if (px > r) r = px; if (py < b) b = py; if (py > d) d = py }
  if (r <= a || d <= b) return null
  const m = 4, o = h('canvas'); o.width = r - a + 1 + m * 2; o.height = d - b + 1 + m * 2
  o.getContext('2d').drawImage(c, a, b, r - a + 1, d - b + 1, m, m, r - a + 1, d - b + 1)
  return o.toDataURL('image/png')
}

export const chooseSignature = () => new Promise(done => {
  let chosen = null, saved = prefs.get('signatures', [])
  const st = { how: saved.length ? 'saved' : 'draw', ink: '#102a6b', text: '', face: 'Great Vibes', keep: false }, body = h('div', { style: { display: 'grid', gap: '12px' } })
  let grab = () => null
  const use = url => { chosen = url; if (st.keep && !saved.includes(url)) { saved = [url, ...saved].slice(0, 8); if (!prefs.set('signatures', saved)) toast('This browser would not keep the signature for next time.') } dlg.close() }
  const ink = { key: 'ink', type: 'custom', render: (s, set) => h('div', { class: 'swatches' }, ['#102a6b', '#111111', '#a01818'].map(c => h('button', { type: 'button', class: c === s.ink ? 'on' : '', style: { background: c }, 'aria-label': 'Ink ' + c, onclick: () => { set('ink', c); paint() } }))) }
  const paint = () => {
    clear(body).append(form([{ key: 'how', type: 'seg', label: 'Signature', options: [...(saved.length ? [['saved', 'Saved']] : []), ['draw', 'Draw'], ['type', 'Type'], ['photo', 'Photo']] }], st, paint))
    if (st.how === 'saved') { body.append(h('div', { class: 'sigs' }, saved.map(u => h('div', {}, h('button', { type: 'button', class: 'sg', onclick: () => use(u) }, h('img', { src: u, alt: 'Saved signature' })), ibtn('x', 'Forget this signature', () => { saved = saved.filter(q => q !== u); prefs.set('signatures', saved); if (!saved.length) st.how = 'draw'; paint() }, { size: 14, class: 'drop-x' }))))); grab = null }
    if (st.how === 'draw') {
      const c = h('canvas', { class: 'pad', 'aria-label': 'Sign here' }), strokes = []
      c.width = 1200; c.height = 500
      const redraw = () => { const x = c.getContext('2d'); x.clearRect(0, 0, 1200, 500); x.fillStyle = x.strokeStyle = st.ink; x.lineCap = x.lineJoin = 'round'; for (const s of strokes) { if (s.length < 3) { x.beginPath(); x.arc(s[0][0], s[0][1], 5, 0, 7); x.fill(); continue } for (let i = 1; i < s.length - 1; i++) { x.lineWidth = s[i][2]; x.beginPath(); x.moveTo((s[i - 1][0] + s[i][0]) / 2, (s[i - 1][1] + s[i][1]) / 2); x.quadraticCurveTo(s[i][0], s[i][1], (s[i][0] + s[i + 1][0]) / 2, (s[i][1] + s[i + 1][1]) / 2); x.stroke() } } }
      const at = e => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * 1200, (e.clientY - r.top) / r.height * 500] }
      drag(c, { start: e => { e.preventDefault(); const s = [[...at(e), 8]]; s.t = e.timeStamp; strokes.push(s); redraw(); return s }, move: (e, s) => { for (const v of e.getCoalescedEvents?.() || [e]) { const p = at(v), q = s[s.length - 1], d = Math.hypot(p[0] - q[0], p[1] - q[1]); if (d < 3) continue; const speed = d / Math.max(1, v.timeStamp - s.t), w = Math.max(3.5, Math.min(11, 11 - speed * 2.2)); s.push([...p, q[2] * 0.7 + w * 0.3]); s.t = v.timeStamp } redraw() } })
      body.append(form([ink], st), c, h('div', { class: 'row' }, btn('Clear', () => { strokes.length = 0; redraw() }, { icon: 'eraser' }), h('small', { class: 'note' }, 'Use a finger, pen or mouse.')))
      grab = () => trim(c)
    }
    if (st.how === 'type') {
      const c = h('canvas', { class: 'pad', style: { cursor: 'default' } }); c.width = 1200; c.height = 500
      const draw = async () => { await document.fonts.load(`600 160px "${st.face}"`).catch(() => {}); const x = c.getContext('2d'); x.clearRect(0, 0, 1200, 500); let s = 230; do { x.font = `${st.face === 'Caveat' ? 600 : 400} ${s}px "${st.face}", cursive`; s -= 8 } while (s > 40 && x.measureText(st.text).width > 1080); x.fillStyle = st.ink; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(st.text, 600, 260) }
      body.append(form([ink, { key: 'text', type: 'text', label: 'Your name' }, { key: 'face', type: 'seg', label: 'Style', options: [['Great Vibes', 'Flowing'], ['Caveat', 'Handwritten']] }], st, draw), c); draw(); grab = () => trim(c)
    }
    if (st.how === 'photo') {
      const c = h('canvas', { class: 'pad', style: { cursor: 'default', objectFit: 'contain' } }); c.width = 1200; c.height = 500; let ok = false
      body.append(form([ink], st), h('p', { class: 'note' }, 'Sign on white paper and take a photo. The paper is removed, leaving only the ink.'), btn('Choose or take a photo', async () => { try { const [f] = await pickFiles('image/*', false); if (!f) return; const p = pixels(await bitmap(f), 1400), r = await vision.call('process', { ...p, mode: 'gray', strength: 60, sharpen: 0 }); const [R, G, B] = [1, 3, 5].map(i => parseInt(st.ink.slice(i, i + 2), 16)); for (let i = 0; i < r.data.length; i += 4) { const a = Math.max(0, Math.min(255, (225 - r.data[i]) * 1.5)); r.data[i] = R; r.data[i + 1] = G; r.data[i + 2] = B; r.data[i + 3] = a } c.width = r.w; c.height = r.h; c.getContext('2d').putImageData(new ImageData(r.data, r.w, r.h), 0, 0); ok = true } catch (e) { fail(e) } }, { icon: 'camera' }), c)
      grab = () => ok ? trim(c) : null
    }
    if (st.how !== 'saved') body.append(form([{ key: 'keep', type: 'check', label: 'Keep it in this browser for next time', hint: 'Stored on this device only. Leave off on a shared computer.' }], st))
    ok.hidden = st.how === 'saved'
  }
  const ok = btn('Use signature', () => { const u = grab?.(); u ? use(u) : toast(st.how === 'type' ? 'Type your name first.' : st.how === 'photo' ? 'Choose a photo first.' : 'Draw your signature first.') }, { kind: 'primary' })
  const dlg = dialog({ title: 'Add your signature', body, onclose: () => done(chosen), actions: c => [btn('Cancel', () => c()), ok] })
  paint()
})
