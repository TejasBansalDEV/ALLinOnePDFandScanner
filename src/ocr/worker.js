// Text recognition: Tesseract compiled to WebAssembly.
import TesseractCore from 'tesseract.js-core/tesseract-core-simd-lstm.js'
import { serve } from '../rpc-worker.js'

const quiet = () => {}
let T, api, loaded = ''
async function start({ langs }) {
  T ||= await TesseractCore({ wasmBinary: self.$boot.wasm, print: quiet, printErr: quiet, TesseractProgress: quiet, locateFile: p => p })
  const key = Object.keys(langs).join('+')
  if (key === loaded) return
  for (const [k, v] of Object.entries(langs)) T.FS.writeFile(`${k}.traineddata`, v)
  if (api) { api.End(); T.destroy(api) }
  api = new T.TessBaseAPI()
  if (api.Init(null, key, 1) !== 0) { loaded = ''; api = null; throw new Error('The language data could not be loaded.') }
  loaded = key
  for (const k of Object.keys(langs)) try { T.FS.unlink(`${k}.traineddata`) } catch { /* fine */ }
}
/** gray: Uint8Array of w*h. Returns words with pixel boxes, and plain text. */
function read({ gray, w, h, dpi, mode = 3 }) {
  const head = new TextEncoder().encode(`P5\n${w} ${h}\n255\n`), f = new Uint8Array(head.length + gray.length)
  f.set(head); f.set(gray, head.length)
  T.FS.writeFile('/input', f)
  api.SetPageSegMode(mode)
  api.SetVariable('user_defined_dpi', String(Math.max(70, Math.min(2400, Math.round(dpi)))))
  api.SetVariable('preserve_interword_spaces', '1')
  if (api.SetImageFile(1, 0, false) === 1) throw new Error('The page picture could not be read.')
  api.Recognize(null)
  const tsv = api.GetTSVText(0), text = api.GetUTF8Text(), words = []
  let line = null
  for (const row of tsv.split('\n')) {
    const c = row.split('\t'), lv = +c[0]
    if (lv === 4) line = { y0: +c[7], y1: +c[7] + +c[9] }
    if (lv !== 5 || !c[11]?.trim() || +c[10] < 0) continue
    const x0 = +c[6], y0 = +c[7], key = c.slice(1, 5).join('.')
    words.push({ t: c[11], x0, y0: line ? Math.min(y0, line.y0 + (line.y1 - line.y0) * 0.1) : y0, x1: x0 + +c[8], y1: line ? Math.max(y0 + +c[9], line.y1 - (line.y1 - line.y0) * 0.1) : y0 + +c[9], conf: +c[10], key })
  }
  words.forEach((q, i) => { const n = words[i + 1]; if (n && n.key === q.key && n.x0 > q.x0) { q.space = true; q.nx = Math.max(q.x1, n.x0) } })
  api.Clear()
  const conf = words.length ? words.reduce((a, q) => a + q.conf, 0) / words.length : 0
  return { words, text, conf }
}
serve({ start, read })
