// Scanner image work (native/scan.c) and barcode reading/writing (ZXing), both WebAssembly.
import Scan from '../../native/scan.mjs'
import { prepareZXingModule, readBarcodes, writeBarcode } from 'zxing-wasm/full'
import { serve } from '../rpc-worker.js'

let S, zx
const native = async () => S ||= await Scan({ wasmBinary: self.$boot.scan, locateFile: p => p })
const put = a => { const p = S._img_alloc(a.byteLength); if (!p) throw new Error('This picture is too large for the memory available.'); S.HEAPU8.set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), p); return p }
const take = (p, n) => S.HEAPU8.slice(p, p + n)

const MODES = { original: 0, color: 1, gray: 2, bw: 3, plaingray: 4, invert: 5 }

export async function detect({ data, w, h }) {
  await native()
  const p = put(data), o = S._img_alloc(36), ok = S._detect_quad(p, w, h, o), f = [...S.HEAPF32.subarray(o >> 2, (o >> 2) + 9)]
  S._img_free(p); S._img_free(o)
  return ok ? { quad: f.slice(0, 8).map((v, i) => v / (i % 2 ? h : w)), conf: f[8] } : null
}
/** quad: 8 numbers 0..1 or null. Returns RGBA pixels, or packed 1-bit rows when pack is set. */
export async function process({ data, w, h, quad, inset = 0, outW, outH, mode = 'color', strength = 50, bright = 0, contrast = 0, sharpen = 25, deskew, pack }) {
  await native()
  let src = put(data), W = w, H = h
  if (quad) {
    const cx = (quad[0] + quad[2] + quad[4] + quad[6]) / 4, cy = (quad[1] + quad[3] + quad[5] + quad[7]) / 4
    const q = S._img_alloc(32), o = S._img_alloc(outW * outH * 4)
    if (!o) throw new Error('This picture is too large for the memory available.')
    S.HEAPF32.set(quad.map((v, i) => (v + ((i % 2 ? cy : cx) - v) * inset) * (i % 2 ? h : w)), q >> 2)
    S._warp_quad(src, w, h, q, o, outW, outH)
    S._img_free(src); S._img_free(q); src = o; W = outW; H = outH
  }
  let angle = 0
  if (deskew) {
    const k = Math.min(1, 1000 / Math.max(W, H)), sw = Math.max(8, Math.round(W * k)), sh = Math.max(8, Math.round(H * k)), q = S._img_alloc(32), sm = S._img_alloc(sw * sh * 4)
    S.HEAPF32.set([0, 0, W, 0, W, H, 0, H], q >> 2); S._warp_quad(src, W, H, q, sm, sw, sh)
    angle = S._skew_angle(sm, sw, sh); S._img_free(q); S._img_free(sm)
    if (Math.abs(angle) > 0.08) { const o = S._img_alloc(W * H * 4); S._rotate_small(src, W, H, angle, o); S._img_free(src); src = o }
  }
  S._enhance(src, W, H, MODES[mode], strength, bright, contrast, sharpen)
  let out
  if (pack && mode === 'bw') { const n = ((W + 7) >> 3) * H, o = S._img_alloc(n); S._pack_bits(src, W, H, o); out = { bits: take(o, n), w: W, h: H, angle }; S._img_free(o) } else out = { data: new Uint8ClampedArray(take(src, W * H * 4).buffer), w: W, h: H, angle }
  S._img_free(src)
  return out
}
const zxing = () => zx ||= prepareZXingModule({ overrides: { wasmBinary: self.$boot.zxing, locateFile: p => p }, fireImmediately: true })
export async function readCodes({ data, w, h }) {
  await zxing()
  const r = await readBarcodes(new ImageData(new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength), w, h), { tryHarder: true, tryRotate: true, tryInvert: true, tryDownscale: true, maxNumberOfSymbols: 32 })
  return r.filter(c => c.isValid !== false && c.text).map(c => ({ text: c.text, format: c.format, points: [c.position.topLeft, c.position.topRight, c.position.bottomRight, c.position.bottomLeft].map(p => [p.x / w, p.y / h]) }))
}
export async function makeCode({ text, format = 'QRCode', scale = 8, ec }) {
  await zxing()
  const r = await writeBarcode(text, { format, scale, addQuietZones: true, addHRT: format !== 'QRCode' && format !== 'DataMatrix' && format !== 'Aztec', ...(ec ? { ecLevel: ec } : {}) })
  if (r.error) throw new Error(r.error)
  return { svg: r.svg, png: r.image ? new Uint8Array(await r.image.arrayBuffer()) : null }
}
serve({ detect, process, readCodes, makeCode })
