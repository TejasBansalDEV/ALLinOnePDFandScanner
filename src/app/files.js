// The desk: files the user has opened, and conversions between kinds of file.
import { engine } from './engine.js'
import { ask, ext, stem, uid, toast, fail } from './lib.js'
import { docxToHtml, xlsxToHtml, csvToHtml, pptxToPages, htmlText } from '../office/import.js'

const IMAGE = new Set(['jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp', 'avif', 'svg', 'heic', 'heif', 'ico', 'jfif'])
const DOCS = new Set(['docx', 'docm', 'xlsx', 'xlsm', 'csv', 'tsv', 'pptx', 'pptm', 'epub', 'mobi', 'fb2', 'xps', 'oxps', 'cbz', 'html', 'htm', 'xhtml', 'txt', 'text', 'log', 'md', 'markdown', 'tif', 'tiff', 'jp2', 'jpx', 'json', 'xml'])
export const ACCEPT = '.pdf,image/*,' + [...DOCS].map(e => '.' + e).join(',')
export const desk = { files: [], subs: new Set() }
export const changed = () => { for (const f of desk.subs) f() }

const kindOf = async f => {
  const head = new TextDecoder('latin1').decode(await f.slice(0, 1024).arrayBuffer()), e = ext(f.name)
  if (head.includes('%PDF-') || e === 'pdf') return 'pdf'
  if (/\.(doc|xls|ppt)$/i.test(f.name)) throw new Error(`"${f.name}" is in the old Office format. Open it in Office and save it as .${e}x, then add it again.`)
  if (IMAGE.has(e) || (f.type.startsWith('image/') && !DOCS.has(e))) return 'image'
  if (DOCS.has(e)) return 'doc'
  throw new Error(`"${f.name}" is not a type this app can open. It reads PDF, Word, Excel, PowerPoint, EPUB, HTML, text and pictures.`)
}
/** Passwords typed since the app was opened, so nobody is asked twice. Never stored. */
export const passwords = new Set()
/** Makes sure the engine has this PDF loaded, asking for a password when needed. */
export async function load(rec) {
  if (rec.gen === engine.gen && engine.up) return rec
  const tries = [...passwords]
  let typed = false
  for (;;) {
    try {
      const bytes = new Uint8Array(await rec.blob.arrayBuffer())
      rec.info = await engine.call('open', { id: rec.id, bytes, name: rec.name, password: rec.password }, { transfer: [bytes.buffer] })
      rec.gen = engine.gen
      if (rec.password) passwords.add(rec.password)
      return rec
    } catch (e) {
      if (e.code !== 'password') throw e
      if (!typed && tries.length) { rec.password = tries.pop(); continue }
      const p = await ask({ title: 'This PDF is locked', message: typed ? 'That password did not work. Try again.' : `"${rec.name}" needs its password to open.`, label: 'Password', type: 'password', ok: 'Unlock' })
      if (p == null) throw Object.assign(new Error('Stopped.'), { code: 'stopped' })
      rec.password = p; typed = true
    }
  }
}
export async function makeRec(file) {
  const kind = await kindOf(file), rec = { id: uid(), name: file.name, size: file.size, blob: file, kind }
  if (kind === 'pdf') try { await load(rec) } catch (e) { if (e.code !== 'unreadable') throw e; rec.broken = e.message }
  return rec
}
export async function addFiles(list, { silent } = {}) {
  const out = []
  for (const f of list) {
    try { const r = await makeRec(f); out.push(r); if (!silent) { desk.files.push(r); changed() } if (r.broken) toast(`"${f.name}" looks damaged. The Repair tool may bring it back.`, 'bad') } catch (e) { fail(e) }
  }
  return out
}
export const recFromResult = r => makeRec(new File([r.blob || r.bytes], r.name, { type: r.type }))
export function removeFile(rec) {
  desk.files = desk.files.filter(f => f !== rec)
  const drop = r => { if (r?.gen === engine.gen && engine.up) engine.call('close', { id: r.id }).catch(() => {}) }
  drop(rec); drop(rec.pdf); changed()
}

/* ---------- pictures ---------- */
export async function bitmap(blob) {
  try { return await createImageBitmap(blob, { imageOrientation: 'from-image' }) } catch { /* try an <img>, which also reads SVG */ }
  const url = URL.createObjectURL(blob)
  try {
    const im = new Image(); im.src = url; await im.decode()
    const w = im.naturalWidth || 1000, hh = im.naturalHeight || 1000, k = /svg/.test(blob.type) ? Math.max(1, 2000 / Math.max(w, hh)) : 1, c = new OffscreenCanvas(Math.round(w * k), Math.round(hh * k))
    c.getContext('2d').drawImage(im, 0, 0, c.width, c.height)
    return c.transferToImageBitmap()
  } catch { throw new Error(`This browser cannot read ${blob.name ? `"${blob.name}"` : 'this picture'}.${/hei[cf]/i.test((blob.name || '') + blob.type) ? ' HEIC photos open in Safari; elsewhere, export them as JPEG first.' : ''}`) } finally { URL.revokeObjectURL(url) }
}
export function pixels(bmp, max) {
  const k = max ? Math.min(1, max / Math.max(bmp.width, bmp.height)) : 1, w = Math.max(1, Math.round(bmp.width * k)), hh = Math.max(1, Math.round(bmp.height * k)), c = new OffscreenCanvas(w, hh), x = c.getContext('2d', { willReadFrequently: true })
  x.fillStyle = '#fff'; x.fillRect(0, 0, w, hh); x.imageSmoothingQuality = 'high'; x.drawImage(bmp, 0, 0, w, hh)
  return { data: x.getImageData(0, 0, w, hh).data, w, h: hh }
}
export async function encode(data, w, hh, type = 'image/jpeg', q = 0.88) {
  const c = new OffscreenCanvas(w, hh); c.getContext('2d').putImageData(new ImageData(data, w, hh), 0, 0)
  return new Uint8Array(await (await c.convertToBlob({ type, quality: q })).arrayBuffer())
}
/** JPEG and PNG pass through untouched; anything else is decoded by the browser first. */
export async function imageBytes(blob) {
  const b = new Uint8Array(await blob.arrayBuffer())
  if ((b[0] === 0xff && b[1] === 0xd8) || (b[0] === 0x89 && b[1] === 0x50)) return b
  const bmp = await bitmap(blob), c = new OffscreenCanvas(bmp.width, bmp.height), x = c.getContext('2d')
  x.drawImage(bmp, 0, 0)
  const px = x.getImageData(0, 0, c.width, c.height).data
  let clear = false
  for (let i = 3; i < px.length; i += 4 * 97) if (px[i] < 250) { clear = true; break }
  return new Uint8Array(await (await c.convertToBlob(clear ? { type: 'image/png' } : { type: 'image/jpeg', quality: 0.93 })).arrayBuffer())
}

/* ---------- anything to PDF ---------- */
const PAGE_CSS = 'body{font-family:sans-serif;font-size:11pt;line-height:1.35}h1{font-size:20pt}h2{font-size:15pt}h3{font-size:12.5pt}pre,code{font-family:monospace;font-size:9.5pt}pre{background-color:#f3f3f3;padding:6pt}td,th{border:0.7pt solid #aaa;padding:2pt 5pt}table{border-collapse:collapse}blockquote{margin-left:14pt;color:#555}'
export async function convertToPdf(rec, opt = {}, ctx = {}) {
  const e = ext(rec.name), name = stem(rec.name) + '.pdf', o = { onProgress: ctx.onProgress, signal: ctx.signal }, html = d => engine.call('htmlToPdf', { ...d, ...(opt.size ? { size: opt.size } : {}), name }, o)
  if (rec.kind === 'image') return engine.call('imagesToPdf', { images: [{ bytes: await imageBytes(rec.blob) }], name, page: opt.size || 'fit' }, o)
  const bytes = new Uint8Array(await rec.blob.arrayBuffer())
  if (e === 'docx' || e === 'docm') return html(docxToHtml(bytes))
  if (e === 'xlsx' || e === 'xlsm') return html(xlsxToHtml(bytes))
  if (e === 'csv' || e === 'tsv') return html(csvToHtml(new TextDecoder().decode(bytes)))
  if (e === 'pptx' || e === 'pptm') { const { pages, assets } = pptxToPages(bytes); return engine.call('drawDocument', { pages, assets, name }, o) }
  if (['txt', 'text', 'log', 'json', 'xml'].includes(e)) return html({ parts: [textHtml(new TextDecoder().decode(bytes))], css: 'body{font-family:monospace;font-size:9.5pt;line-height:1.3}p{margin:0}' })
  if (['html', 'htm', 'xhtml'].includes(e)) return html({ parts: [cleanHtml(new TextDecoder().decode(bytes))], css: PAGE_CSS })
  if (e === 'md' || e === 'markdown') return html({ parts: [markdown(new TextDecoder().decode(bytes))], css: PAGE_CSS })
  return engine.call('docToPdf', { bytes, name: rec.name, size: opt.size, fontSize: opt.fontSize }, o)
}
export const textHtml = s => s.replace(/\r\n?/g, '\n').split('\n').map(l => `<p>${htmlText(l.replace(/\t/g, '    ')).replace(/ {2}/g, ' \u00a0').replace(/^ /, '\u00a0') || '\u00a0'}</p>`).join('')
function cleanHtml(s) {
  const d = new DOMParser().parseFromString(s, 'text/html')
  d.querySelectorAll('script,style,noscript,iframe,template,link,meta').forEach(n => n.remove())
  d.querySelectorAll('img').forEach(n => { if (!/^data:image\/(png|jpe?g|gif|bmp)/i.test(n.getAttribute('src') || '')) n.replaceWith(d.createTextNode(n.alt || '')) })
  const w = d.createTreeWalker(d.body, NodeFilter.SHOW_TEXT), nodes = []
  while (w.nextNode()) nodes.push(w.currentNode)
  for (const n of nodes) { const t = document.createElement('template'); t.innerHTML = htmlText(n.data); if (t.content.childElementCount) n.replaceWith(d.importNode(t.content, true)) }
  return new XMLSerializer().serializeToString(d.body).replace(/^<body[^>]*>|<\/body>$/g, '')
}
export function markdown(src) {
  const inl = s => { const code = []; s = s.replace(/`([^`]+)`/g, (_, c) => { code.push(c); return `\u0002${code.length - 1}\u0002` }); s = htmlText(s).replace(/\[([^\]]+)\]\((https?:[^)\s]+|mailto:[^)\s]+)\)/g, '<a href="$2">$1</a>').replace(/\*\*\*(.+?)\*\*\*/g, '<b><i>$1</i></b>').replace(/\*\*(.+?)\*\*|__(.+?)__/g, (_, a, b) => `<b>${a || b}</b>`).replace(/(^|[^\w*])[*_](?!\s)(.+?)[*_](?!\w)/g, '$1<i>$2</i>').replace(/~~(.+?)~~/g, '<s>$1</s>'); return s.replace(/\u0002(\d+)\u0002/g, (_, i) => `<code>${htmlText(code[i])}</code>`) }
  const out = [], lines = src.replace(/\r\n?/g, '\n').split('\n')
  let list = [], para = []
  const flush = () => { if (para.length) out.push(`<p>${para.map(inl).join('<br/>')}</p>`); para = []; while (list.length) out.push(`</${list.pop().t}>`) }
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i], m = /^(#{1,6})\s+(.*?)\s*#*$/.exec(l), li = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(l)
    if (/^\s*(```|~~~)/.test(l)) { flush(); const b = []; while (++i < lines.length && !/^\s*(```|~~~)/.test(lines[i])) b.push(lines[i]); out.push(`<pre>${htmlText(b.join('\n'))}</pre>`) }
    else if (m) { flush(); out.push(`<h${m[1].length}>${inl(m[2])}</h${m[1].length}>`) }
    else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { flush(); out.push('<hr/>') }
    else if (/^\s*\|.*\|\s*$/.test(l) && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1] || '')) { flush(); const cells = r => r.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(c => inl(c.trim().replace(/\\\|/g, '|'))); out.push(`<table><tr>${cells(l).map(c => `<th>${c}</th>`).join('')}</tr>`); i++; while (/^\s*\|.*\|\s*$/.test(lines[i + 1] || '')) out.push(`<tr>${cells(lines[++i]).map(c => `<td>${c}</td>`).join('')}</tr>`); out.push('</table>') }
    else if (li) {
      if (para.length) { out.push(`<p>${para.map(inl).join('<br/>')}</p>`); para = [] }
      const d = li[1].length, t = /\d/.test(li[2]) ? 'ol' : 'ul'
      while (list.length && list[list.length - 1].d > d) out.push(`</${list.pop().t}>`)
      if (!list.length || list[list.length - 1].d < d) { list.push({ d, t }); out.push(`<${t}>`) }
      out.push(`<li>${inl(li[3].replace(/^\[ \]\s/, '☐ ').replace(/^\[x\]\s/i, '☑ '))}</li>`)
    } else if (/^\s*>/.test(l)) { flush(); const b = [l.replace(/^\s*>\s?/, '')]; while (/^\s*>/.test(lines[i + 1] || '')) b.push(lines[++i].replace(/^\s*>\s?/, '')); out.push(`<blockquote>${b.map(inl).join('<br/>')}</blockquote>`) }
    else if (!l.trim()) flush(); else { if (list.length) { while (list.length) out.push(`</${list.pop().t}>`) } para.push(l) }
  }
  flush()
  return out.join('\n')
}
export { PAGE_CSS }
/** Every PDF tool accepts any file: other kinds are turned into a PDF first, once. */
export async function asPdf(rec, ctx) {
  if (rec.kind === 'pdf') { if (rec.broken) throw new Error(`"${rec.name}" is damaged. Run it through Repair first.`); return load(rec) }
  if (!rec.pdf) { ctx?.onProgress?.(0, 1, `Turning ${rec.name} into a PDF`); const r = await convertToPdf(rec, {}, ctx); rec.pdf = await recFromResult(r.files[0]) }
  return load(rec.pdf)
}

/* ---------- page pictures ---------- */
export async function drawPage(rec, page, canvas, width, rotate = 0, extra = {}) {
  await load(rec)
  const r = await engine.call('render', { id: rec.id, page, width: Math.round(width), rotate, ...extra })
  canvas.width = r.w; canvas.height = r.h
  canvas.getContext('2d').putImageData(new ImageData(r.data, r.w, r.h), 0, 0)
  return r
}
const seen = new IntersectionObserver(list => { for (const e of list) if (e.isIntersecting) { seen.unobserve(e.target); e.target.$draw?.() } }, { rootMargin: '300px' })
export function lazy(el, draw) { el.$draw = draw; seen.observe(el) }
export function thumb(rec, page, width = 150, rotate = 0) {
  const c = document.createElement('canvas'), dpr = Math.min(2, devicePixelRatio || 1)
  c.className = 'pg'
  const s = rec.info?.sizes?.[page] || [595, 842], turn = rotate % 180 !== 0, [w, hh] = turn ? [s[1], s[0]] : s
  c.style.aspectRatio = `${w} / ${hh}`; c.width = 10; c.height = Math.max(1, Math.round(10 * hh / w))
  lazy(c, () => drawPage(rec, page, c, width * dpr, rotate).catch(() => {}))
  return c
}
