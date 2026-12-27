// Small DOM helpers, dialogs, toasts and formatting.
import { icons } from './icons.js'

export function h(tag, props, ...kids) {
  const el = tag === 'svg' ? null : document.createElement(tag)
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue
    if (k === 'class') el.className = v
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v)
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
    else if (k in el && !['list', 'form', 'width', 'height', 'type', 'role'].includes(k)) el[k] = v
    else el.setAttribute(k, v === true ? '' : v)
  }
  add(el, kids)
  return el
}
export function add(el, kids) { for (const k of [kids].flat(9)) if (k != null && k !== false) el.append(k); return el }
export const clear = el => { el.replaceChildren(); return el }
// Element.append() writes out false and null as words; `cond && node` arguments should simply vanish.
for (const k of ['append', 'prepend', 'replaceChildren']) { const own = Element.prototype[k]; Element.prototype[k] = function (...a) { return own.apply(this, a.flat(9).filter(x => x != null && x !== false && x !== true)) } }
export function icon(name, size = 20) {
  const t = document.createElement('template')
  t.innerHTML = icons[name] || icons.file
  const s = t.content.querySelector('svg')
  s.setAttribute('width', size); s.setAttribute('height', size); s.setAttribute('aria-hidden', 'true'); s.removeAttribute('class')
  return s
}
export const btn = (label, onclick, o = {}) => h('button', { type: 'button', class: 'btn ' + (o.kind || ''), onclick, disabled: o.disabled, title: o.title }, o.icon && icon(o.icon, 18), label && h('span', {}, label))
export const ibtn = (name, label, onclick, o = {}) => h('button', { type: 'button', class: 'ibtn ' + (o.class || ''), title: label, 'aria-label': label, onclick, disabled: o.disabled }, icon(name, o.size || 20))

export const fmtSize = n => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB' : (n / 1048576).toFixed(n < 10485760 ? 1 : 0) + ' MB'
export const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`
export const stem = n => n.replace(/\.[^.]+$/, '')
export const ext = n => (/\.([^.]+)$/.exec(n)?.[1] || '').toLowerCase()
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
export const sleep = ms => new Promise(r => setTimeout(r, ms))
export const uid = () => Math.random().toString(36).slice(2, 10)

export const prefs = {
  get(k, d) { try { const v = localStorage.getItem('aio.' + k); return v == null ? d : JSON.parse(v) } catch { return d } },
  set(k, v) { try { localStorage.setItem('aio.' + k, JSON.stringify(v)); return true } catch { return false } },
}

/** "1-3, 7, 10-" and words like odd, even, last. Returns zero-based indexes in the order written. */
export function parsePages(text, total) {
  const s = (text || '').trim().toLowerCase()
  if (!s || s === 'all') return Array.from({ length: total }, (_, i) => i)
  const out = []
  for (const part of s.split(/[,;\s]+(?![-\s])/).map(p => p.replace(/\s/g, '')).filter(Boolean)) {
    if (part === 'odd' || part === 'even') { for (let i = part === 'odd' ? 0 : 1; i < total; i += 2) out.push(i); continue }
    const m = /^(\d+|last)?(-)?(\d+|last)?$/.exec(part)
    if (!m || (!m[1] && !m[3])) throw new Error(`"${part}" is not a page or a range. Try something like 1-3, 7, 10-`)
    const n = v => v === 'last' ? total : +v, a = m[1] ? n(m[1]) : 1, b = m[2] ? (m[3] ? n(m[3]) : total) : a
    if (a < 1 || b < 1 || a > total) throw new Error(`Page ${a < 1 || a > total ? a : b} is outside this file, which has ${plural(total, 'page')}.`)
    const e = Math.min(b, total)
    if (a <= e) for (let i = a; i <= e; i++) out.push(i - 1); else for (let i = a; i >= e; i--) out.push(i - 1)
  }
  return out
}
export const describePages = list => { const a = [...list].sort((x, y) => x - y), out = []; for (let i = 0; i < a.length;) { let j = i; while (a[j + 1] === a[j] + 1) j++; out.push(i === j ? a[i] + 1 : `${a[i] + 1}-${a[j] + 1}`); i = j + 1 } return out.join(', ') }

/* ---------- toasts ---------- */
let tray
export function toast(message, kind = '') {
  tray ||= document.body.appendChild(h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' }))
  const t = h('div', { class: 'toast ' + kind }, kind === 'bad' && icon('alert', 18), h('span', {}, message), ibtn('x', 'Dismiss', () => t.remove(), { size: 16 }))
  tray.append(t)
  setTimeout(() => t.remove(), kind === 'bad' ? 9000 : 4500)
}
export const fail = e => { if (e?.code === 'stopped') return; console.error(e); toast(e?.message || 'Something went wrong.', 'bad') }

/* ---------- dialogs ---------- */
export function dialog({ title, body, actions, wide, onclose }) {
  const d = h('dialog', { class: 'dlg' + (wide ? ' wide' : '') })
  const close = v => { if (d.isConnected) { d.close(); d.remove(); onclose?.(v) } }
  add(d, [h('header', {}, h('h2', {}, title), ibtn('x', 'Close', () => close())), h('div', { class: 'dlg-body' }, body), actions && h('footer', {}, actions(close))])
  d.addEventListener('cancel', e => { e.preventDefault(); close() })
  d.addEventListener('mousedown', e => { if (e.target === d) close() })
  document.body.append(d); d.showModal()
  return { el: d, close }
}
export const ask = ({ title, message, label, type = 'text', value = '', ok = 'OK', multiline }) => new Promise(done => {
  let result = null
  const input = h(multiline ? 'textarea' : 'input', { ...(multiline ? { rows: 4 } : { type }), value, autocomplete: 'off', class: 'in' })
  const go = c => { result = input.value; c() }
  const d = dialog({ title, onclose: () => done(result), body: h('form', { onsubmit: e => { e.preventDefault(); go(d.close) } }, message && h('p', {}, message), h('label', { class: 'field' }, h('span', {}, label), input)), actions: c => [btn('Cancel', () => c()), btn(ok, () => go(c), { kind: 'primary' })] })
  input.focus(); input.select?.()
})
export const confirmBox = ({ title, message, ok = 'OK' }) => new Promise(done => { let r = false; dialog({ title, onclose: () => done(r), body: h('p', {}, message), actions: c => [btn('Cancel', () => c()), btn(ok, () => { r = true; c() }, { kind: 'primary' })] }) })

export function menu(anchor, items) {
  document.querySelector('.menu')?.remove()
  const m = h('div', { class: 'menu', role: 'menu' }, items.map(i => i === '-' ? h('hr') : h('button', { type: 'button', role: 'menuitem', onclick: () => { m.remove(); i.run() } }, i.icon && icon(i.icon, 18), h('span', {}, i.label))))
  document.body.append(m)
  const r = anchor.getBoundingClientRect(), w = m.offsetWidth, hh = m.offsetHeight
  m.style.left = clamp(r.left, 8, innerWidth - w - 8) + 'px'; m.style.top = (r.bottom + hh + 6 > innerHeight ? Math.max(8, r.top - hh - 4) : r.bottom + 4) + 'px'
  const off = e => { if (e.type === 'keydown' ? e.key === 'Escape' : !m.contains(e.target)) { m.remove(); removeEventListener('pointerdown', off, true); removeEventListener('keydown', off, true) } }
  setTimeout(() => { addEventListener('pointerdown', off, true); addEventListener('keydown', off, true) })
  m.querySelector('button')?.focus()
}

/* ---------- saving files ---------- */
export function download(file) {
  const url = URL.createObjectURL(file.blob || new Blob([file.bytes], { type: file.type })), a = h('a', { href: url, download: file.name })
  document.body.append(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}
export const pickFiles = (accept, multiple = true, capture) => new Promise(done => {
  const i = h('input', { type: 'file', multiple, style: { display: 'none' } })
  if (accept) i.accept = accept
  if (capture) i.setAttribute('capture', capture)
  i.onchange = () => { done([...i.files]); i.remove() }
  i.oncancel = () => { done([]); i.remove() }
  document.body.append(i); i.click()
})

/* ---------- form fields from a description ---------- */
export function form(fields, state, onchange) {
  const root = h('div', { class: 'form' }), rows = []
  const refresh = () => { for (const [f, el] of rows) el.hidden = !!f.when && !f.when(state) }
  const set = (k, v) => { state[k] = v; refresh(); onchange?.(k, v) }
  for (const f of fields) {
    if (f.default !== undefined && state[f.key] === undefined) state[f.key] = f.default
    const v = state[f.key], id = 'f' + uid()
    let input, row
    if (f.type === 'seg') {
      input = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': f.label }, f.options.map(([val, label]) => h('label', {}, h('input', { type: 'radio', name: id, checked: v === val, onchange: () => set(f.key, val) }), h('span', {}, label))))
      row = h('div', { class: 'field' }, h('span', {}, f.label), input)
    } else if (f.type === 'check') row = h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!v, onchange: e => set(f.key, e.target.checked) }), h('span', {}, f.label, f.hint && h('small', {}, f.hint)))
    else if (f.type === 'range') {
      const out = h('output', {}, (f.show || (x => x))(v))
      row = h('label', { class: 'field' }, h('span', {}, f.label, out), h('input', { type: 'range', min: f.min, max: f.max, step: f.step || 1, value: v, oninput: e => { out.textContent = (f.show || (x => x))(+e.target.value); set(f.key, +e.target.value) } }))
    } else if (f.type === 'file') {
      const nm = h('span', { class: 'file-name' }, 'No file chosen')
      row = h('div', { class: 'field' }, h('span', {}, f.label), h('div', { class: 'row' }, btn('Choose', async () => { const [x] = await pickFiles(f.accept, false); if (x) { nm.textContent = x.name; set(f.key, x) } }), nm))
    } else if (f.type === 'custom') row = f.render(state, set)
    else {
      input = f.type === 'select' ? h('select', { class: 'in', onchange: e => set(f.key, f.options[e.target.selectedIndex][0]) }, f.options.map(([val, label]) => h('option', { selected: v === val }, label)))
        : f.type === 'textarea' ? h('textarea', { class: 'in', rows: f.rows || 3, placeholder: f.placeholder || '', oninput: e => set(f.key, e.target.value) })
          : h('input', { class: 'in', type: f.type || 'text', placeholder: f.placeholder || '', min: f.min, max: f.max, step: f.step, autocomplete: f.type === 'password' ? 'new-password' : 'off', oninput: e => set(f.key, f.type === 'number' ? (e.target.value === '' ? f.default : +e.target.value) : e.target.value) })
      if (f.type !== 'select' && v != null) input.value = v
      row = h('label', { class: 'field' + (f.type === 'color' ? ' inline' : '') }, h('span', {}, f.label), input)
    }
    if (f.hint && f.type !== 'check') row.append(h('small', {}, f.hint))
    rows.push([f, row]); root.append(row)
  }
  refresh()
  return root
}

/** Pointer drag that works for mouse, pen and touch. */
export function drag(el, { start, move, end, filter }) {
  el.addEventListener('pointerdown', e => {
    if (e.button || (filter && !filter(e))) return
    const s = start(e)
    if (s === false) return
    el.setPointerCapture?.(e.pointerId)
    const mv = ev => { if (ev.pointerId === e.pointerId) move(ev, s) }
    const up = ev => { if (ev.pointerId !== e.pointerId) return; el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); end?.(ev, s) }
    el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up)
  })
}
