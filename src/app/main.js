import { h, clear, icon, ibtn, prefs, fail, confirmBox } from './lib.js'
import { addFiles } from './files.js'
import { toolById } from './tools.js'
import { home } from './views/home.js'
import { toolView } from './views/tool.js'
import { organize } from './views/organize.js'
import { editor } from './views/editor.js'
import { crop } from './views/crop.js'
import { scanner } from './views/scanner.js'
import { compare } from './views/compare.js'
import { codes } from './views/codes.js'
import { bookmarks, attachments } from './views/lists.js'

const VIEWS = { organize, editor, crop, scanner, compare, codes, bookmarks, attachments }
const app = document.getElementById('app'), main = h('main', { id: 'main' })
let leave = null, current = null

const theme = v => { if (v) document.documentElement.dataset.theme = v; else delete document.documentElement.dataset.theme }
theme(prefs.get('theme', ''))
const isDark = () => document.documentElement.dataset.theme ? document.documentElement.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches
const themeBtn = ibtn(isDark() ? 'sun' : 'moon', 'Switch between light and dark', () => { const v = isDark() ? 'light' : 'dark'; theme(v); prefs.set('theme', v); clear(themeBtn).append(icon(v === 'dark' ? 'sun' : 'moon')) })

const search = h('input', { type: 'search', placeholder: 'Find a tool', 'aria-label': 'Find a tool', class: 'find', oninput: () => { if (current !== 'home') go(''); dispatchEvent(new CustomEvent('find', { detail: search.value })) }, onkeydown: e => { if (e.key === 'Enter') document.querySelector('.tools a.tool')?.click(); if (e.key === 'Escape') { search.value = ''; search.dispatchEvent(new Event('input')); search.blur() } } })
const bar = h('header', { class: 'bar' },
  h('a', { href: '#', class: 'brand', 'aria-label': 'All-in-One PDF and Scanner, home' }, logo(), h('span', {}, 'All-in-One PDF ', h('span', { class: 'amp' }, '& Scanner'))),
  h('label', { class: 'findbox' }, icon('search', 18), search, h('kbd', {}, '/')),
  h('span', { class: 'offline', title: 'This page is blocked from making network requests. Your files stay on this device.' }, icon('offline', 16), 'Works offline'), themeBtn)
app.replaceChildren(bar, main)

function logo() {
  const t = document.createElement('template')
  t.innerHTML = '<svg viewBox="0 0 28 28" width="28" height="28" aria-hidden="true"><path d="M7 2.5h9.5L22 8v17.5H7z" fill="var(--sheet)" stroke="var(--logo)" stroke-width="1.8" stroke-linejoin="round"/><path d="M16 2.8V8.5h5.6" fill="none" stroke="var(--logo)" stroke-width="1.8" stroke-linejoin="round"/><path d="M2 16.5h24" stroke="var(--mark)" stroke-width="3" stroke-linecap="round"/></svg>'
  return t.content.firstChild
}

export function go(id, params) { history.pushState({ params }, '', id ? '#/' + id : location.pathname.length ? '#' : '#'); route(params) }
window.$go = go
function route(params) {
  const id = location.hash.replace(/^#\/?/, ''), tool = toolById(id)
  try { leave?.() } catch (e) { console.error(e) }
  leave = null
  document.querySelector('.menu')?.remove()
  document.querySelectorAll('dialog[open]').forEach(d => d.dispatchEvent(new Event('cancel')))
  clear(main); main.className = ''
  scrollTo(0, 0)
  if (!tool) { current = 'home'; document.title = 'All-in-One PDF & Scanner'; leave = home(main); if (search.value) dispatchEvent(new CustomEvent('find', { detail: search.value })); return }
  current = id; document.title = tool.name + ' · All-in-One PDF & Scanner'
  search.value = ''
  const p = { ...(tool.params || {}), ...(params || {}) }
  leave = (tool.view ? VIEWS[tool.view] : toolView)(main, tool, p) || null
}
addEventListener('popstate', e => route(e.state?.params))
addEventListener('hashchange', () => { const id = location.hash.replace(/^#\/?/, '') || 'home'; if (id !== current && !(id === '' && current === 'home')) route() })

// Leaving a screen with unsaved work asks first.
document.addEventListener('click', async e => {
  const a = e.target.closest?.('a[href^="#"]'), open = document.querySelector('[data-dirty]')
  if (!a || !open) return
  e.preventDefault(); e.stopPropagation()
  if (await confirmBox({ title: 'Leave without saving?', message: 'What you did on this screen has not been saved and will be lost.', ok: 'Leave' })) { open.removeAttribute('data-dirty'); go(a.getAttribute('href').replace(/^#\/?/, '')) }
}, true)

/* dropping files works on every screen */
const veil = h('div', { class: 'veil', hidden: true }, h('p', {}, 'Drop to add these files'))
document.body.append(veil)
let depth = 0
const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files')
addEventListener('dragenter', e => { if (hasFiles(e)) { depth++; veil.hidden = false } })
addEventListener('dragleave', e => { if (hasFiles(e) && --depth <= 0) { depth = 0; veil.hidden = true } })
addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault() })
addEventListener('drop', async e => { if (!hasFiles(e)) return; e.preventDefault(); depth = 0; veil.hidden = true; take([...e.dataTransfer.files]) })
addEventListener('paste', e => { if (/INPUT|TEXTAREA/.test(e.target.tagName) || e.target.isContentEditable) return; const f = [...(e.clipboardData?.files || [])]; if (f.length) { e.preventDefault(); take(f) } })
function take(files) { if (!files.length) return; const ev = new CustomEvent('files', { detail: files, cancelable: true }); if (dispatchEvent(ev)) addFiles(files).catch(fail) }
addEventListener('keydown', e => { if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(e.target.tagName) && !e.target.isContentEditable) { e.preventDefault(); search.focus() } })
addEventListener('beforeunload', e => { if (document.querySelector('[data-dirty]')) { e.preventDefault(); e.returnValue = '' } })
addEventListener('unhandledrejection', e => { if (e.reason?.code !== 'stopped') console.error(e.reason) })

if (!('DecompressionStream' in window) || typeof WebAssembly !== 'object') main.append(h('div', { class: 'empty' }, h('h1', {}, 'This browser is too old for the app'), h('p', {}, 'Use Chrome or Edge 110, Firefox 114, Safari 16.4, or anything newer.')))
else route()
