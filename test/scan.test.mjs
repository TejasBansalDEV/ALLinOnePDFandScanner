// The native scanner module: edge detection, flattening, filters and straightening.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { file } from './helpers.mjs'
globalThis.importScripts = () => {}; globalThis.self = globalThis; globalThis.location = { href: 'blob:x' }
const S = await (await import('../native/scan.mjs')).default({ wasmBinary: file('native/scan.wasm') })
const put = a => { const p = S._img_alloc(a.length); S.HEAPU8.set(a, p); return p }

/** A lit page with rows of print, seen at an angle on a darker, noisy desk. */
function scene(q, w, h, desk = 70) {
  const px = new Uint8Array(w * h * 4); let seed = 7
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const [ax, ay, bx, by, cx, cy, dx, dy] = q, inside = (x, y) => { const s = (x0, y0, x1, y1) => (x1 - x0) * (y - y0) - (y1 - y0) * (x - x0) > 0; return s(ax, ay, bx, by) && s(bx, by, cx, cy) && s(cx, cy, dx, dy) && s(dx, dy, ax, ay) }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const u = (x - ax) / (bx - ax), v = (y - ay) / (dy - ay), ink = u > 0.12 && u < 0.85 && v > 0.1 && v < 0.8 && Math.floor(v * 40) % 2 === 0 && Math.floor(u * 60) % 3, light = 0.65 + 0.35 * x / w
    const c = (inside(x, y) ? ink ? 40 : 240 : desk) * light + rnd() * 10, i = (y * w + x) * 4
    px[i] = px[i + 1] = px[i + 2] = c; px[i + 3] = 255
  }
  return px
}
test('finds the page corners within one percent, in several poses', () => {
  for (const [q, desk] of [[[90, 40, 310, 55, 330, 270, 70, 260], 70], [[60, 60, 330, 30, 350, 250, 80, 275], 150], [[120, 30, 280, 30, 290, 280, 110, 280], 200]]) {
    const p = put(scene(q, 400, 300, desk)), o = S._img_alloc(36)
    assert.equal(S._detect_quad(p, 400, 300, o), 1, 'no page found')
    const f = S.HEAPF32.subarray(o >> 2, (o >> 2) + 8)
    for (let i = 0; i < 8; i++) assert.ok(Math.abs(f[i] - q[i]) < 4, `corner ${i}: ${f[i]} vs ${q[i]}`)
    S._img_free(p); S._img_free(o)
  }
})
test('finds nothing on an empty desk', () => { const p = put(new Uint8Array(400 * 300 * 4).fill(120)), o = S._img_alloc(36); assert.equal(S._detect_quad(p, 400, 300, o), 0) })
test('black and white turns uneven light into clean paper', () => {
  const w = 400, h = 300, p = put(scene([0, 0, w, 0, w, h, 0, h], w, h)); S._enhance(p, w, h, 3, 50, 0, 0, 0)
  const px = S.HEAPU8.slice(p, p + w * h * 4); let white = 0, other = 0
  for (let i = 0; i < px.length; i += 4) { if (px[i] === 255) white++; else if (px[i] !== 0) other++ }
  assert.equal(other, 0); assert.ok(white / (w * h) > 0.6 && white / (w * h) < 0.95, String(white / (w * h)))
})
test('measures how crooked the print is', () => {
  const w = 600, h = 600, flat = put(scene([0, 0, w, 0, w, h, 0, h], w, h)), t = S._img_alloc(w * h * 4)
  for (const a of [0, 3, -6]) { S._rotate_small(flat, w, h, a, t); assert.ok(Math.abs(S._skew_angle(t, w, h) + a) < 0.4, `${a} -> ${S._skew_angle(t, w, h)}`) }
})
