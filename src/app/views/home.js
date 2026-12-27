import { h, clear, icon, ibtn, btn, pickFiles, fmtSize, plural, dialog } from '../lib.js'
import { desk, addFiles, removeFile, ACCEPT, thumb, bitmap, lazy } from '../files.js'
import { TOOLS, CATS, suits } from '../tools.js'

export function fileFace(rec, w = 108) {
  if (rec.broken) return h('div', { class: 'face broken' }, icon('alert', 26), h('span', {}, 'Damaged'))
  if (rec.kind === 'pdf') return thumb(rec, 0, w)
  if (rec.kind === 'image') { const c = h('canvas', { class: 'pg' }); c.width = 4; c.height = 5; lazy(c, async () => { try { const b = await bitmap(rec.blob), k = Math.min(1, w * 2 / b.width); c.width = b.width * k; c.height = b.height * k; c.getContext('2d').drawImage(b, 0, 0, c.width, c.height) } catch { /* shown blank */ } }); return c }
  return h('div', { class: 'face' }, icon('fileText', 26), h('span', {}, rec.name.split('.').pop().toUpperCase()))
}
export const fileNote = rec => [rec.info && plural(rec.info.pages, 'page'), fmtSize(rec.size), rec.info?.encrypted && 'locked'].filter(Boolean).join(' · ')

export function home(root) {
  root.className = 'home'
  const mat = h('section', { class: 'mat desk', 'aria-label': 'Your files' }), list = h('div', { class: 'tools' })
  root.append(mat, list, h('footer', { class: 'foot' }, h('span', {}, 'Your files stay on this device.'), h('button', { type: 'button', onclick: about }, 'About and licences')))
  let query = ''
  const choose = async () => addFiles(await pickFiles(ACCEPT))
  const paint = () => {
    clear(mat)
    if (!desk.files.length) {
      mat.classList.remove('has')
      mat.append(h('div', { class: 'drop' }, h('h1', {}, 'Put your files here'), h('p', {}, 'Drop a PDF, photo or document anywhere on this page, or paste one. Everything happens on this device.'), h('div', { class: 'row' }, btn('Choose files', choose, { kind: 'mark', icon: 'upload' }), btn('Scan with camera', () => window.$go('scan'), { kind: 'onmat', icon: 'camera' }))))
    } else {
      mat.classList.add('has')
      mat.append(h('div', { class: 'desk-head' }, h('h1', {}, plural(desk.files.length, 'file') + ' on the desk'), h('div', { class: 'row' }, btn('Add files', choose, { kind: 'onmat', icon: 'plus' }), btn('Clear', () => { for (const f of [...desk.files]) removeFile(f) }, { kind: 'onmat' }))),
        h('div', { class: 'cards' }, desk.files.map(f => h('figure', { class: 'card' }, h('button', { type: 'button', class: 'face-btn', title: 'Open ' + f.name, onclick: () => f.broken ? window.$go('repair') : window.$go('edit', { file: f }) }, fileFace(f)), ibtn('x', 'Take off the desk', () => removeFile(f), { size: 16, class: 'drop-x' }), h('figcaption', {}, h('b', { title: f.name }, f.name), h('span', {}, fileNote(f)))))))
    }
    paintTools()
  }
  const paintTools = () => {
    clear(list)
    const q = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
    const hit = t => q.every(w => (t.name + ' ' + t.desc + ' ' + t.words).toLowerCase().includes(w))
    let n = 0
    for (const [cat, title] of CATS) {
      const set = TOOLS.filter(t => t.cat === cat && hit(t))
      if (!set.length) continue
      n += set.length
      list.append(h('section', {}, h('h2', {}, title), h('div', { class: 'set' }, set.map(t => h('a', { href: '#/' + t.id, class: 'tool' + (suits(t, desk.files) ? '' : ' off') }, icon(t.icon, 22), h('span', {}, h('b', {}, t.name), h('small', {}, t.desc)))))))
    }
    if (!n) list.append(h('p', { class: 'none' }, `No tool matches "${query}". Try a word like "merge", "scan" or "password".`))
  }
  const find = e => { query = e.detail; paintTools() }
  addEventListener('find', find); desk.subs.add(paint); paint()
  return () => { removeEventListener('find', find); desk.subs.delete(paint) }
}
const PARTS = [['MuPDF', 'PDF engine, by Artifex', 'AGPL-3.0'], ['Tesseract', 'text recognition', 'Apache-2.0'], ['ZXing-C++', 'barcodes', 'Apache-2.0'], ['fflate', 'zip files', 'MIT'], ['Lucide', 'icons', 'ISC'], ['Noto Sans, Archivo, Caveat, Great Vibes', 'fonts', 'OFL-1.1'], ['DejaVu Sans', 'symbols', 'Bitstream Vera']]
const about = () => dialog({ title: 'About this app', body: [
  h('p', {}, 'One file, no installation, no account. The page forbids itself from using the network, so files you open cannot leave this device. Save a copy of the file and it keeps working without internet.'),
  h('p', {}, 'Signatures and preferences are kept in this browser only. Clearing site data removes them.'),
  h('ul', { class: 'lic' }, PARTS.map(([n, d, l]) => h('li', {}, h('span', {}, h('b', {}, n), ', ' + d), h('small', {}, l)))),
  h('p', { class: 'note' }, 'Because it contains MuPDF, this app is shared under the GNU Affero General Public License, version 3, without any warranty. Source code: ' + window.$source),
] })
