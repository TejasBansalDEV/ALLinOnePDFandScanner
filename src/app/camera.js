// Camera access shared by the document scanner and the barcode reader.
import { h, ibtn, toast } from './lib.js'

export async function openCamera(facing = 'environment') {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser does not let a page opened from a file use the camera. Take a photo and choose it here instead.')
  try { return await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: facing }, width: { ideal: 3840 }, height: { ideal: 2160 } } }) } catch (e) {
    throw new Error(e.name === 'NotAllowedError' ? 'The camera is blocked. Allow it for this page in the browser, or choose a photo instead.' : e.name === 'NotFoundError' ? 'No camera was found. Choose a photo instead.' : 'The camera could not start. Another app may be using it.')
  }
}
/** A live camera pane that calls onframe(video) again and again, never overlapping. */
export function cameraPane({ onframe, controls = [], onclose, every = 90 }) {
  const video = h('video', { autoplay: true, muted: true, playsInline: true }), say = h('div', { class: 'say', role: 'status' }, 'Starting the camera'), pane = h('div', { class: 'cam' }, video, say)
  let stream = null, dead = false, facing = 'environment', torch = false
  const torchBtn = ibtn('flash', 'Light', async () => { torch = !torch; try { await stream.getVideoTracks()[0].applyConstraints({ advanced: [{ torch }] }); torchBtn.classList.toggle('on', torch) } catch { toast('This camera has no light the browser can switch on.') } }); torchBtn.hidden = true
  const flip = ibtn('flip', 'Other camera', () => { facing = facing === 'environment' ? 'user' : 'environment'; begin() })
  pane.append(h('div', { class: 'cam-bar' }, ibtn('x', 'Close camera', () => { stop(); onclose?.() }), torchBtn, controls, flip))
  const off = () => stream?.getTracks().forEach(t => t.stop())
  async function begin() {
    off()
    try { stream = await openCamera(facing) } catch (e) { say.textContent = e.message; toast(e.message, 'bad'); return onclose?.(e) }
    if (dead) return off()
    video.srcObject = stream
    torchBtn.hidden = !stream.getVideoTracks()[0].getCapabilities?.().torch
    say.textContent = ''; say.hidden = true
  }
  const loop = async () => { while (!dead) { if (video.videoWidth && !document.hidden) try { await onframe(video) } catch (e) { console.error(e) } await new Promise(r => setTimeout(r, every)) } }
  const stop = () => { dead = true; off() }
  begin(); loop()
  return { pane, video, stop, say: t => { say.hidden = !t; say.textContent = t || '' }, track: () => stream?.getVideoTracks()[0] }
}
