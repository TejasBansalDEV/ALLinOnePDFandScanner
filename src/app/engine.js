// Starts the WebAssembly workers from the data packed in this page and talks to them.
async function pack(id) {
  const el = document.getElementById('pack-' + id)
  if (!el) throw new Error('This copy of the app is missing "' + id + '".')
  const s = el.textContent, bin = Uint8Array.fromBase64 ? Uint8Array.fromBase64(s) : Uint8Array.from(atob(s), c => c.charCodeAt(0))
  return new Uint8Array(await new Response(new Blob([bin]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer())
}
export const hasLang = l => !!document.getElementById('pack-lang-' + l)
const unbundle = b => { const nl = b.indexOf(10), out = {}; let at = nl + 1; for (const [k, n] of JSON.parse(new TextDecoder().decode(b.subarray(0, nl)))) { out[k] = b.slice(at, at + n); at += n } return out }

class Rpc {
  constructor(js, boot) { this.js = js; this.boot = boot; this.gen = 0; this.n = 0; this.wait = new Map() }
  start() {
    return this.up ||= (async () => {
      const [code, boot] = await Promise.all([this.code ||= pack(this.js), this.boot()])
      this.url ||= URL.createObjectURL(new Blob([await code], { type: 'text/javascript' }))
      const w = this.w = new Worker(this.url)
      this.gen++
      await new Promise((ok, no) => {
        w.onerror = e => { const x = new Error(e.message || 'A part of the app could not start in this browser.'); no(x); this.crash(x) }
        w.onmessage = ({ data }) => {
          if (data.ready) return ok()
          if (data.dead) return no(new Error('This browser could not start the PDF engine. Try a current version of Chrome, Edge, Firefox or Safari.\n' + data.dead.slice(0, 200)))
          const c = this.wait.get(data.i)
          if (!c) return
          if (data.p) return c.onProgress?.(...data.p)
          this.wait.delete(data.i)
          if (data.ok) return c.ok(data.r)
          const e = Object.assign(new Error(data.e.message), { code: data.e.code, remote: data.e.stack })
          if (/out of bounds|unreachable|Aborted|memory|malloc|Maximum call stack/i.test(data.e.message) && !data.e.code) { e.message = 'This file needed more memory than the browser allows, or is badly damaged. Try fewer pages, or a smaller file.'; this.crash(e) }
          c.no(e)
        }
        w.postMessage({ boot })
      })
    })().catch(e => { this.up = null; throw e })
  }
  crash(e) { this.w?.terminate(); this.up = null; for (const c of this.wait.values()) c.no(e); this.wait.clear() }
  async call(fn, a, { onProgress, signal, transfer } = {}) {
    await this.start()
    const i = ++this.n
    return new Promise((ok, no) => {
      this.wait.set(i, { ok, no, onProgress })
      signal?.addEventListener('abort', () => this.w?.postMessage({ stop: i }), { once: true })
      this.w.postMessage({ i, fn, a }, transfer || [])
    })
  }
}
export const engine = new Rpc('engine-js', async () => { const [wasm, fonts] = await Promise.all([pack('mupdf-wasm'), pack('fonts')]); return { wasm, fonts: unbundle(fonts) } })
export const vision = new Rpc('vision-js', async () => { const [scan, zxing] = await Promise.all([pack('scan-wasm'), pack('zxing-wasm')]); return { scan, zxing } })

/* ---------- text recognition: a few workers side by side ---------- */
export const LANG_NAMES = { eng: 'English', spa: 'Spanish', fra: 'French', deu: 'German', por: 'Portuguese', hin: 'Hindi', ita: 'Italian', ara: 'Arabic', rus: 'Russian', chi_sim: 'Chinese (simplified)', chi_tra: 'Chinese (traditional)', jpn: 'Japanese', kor: 'Korean', ben: 'Bengali', tam: 'Tamil', tel: 'Telugu', mar: 'Marathi', guj: 'Gujarati', urd: 'Urdu', nld: 'Dutch', pol: 'Polish', tur: 'Turkish', vie: 'Vietnamese' }
export const extraLangs = {}
export const langList = () => [...window.$langs, ...Object.keys(extraLangs)].map(l => [l, LANG_NAMES[l] || l])
const pool = []
/** Reads many pictures. jobs: array of functions returning {gray,w,h,dpi}. */
export async function recognize(jobs, { langs = ['eng'], mode = 3, onProgress, signal }) {
  const n = Math.min(jobs.length, Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)))
  while (pool.length < n) pool.push(new Rpc('ocr-js', async () => ({ wasm: await pack('tesseract-wasm') })))
  const data = {}
  for (const l of langs) data[l] = extraLangs[l] || await pack('lang-' + l)
  const out = [], stop = () => { if (signal?.aborted) throw Object.assign(new Error('Stopped.'), { code: 'stopped' }) }
  let next = 0, done = 0
  onProgress?.(0, jobs.length, 'Getting ready to read')
  const abort = () => { const e = Object.assign(new Error('Stopped.'), { code: 'stopped' }); for (const w of pool) w.crash(e) }
  signal?.addEventListener('abort', abort, { once: true })
  try {
    await Promise.all(pool.slice(0, n).map(async w => {
      await w.call('start', { langs: data })
      while (next < jobs.length) {
        stop()
        const k = next++, img = await jobs[k]()
        stop()
        out[k] = await w.call('read', { ...img, mode }, { transfer: [img.gray.buffer] })
        onProgress?.(++done, jobs.length, `Read page ${done} of ${jobs.length}`)
      }
    }))
  } finally { signal?.removeEventListener('abort', abort) }
  return out
}
export function freeOcr() { for (const w of pool) w.crash(new Error('Stopped.')) }
