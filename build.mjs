// Bundles everything into one self-contained HTML file.
//   node build.mjs                  -> AllInOnePDF.html
//   node build.mjs --langs eng,hin  -> choose which OCR languages are built in
import { build } from 'esbuild'
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs'
import { gzipSync, gunzipSync, constants } from 'node:zlib'

const arg = n => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : null }
const LANGS = (arg('langs') || 'eng,spa,fra,deu,por,hin').split(',')
const OUT = arg('out') || 'AllInOnePDF.html'
const read = p => readFileSync(new URL(p, import.meta.url))

const common = { bundle: true, minify: true, write: false, legalComments: 'none', target: ['chrome110', 'firefox114', 'safari16.4'], define: { 'import.meta.url': '"blob:local"' }, logLevel: 'error' }
const js = async (entry, extra = {}) => (await build({ ...common, entryPoints: [entry], format: 'iife', ...extra })).outputFiles[0].text

// Workers wait for a first message holding their WebAssembly bytes, then run. MuPDF's module uses top-level await,
// so that bundle is kept as ESM text and wrapped in an async function.
const wrap = (code, pre = '') => `self.addEventListener("message",async function boot(e){if(!e.data||!e.data.boot)return;self.removeEventListener("message",boot);self.$boot=e.data.boot;try{${pre}await(async()=>{${code}\n})()}catch(x){self.postMessage({dead:String(x&&x.stack||x)})}});`
const engine = wrap(await js('src/engine/worker.js', { format: 'esm', external: ['node:fs', 'module'] }), 'self.$libmupdf_wasm_Module={wasmBinary:self.$boot.wasm,locateFile:p=>p};')
if (/\bimport\s*[{*"']|\bexport\s*[{*]/.test(engine.slice(0, 200) + engine.slice(-400))) throw new Error('engine bundle still has module syntax')
const ocr = wrap(await js('src/ocr/worker.js', { external: ['fs', 'path', 'crypto'], platform: 'browser' }))
const vision = wrap(await js('src/vision/worker.js'))
const app = await js('src/app/main.js', { loader: { '.svg': 'text' } })
const css = (await build({ ...common, entryPoints: ['src/app/style.css'], loader: { '.woff2': 'dataurl' } })).outputFiles[0].text

// several files in one pack: JSON index, newline, then the bytes back to back
const bundle = files => { const e = Object.entries(files), head = Buffer.from(JSON.stringify(e.map(([k, v]) => [k, v.length])) + '\n'); return Buffer.concat([head, ...e.map(([, v]) => v)]) }
const fonts = Object.fromEntries(readdirSync(new URL('assets/fonts/', import.meta.url)).filter(f => f.endsWith('.ttf')).map(f => [f.slice(0, -4), read('assets/fonts/' + f)]))
const lang = l => { for (const d of ['4.0.0_best_int', '4.0.0']) { const p = `node_modules/@tesseract.js-data/${l}/${d}/${l}.traineddata.gz`; if (existsSync(new URL(p, import.meta.url))) return gunzipSync(read(p)) } throw new Error('No OCR data installed for ' + l) }

const packs = {
  'engine-js': Buffer.from(engine), 'ocr-js': Buffer.from(ocr), 'vision-js': Buffer.from(vision),
  'mupdf-wasm': read('node_modules/mupdf/dist/mupdf-wasm.wasm'),
  'tesseract-wasm': read('node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm'),
  'zxing-wasm': read('node_modules/zxing-wasm/dist/full/zxing_full.wasm'),
  'scan-wasm': read('native/scan.wasm'),
  fonts: bundle(fonts),
  ...Object.fromEntries(LANGS.map(l => ['lang-' + l, lang(l)])),
}
const report = [], tags = Object.entries(packs).map(([id, data]) => {
  const z = gzipSync(data, { level: 9, strategy: constants.Z_DEFAULT_STRATEGY }), b = z.toString('base64')
  report.push([id, data.length, b.length])
  return `<script type="text/plain" id="pack-${id}">${b}</script>`
})
// Function replacement: the bundles contain "$&"-style text that string replacement would mangle.
const html = read('src/index.html').toString()
  .replace('/*CSS*/', () => css).replace('<!--PACKS-->', () => tags.join('\n')).replace('/*APP*/', () => app.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--'))
  .replace('/*LANGS*/', () => JSON.stringify(LANGS)).replace('/*SOURCE*/', () => JSON.stringify(JSON.parse(read('package.json')).repository.url))
writeFileSync(new URL(OUT, import.meta.url), html)
for (const [id, a, b] of report) console.log(id.padEnd(16), (a / 1024).toFixed(0).padStart(7), 'KB ->', (b / 1024).toFixed(0).padStart(6), 'KB in the page')
console.log(`${OUT}  ${(Buffer.byteLength(html) / 1048576).toFixed(1)} MB, ${html.split('\n').length} lines`)
