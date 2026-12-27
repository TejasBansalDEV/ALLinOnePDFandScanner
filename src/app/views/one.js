// Shared by screens that work on a single PDF: picks the file, and offers a chooser when there are several.
import { h, clear, btn, pickFiles, fail, icon } from '../lib.js'
import { desk, addFiles, asPdf, ACCEPT } from '../files.js'

export function oneFile(root, tool, params, start) {
  root.className = 'full'
  let stop = null, cur = null, dead = false
  const slot = h('div', { class: 'strip' }), title = h('h1', {}, tool.name), pick = h('select', { class: 'in', style: { width: 'auto', maxWidth: '240px' }, 'aria-label': 'File', onchange: () => show(desk.files.filter(f => !f.broken)[pick.selectedIndex]) }), right = h('div', { class: 'row head-x' })
  const headEl = h('div', { class: 'head' }, h('a', { href: '#', class: 'ibtn', title: 'All tools', 'aria-label': 'All tools' }, icon('back')), title, pick, slot, right), body = h('div', { style: { display: 'contents' } })
  root.append(headEl, body)
  const list = () => desk.files.filter(f => !f.broken)
  const opts = () => { const l = list(); pick.hidden = l.length < 2 || (cur && !l.includes(cur)); pick.replaceChildren(...l.map(f => h('option', { selected: f === cur }, f.name))) }
  async function show(rec) {
    if (rec === cur) return
    try { stop?.() } catch (e) { console.error(e) }
    stop = null; cur = rec; clear(slot); clear(right); opts(); root.removeAttribute('data-dirty')
    clear(body).append(h('section', { class: 'mat scroll' }, h('div', { class: 'drop' }, h('p', {}, 'Opening ' + rec.name))))
    try { const pdf = await asPdf(rec); if (dead || cur !== rec) return; clear(body); stop = start({ body, slot, right, rec: pdf, name: rec.name, root }) || null } catch (e) { if (cur === rec) { cur = null; empty() } fail(e) }
  }
  const empty = () => { clear(body).append(h('section', { class: 'mat scroll' }, h('div', { class: 'drop' }, h('h2', {}, 'Open a file'), h('p', {}, 'A PDF, photo or Office document.'), btn('Choose a file', async () => { const r = await addFiles(await pickFiles(ACCEPT)); if (r[0]) show(r[0]) }, { kind: 'mark', icon: 'upload' })))); opts() }
  const sub = () => { opts(); if (!cur && list()[0]) show(list()[0]) }
  desk.subs.add(sub)
  const first = params.file || list()[0]
  if (first) show(first); else empty()
  return () => { dead = true; desk.subs.delete(sub); stop?.() }
}
