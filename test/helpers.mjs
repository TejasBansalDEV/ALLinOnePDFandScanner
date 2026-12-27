import { readFileSync, readdirSync } from 'node:fs'
import * as kit from '../src/engine/pdfkit.js'
import * as ops from '../src/engine/ops.js'

const root = new URL('..', import.meta.url)
export const file = p => new Uint8Array(readFileSync(new URL(p, root)))
kit.setFonts(Object.fromEntries(readdirSync(new URL('assets/fonts/', root)).map(f => [f.replace('.ttf', ''), file('assets/fonts/' + f)])))
export { kit, ops }
export const ctx = { progress() {}, tick: async () => {} }

const WORDS = 'The auditor checked invoice 4471 for the northern warehouse and signed it on Friday. '
/** A PDF with one chapter per page, headings, and a ruled table on page 2. */
export async function sample(pages = 4) {
  const parts = Array.from({ length: pages }, (_, i) => `<h1>Chapter ${i + 1}</h1><p>${WORDS.repeat(4)}</p>` + (i === 1 ? '<table style="border-collapse:collapse"><tr><td style="border:1px solid #000">Item</td><td style="border:1px solid #000">Price</td></tr><tr><td style="border:1px solid #000">Paper</td><td style="border:1px solid #000">4.50</td></tr></table>' : ''))
  return (await ops.htmlToPdf({ parts, name: 's.pdf', css: 'body{font-family:sans-serif;font-size:11pt}', title: 'Sample' }, ctx)).files[0].bytes
}
let n = 0
export async function load(bytes, password) { const id = 'f' + ++n; await ops.open({ id, bytes, name: 'sample.pdf', password }, ctx); return id }
export const text = (bytes, page = 0, password = '') => kit.openDoc(bytes.slice(), 'a.pdf', password).loadPage(page).toStructuredText('').asText()
export const pageCount = bytes => kit.openDoc(bytes.slice(), 'a.pdf').countPages()
/** Objects that announce stream data but have none: the signature of a damaged save. */
export function lostStreams(bytes) {
  const d = kit.openDoc(bytes.slice(), 'a.pdf'); let bad = 0
  for (let i = 1; i < d.countObjects(); i++) try { const o = d.newIndirect(i); if (o.isDictionary() && !o.get('Length').isNull() && !o.isStream()) bad++ } catch { /* free slot */ }
  return bad
}
export function picture(w = 400, h = 300) {
  const p = new kit.Pixmap(kit.RGB, [0, 0, w, h], false), d = p.getPixels(), s = p.getStride()
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { d[y * s + x * 3] = x * 255 / w; d[y * s + x * 3 + 1] = y * 255 / h; d[y * s + x * 3 + 2] = (x * y) % 255 }
  return p.asJPEG(92).slice()
}
