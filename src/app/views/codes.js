import { h, clear, btn, form, pickFiles, fail, toast, download, icon } from '../lib.js'
import { bitmap, pixels, asPdf, makeRec } from '../files.js'
import { engine, vision } from '../engine.js'
import { cameraPane } from '../camera.js'
import { head, working } from './tool.js'

const KINDS = [['QRCode', 'QR code'], ['DataMatrix', 'Data Matrix'], ['Aztec', 'Aztec'], ['PDF417', 'PDF417'], ['Code128', 'Code 128'], ['Code39', 'Code 39'], ['EAN13', 'EAN-13'], ['EAN8', 'EAN-8'], ['UPCA', 'UPC-A'], ['ITF', 'ITF']]
const wesc = s => (s || '').replace(/([\\;,":])/g, '\\$1')

export function codes(root, tool) {
  root.className = 'work'
  let cam = null, found = []
  const left = h('section', { class: 'mat pane' }), list = h('ul', { class: 'found' }), side = h('section', { class: 'side' })
  root.append(head(tool), h('div', { class: 'split' }, left, side))
  const st = { mode: 'read', what: 'text', kind: 'QRCode', text: '', sec: 'WPA' }
  const show = r => { for (const c of r) if (!found.some(f => f.text === c.text && f.format === c.format)) found.unshift(c); paintFound() }
  const paintFound = () => clear(list).append(...(found.length ? found.map(c => h('li', {}, h('small', {}, c.format + (c.from ? ' · ' + c.from : '')), h('code', {}, c.text), h('div', { class: 'row' }, btn('Copy', async () => { try { await navigator.clipboard.writeText(c.text); toast('Copied.') } catch { toast('Select the text to copy it.') } }, { icon: 'copy', kind: 'small' }), /^https?:\/\//i.test(c.text) && h('a', { class: 'btn small', href: c.text, target: '_blank', rel: 'noreferrer noopener' }, icon('link', 18), 'Open link')))) : [h('li', { style: { border: 0, padding: 0 } }, h('p', { class: 'note' }, 'Codes you read show up here.'))]))
  const readFiles = async files => {
    try {
      await working(side, 'Looking for codes', async ({ signal, onProgress }) => {
        const got = []
        for (const f of files) {
          const rec = await makeRec(f)
          if (rec.kind === 'image') { const b = await bitmap(f); let r = await vision.call('readCodes', pixels(b, 2400)); if (!r.length) r = await vision.call('readCodes', pixels(b, 1000)); got.push(...r.map(c => ({ ...c, from: f.name }))) } else { const p = await asPdf(rec); for (let i = 0; i < p.info.pages && !signal.aborted; i++) { const q = await engine.call('render', { id: p.id, page: i, scale: 2.5 }); got.push(...(await vision.call('readCodes', { data: q.data, w: q.w, h: q.h })).map(c => ({ ...c, from: `${f.name}, page ${i + 1}` }))); onProgress(i + 1, p.info.pages) } }
        }
        got.length ? show(got) : toast('No code was found. Try a sharper or closer picture.')
      })
    } catch (e) { fail(e) }
  }
  const camera = () => {
    cam?.stop()
    cam = cameraPane({ every: 160, onclose: () => { cam = null; paint() }, onframe: async v => { const r = await vision.call('readCodes', frame(v, 1100)); if (r.length) { const n = found.length; show(r); if (found.length > n) navigator.vibrate?.(60) } } })
    cam.pane.style.height = '440px'; cam.pane.style.borderRadius = '8px'
    clear(left).append(cam.pane)
  }
  const value = () => st.what === 'wifi' ? `WIFI:T:${st.sec};S:${wesc(st.ssid)};${st.sec === 'nopass' ? '' : `P:${wesc(st.pass)};`};` : st.what === 'mail' ? `mailto:${st.to || ''}${st.subj ? '?subject=' + encodeURIComponent(st.subj) : ''}` : st.what === 'tel' ? `tel:${(st.tel || '').replace(/[^\d+*#]/g, '')}` : st.what === 'card' ? `BEGIN:VCARD\nVERSION:3.0\nN:${st.name || ''}\nFN:${st.name || ''}\n${st.org ? `ORG:${st.org}\n` : ''}${st.ctel ? `TEL:${st.ctel}\n` : ''}${st.cmail ? `EMAIL:${st.cmail}\n` : ''}END:VCARD` : st.text
  const ready = () => ({ wifi: st.ssid, mail: st.to, tel: st.tel, card: st.name }[st.what] ?? (st.what === 'text' ? st.text : ''))
  let made = null, n = 0, timer
  const make = () => { clearTimeout(timer); timer = setTimeout(async () => { const me = ++n, box = h('div', { class: 'code-out' }); if (!ready()?.trim()) { made = null; clear(left).append(Object.assign(box, { textContent: 'Your code appears here as you type.' })); return } try { const r = await vision.call('makeCode', { text: value(), format: st.what === 'text' ? st.kind : 'QRCode' }); if (me !== n) return; made = r; box.append(h('img', { src: URL.createObjectURL(new Blob([r.png], { type: 'image/png' })), alt: 'Your code' })) } catch (e) { if (me !== n) return; made = null; box.append(h('p', {}, { EAN13: 'EAN-13 needs 12 or 13 digits.', EAN8: 'EAN-8 needs 7 or 8 digits.', UPCA: 'UPC-A needs 11 or 12 digits.', ITF: 'ITF needs an even number of digits.' }[st.kind] || 'This text does not fit in that kind of code.')) } clear(left).append(box) }, 120) }
  const save = kind => { if (!made) return toast('Type something for the code first.'); if (kind === 'svg') download({ name: 'code.svg', type: 'image/svg+xml', bytes: new TextEncoder().encode(made.svg) }); else big().then(b => download({ name: 'code.png', type: 'image/png', blob: b })).catch(fail) }
  const big = async () => { const im = await createImageBitmap(new Blob([made.png], { type: 'image/png' })), k = Math.max(1, Math.ceil(1000 / im.width)), c = new OffscreenCanvas(im.width * k, im.height * k), x = c.getContext('2d'); x.imageSmoothingEnabled = false; x.drawImage(im, 0, 0, c.width, c.height); return c.convertToBlob({ type: 'image/png' }) }
  function paint() {
    clear(side).append(form([{ key: 'mode', type: 'seg', label: 'I want to', options: [['read', 'Read a code'], ['make', 'Make a code']] }], st, () => { cam?.stop(); cam = null; paint() }))
    if (st.mode === 'read') {
      clear(left).append(h('div', { class: 'drop' }, h('h2', {}, 'Read a code'), h('p', {}, 'Point the camera at it, or choose a picture or PDF that contains one or more codes.'), h('div', { class: 'row' }, btn('Use camera', camera, { kind: 'mark', icon: 'camera' }), btn('Choose files', async () => { const f = await pickFiles('image/*,.pdf'); if (f.length) readFiles(f) }, { kind: 'onmat', icon: 'upload' }))))
      side.append(list, h('p', { class: 'note' }, 'Links open only when you press Open link. Check where they go first.')); paintFound()
    } else {
      const w = k => o => o.what === k
      side.append(form([{ key: 'what', type: 'select', label: 'The code holds', options: [['text', 'A link or text'], ['wifi', 'Wi-Fi login'], ['mail', 'An email address'], ['tel', 'A phone number'], ['card', 'A contact']] }, { key: 'text', type: 'textarea', label: 'Link or text', placeholder: 'https://example.com', when: w('text') }, { key: 'kind', type: 'select', label: 'Kind of code', options: KINDS, when: w('text') }, { key: 'ssid', type: 'text', label: 'Network name', when: w('wifi') }, { key: 'pass', type: 'text', label: 'Password', when: o => o.what === 'wifi' && o.sec !== 'nopass' }, { key: 'sec', type: 'select', label: 'Security', options: [['WPA', 'WPA or WPA2'], ['WEP', 'WEP'], ['nopass', 'None']], when: w('wifi') }, { key: 'to', type: 'text', label: 'Email address', when: w('mail') }, { key: 'subj', type: 'text', label: 'Subject', when: w('mail') }, { key: 'tel', type: 'text', label: 'Phone number', when: w('tel') }, { key: 'name', type: 'text', label: 'Name', when: w('card') }, { key: 'org', type: 'text', label: 'Company', when: w('card') }, { key: 'ctel', type: 'text', label: 'Phone', when: w('card') }, { key: 'cmail', type: 'text', label: 'Email', when: w('card') }], st, make),
        h('div', { class: 'row' }, btn('Save PNG', () => save('png'), { kind: 'primary', icon: 'download' }), btn('Save SVG', () => save('svg'), { icon: 'download' })))
      make()
    }
  }
  const files = e => { if (st.mode !== 'read') return; e.preventDefault(); e.stopImmediatePropagation(); readFiles(e.detail) }
  addEventListener('files', files, true)
  paint()
  return () => { cam?.stop(); removeEventListener('files', files, true); clearTimeout(timer) }
}
const shared = new OffscreenCanvas(1, 1)
export function frame(video, max) {
  const k = Math.min(1, max / Math.max(video.videoWidth, video.videoHeight)), w = Math.round(video.videoWidth * k), hh = Math.round(video.videoHeight * k)
  shared.width = w; shared.height = hh
  const x = shared.getContext('2d', { willReadFrequently: true })
  x.drawImage(video, 0, 0, w, hh)
  return { data: x.getImageData(0, 0, w, hh).data, w, h: hh }
}
