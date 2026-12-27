// The standard screen: files on the left, choices and the action on the right, results in place.
import { h, clear, add, icon, ibtn, btn, form, pickFiles, download, fmtSize, plural, fail, toast, stem, dialog } from '../lib.js'
import { desk, addFiles, removeFile, changed, asPdf, recFromResult, ACCEPT, drawPage } from '../files.js'
import { usable } from '../tools.js'
import { fileFace, fileNote } from './home.js'
import { zipSync } from 'fflate'

export const head = (tool, ...extra) => h('div', { class: 'head' }, h('a', { href: '#', class: 'ibtn', title: 'All tools', 'aria-label': 'All tools' }, icon('back')), h('div', { class: 'head-t' }, h('h1', {}, tool.name), h('p', {}, tool.desc)), h('div', { class: 'row head-x' }, extra))

/** Runs a job with a progress bar and a stop button inside `box`. */
export async function working(box, label, job) {
  const ac = new AbortController(), barEl = h('progress', { max: 1 }), text = h('span', {}, label), pane = h('div', { class: 'busy', role: 'status' }, text, barEl, btn('Stop', () => { ac.abort(); text.textContent = 'Stopping' }, { kind: 'quiet' }))
  box.append(pane)
  try { return await job({ signal: ac.signal, onProgress: (d, t, l) => { if (t > 1 || d) barEl.value = Math.min(1, d / (t || 1)); else barEl.removeAttribute('value'); text.textContent = l || (t > 1 ? `${label} · ${Math.min(Math.ceil(d), t)} of ${t}` : label) } }) } finally { pane.remove() }
}
export function saveAll(files, name) {
  if (files.length === 1) return download(files[0])
  const seen = {}, map = {}
  for (const f of files) { let n = f.name; if (seen[n]) { const i = n.lastIndexOf('.'); n = `${n.slice(0, i)} (${seen[f.name]})${n.slice(i)}` } seen[f.name] = (seen[f.name] || 0) + 1; map[n] = [f.bytes, { level: /pdf|png|jpe?g|webp|zip|office/.test(f.type) ? 0 : 6 }] }
  download({ name: name + '.zip', type: 'application/zip', bytes: zipSync(map) })
}
/** What came out: save it, look at it, or carry on with another tool. */
export function results({ files, note, text }, { again, name } = {}) {
  const total = files.reduce((a, f) => a + f.bytes.length, 0), pdfs = files.filter(f => f.type === 'application/pdf')
  const carry = async () => { const recs = []; for (const f of files.filter(f => f.type === 'application/pdf' || /^image\/(png|jpeg|webp)/.test(f.type)).slice(0, 200)) recs.push(await recFromResult(f)); desk.files = recs; changed(); window.$go('') }
  const face = h('div', { class: 'out-face' })
  if (pdfs[0]) recFromResult(pdfs[0]).then(r => { face.append(fileFace(r, 150)); face.onclick = () => window.$go('edit', { file: r }) }).catch(() => {})
  else if (/^image\/(png|jpeg|webp|svg)/.test(files[0]?.type)) face.append(h('img', { src: URL.createObjectURL(new Blob([files[0].bytes], { type: files[0].type })), alt: '' }))
  return h('div', { class: 'out' }, h('h2', {}, icon('check', 20), files.length === 1 ? 'Done' : plural(files.length, 'file') + ' ready'), note && h('p', { class: 'note' }, note), face,
    h('ul', { class: 'out-list' }, files.slice(0, 60).map(f => h('li', {}, h('span', { title: f.name }, f.name), h('small', {}, fmtSize(f.bytes.length)), files.length > 1 && ibtn('download', 'Save ' + f.name, () => download(f), { size: 18 }))), files.length > 60 && h('li', {}, h('small', {}, `and ${files.length - 60} more in the zip`))),
    btn(files.length === 1 ? `Save ${files[0].name.split('.').pop().toUpperCase()} (${fmtSize(total)})` : `Save all as zip (${fmtSize(total)})`, () => saveAll(files, name || stem(files[0].name)), { kind: 'primary wide', icon: 'download' }),
    text && h('div', { class: 'out-text' }, h('textarea', { class: 'in', rows: 10, value: text, readOnly: true, 'aria-label': 'Text found' }), btn('Copy text', async () => { try { await navigator.clipboard.writeText(text) } catch { const t = document.querySelector('.out-text textarea'); t.select(); document.execCommand('copy') } toast('Copied.') }, { icon: 'copy' })),
    h('div', { class: 'row' }, pdfs[0] && btn('View', async () => window.$go('edit', { file: await recFromResult(pdfs[0]) }), { icon: 'eye' }), files.some(f => f.type === 'application/pdf' || f.type.startsWith('image/')) && btn('Use in another tool', () => carry().catch(fail), { icon: 'layers' }), again && btn('Change options', again, { icon: 'undo' })))
}
export const resultDialog = (r, o = {}) => { const d = dialog({ title: 'Your file is ready', body: results(r, o) }); addEventListener('popstate', () => d.close(), { once: true }); return d }

export function toolView(root, tool) {
  root.className = 'work'
  const state = {}, mine = () => desk.files.filter(f => usable(tool, f)), none = tool.input === 'none'
  const mat = !none && h('section', { class: 'mat pane', 'aria-label': 'Files for this tool' }), side = h('section', { class: 'side' })
  root.append(head(tool), h('div', { class: 'split' + (none ? ' solo' : '') + (tool.wide ? ' wide' : '') }, mat, side))
  const accept = tool.input === 'image' ? 'image/*' : tool.input === 'raw' ? '.pdf' : ACCEPT
  const choose = async () => addFiles(await pickFiles(accept, true))
  let shown = null, busy = false, peek = 0, dragged = null
  const move = (a, b) => { const l = desk.files, i = l.indexOf(a), j = l.indexOf(b); if (i < 0 || j < 0 || i === j) return; l.splice(i, 1); l.splice(j, 0, a); changed() }
  const paintFiles = () => {
    if (none) return
    clear(mat)
    const files = mine()
    if (!files.length) { mat.append(h('div', { class: 'drop' }, h('h2', {}, tool.input === 'image' ? 'Add your pictures' : tool.input === 'doc' ? 'Add your documents' : tool.input === 'pdfs' ? 'Add two or more files' : 'Add a file'), h('p', {}, tool.input === 'pdf' || tool.input === 'pdfs' ? 'Drop it here. Photos and Office files work too.' : tool.input === 'doc' ? 'Word, Excel, PowerPoint, EPUB, HTML, Markdown, CSV or text.' : 'Drop them here.'), btn('Choose files', choose, { kind: 'mark', icon: 'upload' }))); return }
    mat.append(h('div', { class: 'desk-head' }, h('h2', {}, plural(files.length, 'file')), btn('Add files', choose, { kind: 'onmat', icon: 'plus' })))
    if (tool.preview && shown) mat.append(shown)
    mat.append(h('div', { class: 'cards' }, files.map((f, i) => {
      const c = h('figure', { class: 'card', draggable: !!tool.order && files.length > 1 }, h('div', { class: 'face-btn' }, fileFace(f)), tool.order && files.length > 1 && h('i', { class: 'num' }, i + 1), ibtn('x', 'Remove', () => removeFile(f), { size: 16, class: 'drop-x' }), h('figcaption', {}, h('b', { title: f.name }, f.name), h('span', {}, fileNote(f))),
        tool.order && files.length > 1 && h('div', { class: 'nudge' }, ibtn('left', 'Move earlier', () => move(f, files[i - 1]), { size: 16, disabled: !i }), ibtn('right', 'Move later', () => move(f, files[i + 1]), { size: 16, disabled: i === files.length - 1 })))
      if (tool.order) { c.addEventListener('dragstart', e => { dragged = f; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', f.name); c.classList.add('lift') }); c.addEventListener('dragend', () => { dragged = null; c.classList.remove('lift') }); c.addEventListener('dragover', e => { if (dragged) { e.preventDefault(); c.classList.add('over') } }); c.addEventListener('dragleave', () => c.classList.remove('over')); c.addEventListener('drop', e => { if (dragged) { e.preventDefault(); e.stopPropagation(); move(dragged, f) } }) }
      return c
    })))
    if (tool.order && files.length > 1) mat.append(h('p', { class: 'hint' }, 'Drag to change the order.'))
  }
  const run = async () => {
    if (busy) return
    const files = mine()
    if (!none && !files.length) return toast('Add a file first.', 'bad')
    if (tool.min && files.length < tool.min) return toast(`Add at least ${tool.min} files.`, 'bad')
    busy = true; side.classList.add('on')
    try {
      const r = await working(side, tool.action, ctx => tool.run(files, { ...state }, ctx))
      clear(side).append(results(r, { again: paintSide, name: files[0] && stem(files[0].name) }))
      side.scrollIntoView({ block: 'nearest' })
    } catch (e) { fail(e) } finally { busy = false; side.classList.remove('on') }
  }
  let timer
  const look = () => { // live preview for watermark and page numbers
    if (!tool.preview) return
    clearTimeout(timer); timer = setTimeout(async () => {
      const f = mine()[0]; if (!f) { shown = null; return }
      const n = ++peek
      try {
        const p = await asPdf(f), one = await tool.run([f], { ...state, pages: state.pages || '1' }, { onProgress() {}, signal: new AbortController().signal }), first = await recFromResult(one.files[0])
        if (n !== peek) return
        const c = shown?.querySelector('canvas') || h('canvas', { class: 'pg' })
        let page = 0
        try { page = parseInt(/\d+/.exec(state.pages || '1')?.[0] || 1) - 1 } catch { /* first page */ }
        await drawPage(first, Math.min(page, p.info.pages - 1), c, 760); removeFile(first)
        if (!shown) { shown = h('div', { class: 'peek' }, c); paintFiles() }
      } catch { /* shown when they press the button */ }
    }, 260)
  }
  function paintSide() {
    clear(side)
    side.append(form(tool.options, state, look))
    if (state.$about) side.prepend(h('p', { class: 'note' }, state.$about))
    add(side, [tool.note && h('p', { class: 'note' }, tool.note), btn(tool.action, run, { kind: 'primary wide', icon: tool.icon })])
  }
  const refresh = async () => {
    paintFiles(); look()
    if (tool.load) { const f = mine()[0]; if (f && f !== state.$file) { state.$file = f; try { Object.assign(state, await tool.load(await asPdf(f))); paintSide() } catch (e) { fail(e) } } }
  }
  desk.subs.add(refresh); paintSide(); refresh()
  return () => { desk.subs.delete(refresh); peek = -1; clearTimeout(timer) }
}
