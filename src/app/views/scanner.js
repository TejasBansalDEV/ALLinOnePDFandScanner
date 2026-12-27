// Document scanner: camera or photos in, straightened and cleaned pages out.
import { h, clear, ibtn, btn, form, drag, pickFiles, fail, toast, clamp, uid, plural, icon, stem, prefs } from '../lib.js'
import { desk, bitmap, pixels, encode, recFromResult } from '../files.js'
import { engine, vision } from '../engine.js'
import { cameraPane } from '../camera.js'
import { frame } from './codes.js'
import { langField, readPages, SIZES } from '../tools.js'
import { resultDialog, working } from './tool.js'

const FULL = [0, 0, 1, 0, 1, 1, 0, 1], LOOKS = [['color', 'Clean colour'], ['gray', 'Grey'], ['bw', 'Black & white'], ['original', 'As taken']]
const PAPER = [1.4142, 1.2941, 1.5858, 1.6471]

/** True height/width of a flat page seen in perspective (Zhang and He), snapped to common paper shapes. */
export function shape(q, w, hh, paper) {
  const P = [0, 1, 2, 3].map(i => [q[i * 2] * w, q[i * 2 + 1] * hh]), d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]), W = Math.max(d(P[0], P[1]), d(P[3], P[2])), H = Math.max(d(P[0], P[3]), d(P[1], P[2]))
  let r = H / W
  const cx = w / 2, cy = hh / 2, [m1, m2, m4, m3] = P.map(p => [p[0] - cx, p[1] - cy, 1]), X = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  const k2 = dot(X(m1, m4), m3) / dot(X(m2, m4), m3), k3 = dot(X(m1, m4), m2) / dot(X(m3, m4), m2), n2 = m2.map((v, i) => k2 * v - m1[i]), n3 = m3.map((v, i) => k3 * v - m1[i])
  // The lens can be solved for only when the page leans both ways; otherwise assume a usual phone camera.
  const diag = w * w + hh * hh, f2 = -(n2[0] * n3[0] + n2[1] * n3[1]) / (n2[2] * n3[2]), solid = Math.min(Math.abs(n2[2]), Math.abs(n3[2])) > 0.07 && f2 > diag * 0.2 && f2 < diag * 1.6, F = solid ? f2 : diag * 0.5
  const e = Math.sqrt(((n3[0] ** 2 + n3[1] ** 2) / F + n3[2] ** 2) / ((n2[0] ** 2 + n2[1] ** 2) / F + n2[2] ** 2))
  if (Number.isFinite(e) && e / r > 0.5 && e / r < 2) r = e
  if (paper) return { ratio: paper === 'photo' ? H / W : r > 1 ? paper : 1 / paper, area: W * H }
  const tall = Math.max(r, 1 / r), near = PAPER.map(p => [Math.abs(p / tall - 1), p]).sort((x, y) => x[0] - y[0]).find(x => x[0] < 0.05)?.[1], fit = near ? (r > 1 ? near : 1 / near) : r
  return { ratio: fit, area: W * H }
}

export function scanner(root, tool) {
  root.className = 'full'
  const shots = [], out = { name: '', format: 'pdf', size: 'auto', two: false, ocr: false, langs: prefs.get('langs', ['eng']) }
  let cur = null, cam = null, tab = 'look', auto = prefs.get('autoshot', true)
  const work = h('div', { class: 'sc' }), side = h('section', { class: 'side' }), stage = h('div', { class: 'mat stage' }), row = h('div', { class: 'scanrow' }), saveBtn = btn('Save', () => saving(), { kind: 'primary', icon: 'download' })
  root.append(h('div', { class: 'head' }, h('a', { href: '#', class: 'ibtn', title: 'All tools', 'aria-label': 'All tools' }, icon('back')), h('h1', {}, tool.name), h('div', { class: 'strip' }, btn('Camera', () => camera(), { icon: 'camera' }), btn('Add photos', () => photos(), { icon: 'images' })), h('div', { class: 'row head-x' }, saveBtn)), work)
  const last = () => shots[shots.length - 1]

  async function addShot(blob, { quiet } = {}) {
    const bmp = await bitmap(blob), s = { id: uid(), bmp, w: bmp.width, h: bmp.height, quad: FULL, rot: 0, mode: last()?.mode || prefs.get('look', 'color'), strength: 50, bright: 0, contrast: 0, thumb: h('canvas') }
    const r = await vision.call('detect', pixels(bmp, 400))
    if (r) { s.quad = r.quad; s.auto = true }
    s.found = !!r
    shots.push(s); root.toggleAttribute('data-dirty', true)
    await develop(s, s.thumb, 420)
    if (!quiet) { cur = s; tab = s.found ? 'look' : 'crop'; paint() }
    return s
  }
  /** Renders a shot through crop, filter and rotation into a canvas (or returns the raw result). */
  async function develop(s, canvas, max, pack) {
    const whole = s.quad.every((v, i) => Math.abs(v - FULL[i]) < 0.004), sh = shape(s.quad, s.w, s.h, whole ? 'photo' : s.paper), long = Math.min(max, Math.sqrt(sh.area * Math.max(sh.ratio, 1 / sh.ratio)) * 1.05)
    const oh = Math.max(8, Math.round(sh.ratio >= 1 ? long : long * sh.ratio)), ow = Math.max(8, Math.round(sh.ratio >= 1 ? long / sh.ratio : long)), side = Math.max(...[0, 1].map(k => Math.max(...s.quad.filter((_, i) => i % 2 === k)) - Math.min(...s.quad.filter((_, i) => i % 2 === k))))
    const src = pixels(s.bmp, Math.min(4400, long * 1.35 / Math.max(0.2, side)))
    const r = await vision.call('process', { ...src, quad: whole ? null : s.quad, inset: s.auto ? 0.012 : 0, outW: ow, outH: oh, mode: s.mode, strength: s.strength, bright: s.bright, contrast: s.contrast, sharpen: s.mode === 'original' ? 0 : 25, pack }, { transfer: [src.data.buffer] })
    if (r.bits || !canvas) return r
    const turn = s.rot % 180 !== 0, tmp = new OffscreenCanvas(r.w, r.h); tmp.getContext('2d').putImageData(new ImageData(r.data, r.w, r.h), 0, 0)
    canvas.width = turn ? r.h : r.w; canvas.height = turn ? r.w : r.h
    const x = canvas.getContext('2d'); x.translate(canvas.width / 2, canvas.height / 2); x.rotate(s.rot * Math.PI / 180); x.drawImage(tmp, -r.w / 2, -r.h / 2)
    return r
  }

  /* ---------- camera ---------- */
  function camera() {
    cam?.stop()
    const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), poly = document.createElementNS(NS, 'polygon'), shot = h('button', { type: 'button', class: 'shutter', 'aria-label': 'Take the picture', onclick: () => snap() }), autoBtn = btn('Auto', () => { auto = !auto; prefs.set('autoshot', auto); autoBtn.classList.toggle('on', auto); steady = 0 }, { kind: 'onmat' + (auto ? ' on' : ''), title: 'Take the picture when the page holds still' })
    svg.setAttribute('class', 'quad'); svg.setAttribute('viewBox', '0 0 1 1'); svg.setAttribute('preserveAspectRatio', 'none'); svg.append(poly)
    let prev = null, steady = 0, armed = true, taken = null, lost = 0, busy = false
    const dist = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])))
    cam = cameraPane({
      controls: [autoBtn, shot], onclose: () => { cam = null; paint() },
      async onframe(v) {
        if (busy) return
        const r = await vision.call('detect', frame(v, 400))
        if (!cam) return
        const box = v.getBoundingClientRect(), k = Math.min(box.width / v.videoWidth, box.height / v.videoHeight), w = v.videoWidth * k, hh = v.videoHeight * k, pb = cam.pane.getBoundingClientRect()
        Object.assign(svg.style, { width: w + 'px', height: hh + 'px', left: box.left - pb.left + (box.width - w) / 2 + 'px', top: box.top - pb.top + (box.height - hh) / 2 + 'px' })
        if (!r) { if (++lost > 3) { poly.setAttribute('points', ''); prev = null; steady = 0; armed = true; cam.say('Point at a page') } return }
        lost = 0; poly.setAttribute('points', [0, 2, 4, 6].map(i => r.quad[i] + ',' + r.quad[i + 1]).join(' '))
        if (taken && dist(taken, r.quad) > 0.09) armed = true
        steady = prev && dist(prev, r.quad) < 0.014 && r.conf > 0.4 ? steady + 1 : 0; prev = r.quad
        cam.say(!auto ? '' : !armed ? 'Got it. Turn to the next page' : steady > 2 ? 'Hold still' : 'Line up the page')
        if (auto && armed && steady > 7) { taken = r.quad; armed = false; steady = 0; await snap() }
      },
    })
    async function snap() {
      const v = cam?.video
      if (!v?.videoWidth || busy) return
      busy = true
      const beam = h('div', { class: 'beam' }); cam.pane.append(beam); setTimeout(() => beam.remove(), 500); navigator.vibrate?.(40)
      try {
        let blob = null
        const c = new OffscreenCanvas(v.videoWidth, v.videoHeight); c.getContext('2d').drawImage(v, 0, 0)
        if ('ImageCapture' in window && Math.max(v.videoWidth, v.videoHeight) < 3000) try { blob = await Promise.race([new ImageCapture(cam.track()).takePhoto(), new Promise(r => setTimeout(r, 2500, null))]) } catch { blob = null }
        if (blob) { const b = await createImageBitmap(blob); if (b.width * b.height < c.width * c.height) blob = null }
        const s = await addShot(blob || await c.convertToBlob({ type: 'image/jpeg', quality: 0.95 }), { quiet: true }); cur = s; paintRow()
        if (cam && !auto) cam.say(s.found ? '' : 'No edges found. You can set the corners by hand later.')
      } catch (e) { fail(e) } finally { busy = false }
    }
    clear(work).append(cam.pane, row); cam.pane.insertBefore(svg, cam.pane.children[1]); paintRow()
  }
  const photos = async () => take(await pickFiles('image/*'))
  const take = async files => {
    const imgs = files.filter(f => f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|bmp|gif|avif)$/i.test(f.name))
    if (files.length && !imgs.length) return toast('The scanner takes photos. For PDFs, use Clean up a scan.', 'bad')
    for (const f of imgs) try { await addShot(f, { quiet: true }) } catch (e) { fail(e) }
    if (imgs.length && shots.length) { cam?.stop(); cam = null; cur = shots[shots.length - imgs.length] || shots[0]; tab = cur.found ? 'look' : 'crop'; paint() }
  }

  /* ---------- page strip ---------- */
  function paintRow() {
    row.hidden = !shots.length; saveBtn.disabled = !shots.length
    row.replaceChildren(...shots.map((s, i) => h('button', { type: 'button', class: 'shot' + (s === cur ? ' on' : ''), 'aria-label': `Page ${i + 1}`, onclick: () => { cam?.stop(); cam = null; cur = s; paint() } }, s.thumb, h('b', {}, i + 1))))
    row.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }

  /* ---------- editing one page ---------- */
  let token = 0, timer
  function paint() {
    if (cam) return
    paintRow()
    if (!cur) { clear(work).append(h('div', { class: 'mat scroll' }, h('div', { class: 'drop' }, h('h2', {}, 'Scan a document'), h('p', {}, 'The page edges are found for you. Shadows go, the paper turns white, and every page is straightened.'), h('div', { class: 'row' }, btn('Use camera', camera, { kind: 'mark', icon: 'camera' }), btn('Choose photos', photos, { kind: 'onmat', icon: 'images' }), matchMedia('(pointer:coarse)').matches && btn('Phone camera app', async () => take(await pickFiles('image/*', true, 'environment')), { kind: 'onmat' }))))); return }
    clear(work).append(h('div', { class: 'two' }, stage, side), row)
    tab === 'crop' ? cropper() : result(); controls()
  }
  const touched = (s = cur) => { clearTimeout(timer); timer = setTimeout(async () => { try { await develop(s, s.thumb, 420) } catch { /* next change retries */ } }, 200) }
  async function result() {
    const c = h('canvas'), me = ++token, s = cur
    clear(stage).append(c); c.style.visibility = 'hidden'
    try { await develop(s, c, 1500); if (me === token) c.style.visibility = '' } catch (e) { fail(e) }
  }
  function cropper() {
    ++token
    const s = cur, c = h('canvas'), fit = h('div', { class: 'fitbox' }, c), k = Math.min((stage.clientWidth - 48) / s.w, (stage.clientHeight - 48) / s.h), W = s.w * k, H = s.h * k, NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), poly = document.createElementNS(NS, 'polygon'), loupe = h('canvas', { class: 'loupe', hidden: true })
    clear(stage).append(fit); fit.style.width = W + 'px'; fit.style.height = H + 'px'; c.width = Math.round(W * 2); c.height = Math.round(H * 2); c.style.width = '100%'; c.style.height = '100%'; c.getContext('2d').drawImage(s.bmp, 0, 0, c.width, c.height)
    svg.setAttribute('class', 'corners'); svg.setAttribute('viewBox', '0 0 1 1'); svg.setAttribute('preserveAspectRatio', 'none'); svg.append(poly); fit.append(svg, loupe); loupe.width = loupe.height = 260
    const dots = Array.from({ length: 8 }, (_, i) => h('div', { class: 'corner' + (i > 3 ? ' mid' : ''), tabIndex: i < 4 ? 0 : -1, role: 'slider', 'aria-label': i < 4 ? ['Top left', 'Top right', 'Bottom right', 'Bottom left'][i] + ' corner' : 'Edge' }))
    fit.append(...dots)
    const place = () => { poly.setAttribute('points', [0, 2, 4, 6].map(i => s.quad[i] + ',' + s.quad[i + 1]).join(' ')); dots.forEach((d, i) => { const a = i % 4, b = (a + 1) % 4, x = i < 4 ? s.quad[a * 2] : (s.quad[a * 2] + s.quad[b * 2]) / 2, y = i < 4 ? s.quad[a * 2 + 1] : (s.quad[a * 2 + 1] + s.quad[b * 2 + 1]) / 2; d.style.left = x * 100 + '%'; d.style.top = y * 100 + '%' }) }
    const zoom = i => { const x = s.quad[i * 2], y = s.quad[i * 2 + 1], g = loupe.getContext('2d'), z = Math.max(s.w, s.h) / 14; loupe.hidden = false; loupe.style.left = x > 0.5 ? '10px' : 'auto'; loupe.style.right = x > 0.5 ? 'auto' : '10px'; loupe.style.top = '10px'; g.fillStyle = '#000'; g.fillRect(0, 0, 260, 260); g.drawImage(s.bmp, x * s.w - z / 2, y * s.h - z / 2, z, z, 0, 0, 260, 260); g.strokeStyle = '#ffd23f'; g.lineWidth = 3; g.beginPath(); g.moveTo(130, 100); g.lineTo(130, 160); g.moveTo(100, 130); g.lineTo(160, 130); g.stroke() }
    dots.forEach((d, i) => {
      drag(d, { start: e => { e.preventDefault(); return { x: e.clientX, y: e.clientY, q: [...s.quad] } }, move: (e, st) => { const dx = (e.clientX - st.x) / W, dy = (e.clientY - st.y) / H, q = [...st.q]; for (const a of i < 4 ? [i] : [i - 4, (i - 3) % 4]) { q[a * 2] = clamp(q[a * 2] + dx, 0, 1); q[a * 2 + 1] = clamp(q[a * 2 + 1] + dy, 0, 1) } if (convex(q)) { s.quad = q; s.auto = false } place(); if (i < 4) zoom(i) }, end: () => { loupe.hidden = true; touched() } })
      if (i < 4) d.addEventListener('keydown', e => { const m = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (!m) return; e.preventDefault(); const q = [...s.quad]; q[i * 2] = clamp(q[i * 2] + m[0] * 0.003, 0, 1); q[i * 2 + 1] = clamp(q[i * 2 + 1] + m[1] * 0.003, 0, 1); if (convex(q)) { s.quad = q; s.auto = false } place(); touched() })
    })
    place()
  }
  const convex = q => { let s = 0; for (let i = 0; i < 4; i++) { const a = i * 2, b = (a + 2) % 8, c = (a + 4) % 8, k = (q[b] - q[a]) * (q[c + 1] - q[b + 1]) - (q[b + 1] - q[a + 1]) * (q[c] - q[b]); if (Math.abs(k) < 0.002) return false; if (s && Math.sign(k) !== s) return false; s = Math.sign(k) } return s > 0 }
  function controls() {
    const s = cur, i = shots.indexOf(s), st = { tab }
    clear(side).append(form([{ key: 'tab', type: 'seg', label: `Page ${i + 1} of ${shots.length}`, options: [['crop', 'Edges'], ['look', 'Look']] }], st, () => { tab = st.tab; paint() }))
    if (tab === 'crop') side.append(h('p', { class: 'note' }, s.found ? 'Drag the yellow corners if an edge is off.' : 'No clear page edges were found. Drag the corners to the page.'), h('div', { class: 'row' }, btn('Find edges again', async () => { const r = await vision.call('detect', pixels(s.bmp, 400)); if (!r) return toast('No clear edges. Drag the corners by hand.'); s.quad = r.quad; s.auto = true; s.found = true; touched(); paint() }, { icon: 'scan' }), btn('Whole photo', () => { s.quad = FULL; s.auto = false; touched(); paint() })), form([{ key: 'paper', type: 'select', label: 'Page shape', options: [[undefined, 'Work it out'], [1.4142, 'A4 or A5'], [1.2941, 'US Letter'], [1.6471, 'US Legal'], [1.5858, 'Card'], [1, 'Square'], ['photo', 'As it looks in the photo']] }], s, () => touched()), btn('Next: look', () => { tab = 'look'; paint() }, { kind: 'primary' }))
    else {
      const looks = h('div', { class: 'looks' }, LOOKS.map(([m, n]) => { const c = h('canvas'); develop({ ...s, mode: m }, c, 240).catch(() => {}); return h('button', { type: 'button', class: s.mode === m ? 'on' : '', 'aria-pressed': s.mode === m, onclick: () => { s.mode = m; prefs.set('look', m); touched(); result(); controls() } }, c, n) }))
      let wait
      side.append(looks, form([{ key: 'strength', type: 'range', label: 'Strength', min: 0, max: 100, when: o => o.mode !== 'original' }, { key: 'bright', type: 'range', label: 'Brightness', min: -100, max: 100 }, { key: 'contrast', type: 'range', label: 'Contrast', min: -100, max: 100 }], s, () => { clearTimeout(wait); wait = setTimeout(() => { result(); touched() }, 90) }),
        shots.length > 1 && btn('Use this look on every page', async () => { for (const o of shots) if (o !== s) { Object.assign(o, { mode: s.mode, strength: s.strength, bright: s.bright, contrast: s.contrast }); await develop(o, o.thumb, 420) } toast('Done.') }))
    }
    const mv = d => { shots.splice(i, 1); shots.splice(i + d, 0, s); paintRow(); controls() }
    side.append(h('div', { class: 'strip' }, ibtn('rotateL', 'Turn left', () => { s.rot = (s.rot + 270) % 360; touched(); if (tab === 'look') result() }), ibtn('rotate', 'Turn right', () => { s.rot = (s.rot + 90) % 360; touched(); if (tab === 'look') result() }), ibtn('left', 'Move earlier', () => mv(-1), { disabled: !i }), ibtn('right', 'Move later', () => mv(1), { disabled: i === shots.length - 1 }), ibtn('trash', 'Delete page', () => { shots.splice(i, 1); s.bmp.close?.(); cur = shots[Math.min(i, shots.length - 1)] || null; if (!cur) root.removeAttribute('data-dirty'); paint() })))
  }

  /* ---------- saving ---------- */
  function saving() {
    if (!shots.length) return
    cam?.stop(); cam = null; if (!cur) cur = shots[0]
    clear(work).append(h('div', { class: 'two' }, stage, side), row); paintRow(); result()
    out.name ||= 'Scan ' + new Date().toISOString().slice(0, 10)
    clear(side).append(h('h2', { style: { fontSize: '19px' } }, 'Save ' + plural(shots.length, 'page')), form([{ key: 'name', type: 'text', label: 'File name' }, { key: 'format', type: 'seg', label: 'Format', options: [['pdf', 'PDF'], ['jpg', 'JPG'], ['png', 'PNG']] }, { key: 'size', type: 'select', label: 'Page size', options: [['auto', 'Match each page'], ['a4', 'A4'], ['letter', 'US Letter'], ['legal', 'US Legal'], ['a5', 'A5']], when: o => o.format === 'pdf' }, { key: 'two', type: 'check', label: 'Two scans on each page', hint: 'For the front and back of a card', when: o => o.format === 'pdf' && o.size !== 'auto' }, { key: 'ocr', type: 'check', label: 'Make the text searchable', hint: 'Takes a few seconds per page', when: o => o.format === 'pdf' }, { ...langField, when: o => o.format === 'pdf' && o.ocr }], out),
      btn('Save', () => save().catch(fail), { kind: 'primary wide', icon: 'download' }), btn('Back to the pages', () => paint(), { icon: 'back' }))
  }
  async function save() {
    const name = stem(out.name + '.x').replace(/[\\/:*?"<>|]/g, '-').trim() || 'scan'
    prefs.set('langs', out.langs)
    const r = await working(side, 'Saving', async ctx => {
      const images = [], files = []
      for (let i = 0; i < shots.length; i++) {
        if (ctx.signal.aborted) throw Object.assign(new Error('Stopped.'), { code: 'stopped' })
        const s = shots[i], pdf = out.format === 'pdf', q = await develop(s, null, 3508, pdf), long = Math.max(q.w, q.h), card = Math.abs(long / Math.min(q.w, q.h) - 1.586) < 0.05 && long < 2200, dpi = Math.max(72, long / (card ? 3.37 : 11.69))
        if (q.bits) images.push({ bits: q.bits, w: q.w, h: q.h, rotate: s.rot, dpi })
        else if (pdf) images.push({ bytes: await encode(q.data, q.w, q.h, 'image/jpeg', 0.84), rotate: s.rot, dpi })
        else { const c = document.createElement('canvas'); await develop(s, c, 3508); const type = out.format === 'png' ? 'image/png' : 'image/jpeg', b = await new Promise(k => c.toBlob(k, type, 0.92)); files.push({ name: `${name}${shots.length > 1 ? '-' + String(i + 1).padStart(2, '0') : ''}.${out.format}`, type, bytes: new Uint8Array(await b.arrayBuffer()) }) }
        ctx.onProgress(i + 1, shots.length)
      }
      if (files.length) return { files }
      const a = out.size === 'auto', made = await engine.call('imagesToPdf', { images, page: a ? 'fit' : SIZES[out.size], fit: 'contain', perPage: a || !out.two ? 1 : 2, margin: !a && out.two ? 30 : 0, name: name + '.pdf', title: name }, ctx)
      if (!out.ocr) return made
      const rec = await recFromResult(made.files[0]), res = await readPages(rec, Array.from({ length: rec.info.pages }, (_, k) => k), { langs: out.langs, dpi: 300 }, ctx)
      const done = await engine.call('addTextLayer', { id: rec.id, name: name + '.pdf', pages: Object.fromEntries(res.map(q => [q.page, { dpi: q.dpi, words: q.words }])) }, ctx)
      return { ...done, note: `Found ${plural(done.words, 'word')}. You can now search and copy the text.`, text: res.map(q => q.text.trim()).join('\n\n') }
    })
    root.removeAttribute('data-dirty'); resultDialog(r, { name })
  }
  const files = e => { e.preventDefault(); e.stopImmediatePropagation(); take(e.detail).catch(fail) }
  addEventListener('files', files, true)
  const seen = new ResizeObserver(() => { if (cur && !cam && tab === 'crop' && stage.isConnected && stage.querySelector('.corners')) cropper() }); seen.observe(stage)
  paint()
  const given = desk.files.filter(f => f.kind === 'image')
  if (given.length) take(given.map(f => f.blob)).catch(fail)
  return () => { cam?.stop(); removeEventListener('files', files, true); seen.disconnect(); clearTimeout(timer); for (const s of shots) s.bmp.close?.() }
}
