import { h, clear, icon, ibtn, btn, toast, fail, plural, menu, pickFiles, stem, uid, clamp } from '../lib.js'
import { desk, addFiles, asPdf, ACCEPT, thumb } from '../files.js'
import { engine } from '../engine.js'
import { resultDialog, working } from './tool.js'

const TINT = ['#ffd23f', '#58b7ff', '#ff8a65', '#b388ff', '#7ee081', '#ff80ab']

export function organize(root, tool) {
  root.className = 'full'
  let pages = [], sel = new Set(), anchor = null, past = [], future = [], size = 150
  const known = new Map(), leaves = new Map()
  const grid = h('div', { class: 'pages', role: 'listbox', 'aria-multiselectable': 'true', 'aria-label': 'Pages' }), pane = h('section', { class: 'mat scroll' }), tools = h('div', { class: 'strip' }), save = btn('Save PDF', e => finish(e), { kind: 'primary', icon: 'download' })
  root.append(h('div', { class: 'head' }, h('a', { href: '#', class: 'ibtn', title: 'All tools', 'aria-label': 'All tools' }, icon('back')), h('h1', {}, tool.name), tools, h('div', { class: 'row head-x' }, save)), pane)

  const snap = () => pages.map(p => ({ ...p }))
  const change = fn => { past.push(snap()); if (past.length > 100) past.shift(); future = []; fn(); paint() }
  const swap = (from, to) => { if (!from.length) return; to.push(snap()); pages = from.pop(); sel = new Set([...sel].filter(k => pages.some(p => p.key === k))); paint() }
  const chosen = () => pages.filter(p => sel.has(p.key))
  const need = fn => () => { if (!sel.size) return toast('Select one or more pages first.'); fn() }
  const act = {
    turn: d => need(() => change(() => { for (const p of chosen()) p.rotate = ((p.rotate || 0) + d + 360) % 360 })),
    drop: need(() => change(() => { pages = pages.filter(p => !sel.has(p.key)); sel.clear() })),
    copy: need(() => change(() => { pages = pages.flatMap(p => sel.has(p.key) ? [p, { ...p, key: uid() }] : [p]) })),
    shift: d => need(() => { const idx = pages.map((p, i) => sel.has(p.key) ? i : -1).filter(i => i >= 0); if (d < 0 ? !idx[0] : idx.at(-1) === pages.length - 1) return; change(() => { for (const i of d < 0 ? idx : idx.reverse()) { const [p] = pages.splice(i, 1); pages.splice(i + d, 0, p) } }) }),
    blank: () => change(() => { const at = sel.size ? pages.findLastIndex(p => sel.has(p.key)) + 1 : pages.length, near = pages[at - 1]; pages.splice(at, 0, { key: uid(), blank: near ? sizeOf(near) : [595.28, 841.89] }) }),
    flip: () => change(() => { if (sel.size > 1) { const r = chosen().reverse(); pages = pages.map(p => sel.has(p.key) ? r.shift() : p) } else pages.reverse() }),
    empty: async () => { const gone = new Set(); for (const [rec, pdf] of known) { const b = await engine.call('blankPages', { id: pdf.id }); for (const i of b) gone.add(rec.id + ':' + i) } const hit = pages.filter(p => p.rec && gone.has(p.rec.id + ':' + p.page)); if (!hit.length) return toast('No blank pages found.'); sel = new Set(hit.map(p => p.key)); paint(); toast(`${plural(hit.length, 'blank page')} selected.`) },
  }
  const pick = f => { sel = new Set(pages.filter((p, i) => f(i)).map(p => p.key)); paint() }
  const sizeOf = p => p.blank || (([w, hh]) => (p.rotate || 0) % 180 ? [hh, w] : [w, hh])(p.pdf.info.sizes[p.page])
  const bar = () => {
    const none = !sel.size
    clear(tools).append(
      ibtn('undo', 'Undo', () => swap(past, future), { disabled: !past.length }), ibtn('redo', 'Redo', () => swap(future, past), { disabled: !future.length }), h('i', { class: 'gap' }),
      ibtn('rotateL', 'Turn left', act.turn(-90), { disabled: none }), ibtn('rotate', 'Turn right', act.turn(90), { disabled: none }), ibtn('left', 'Move earlier', act.shift(-1), { disabled: none }), ibtn('right', 'Move later', act.shift(1), { disabled: none }), ibtn('copy', 'Duplicate', act.copy, { disabled: none }), ibtn('trash', 'Delete', act.drop, { disabled: none }), h('i', { class: 'gap' }),
      btn('Add', e => menu(e.currentTarget, [{ label: 'Files', icon: 'upload', run: async () => addFiles(await pickFiles(ACCEPT)) }, { label: 'Blank page', icon: 'blank', run: act.blank }]), { icon: 'plus' }),
      btn(sel.size ? `${sel.size} selected` : 'Select', e => menu(e.currentTarget, [{ label: 'All pages', run: () => pick(() => true) }, { label: 'No pages', run: () => pick(() => false) }, { label: 'Odd pages', run: () => pick(i => !(i % 2)) }, { label: 'Even pages', run: () => pick(i => i % 2) }, { label: 'The others', run: () => { const s = sel; pick(i => !s.has(pages[i].key)) } }, { label: 'Blank pages', run: () => act.empty().catch(fail) }, '-', { label: sel.size > 1 ? 'Reverse the selected pages' : 'Reverse all pages', icon: 'shuffle', run: act.flip }])),
      ibtn('zoomOut', 'Smaller pages', () => zoom(-1)), ibtn('zoomIn', 'Larger pages', () => zoom(1)))
    save.disabled = !pages.length
    save.querySelector('span').textContent = sel.size && sel.size < pages.length ? `Save (${pages.length})` : 'Save PDF'
    root.toggleAttribute('data-dirty', past.length > 0)
  }
  const zoom = d => { size = clamp(Math.round(size * (d > 0 ? 1.3 : 1 / 1.3)), 80, 460); grid.style.setProperty('--w', size + 'px'); leaves.clear(); paint() }
  const leaf = p => {
    let el = leaves.get(p.key)
    if (!el || el.$r !== (p.rotate || 0)) {
      const s = sizeOf(p), c = p.blank ? h('canvas', { class: 'pg' }) : thumb(p.pdf, p.page, size, p.rotate || 0)
      if (p.blank) { c.width = 100; c.height = Math.round(100 * s[1] / s[0]) }
      c.style.width = Math.min(1, s[0] / s[1] * 1.3) * 100 + '%'
      el = h('div', { class: 'leaf', role: 'option', tabIndex: 0 }, h('div', { class: 'hold' }, c), known.size > 1 && p.rec && h('i', { class: 'src', title: p.rec.name, style: { background: TINT[[...known.keys()].indexOf(p.rec) % TINT.length] } }), h('span'))
      el.$r = p.rotate || 0; el.$key = p.key
      leaves.set(p.key, el)
    }
    return el
  }
  function paint() {
    bar()
    if (!pages.length) { pane.replaceChildren(h('div', { class: 'drop' }, h('h2', {}, known.size ? 'No pages left' : 'Add a file to arrange'), h('p', {}, known.size ? 'Undo, or add another file.' : 'PDFs, photos and Office files all work, and you can mix them.'), btn('Choose files', async () => addFiles(await pickFiles(ACCEPT)), { kind: 'mark', icon: 'upload' }))); return }
    if (grid.parentNode !== pane) pane.replaceChildren(grid)
    grid.replaceChildren(...pages.map((p, i) => { const el = leaf(p), on = sel.has(p.key); el.classList.toggle('sel', on); el.setAttribute('aria-selected', on); el.lastChild.textContent = i + 1; el.setAttribute('aria-label', `Page ${i + 1}${p.rec ? ', from ' + p.rec.name : ', blank'}`); return el }))
  }
  const click = (key, e) => {
    const i = pages.findIndex(p => p.key === key)
    if (e.shiftKey && anchor != null) { const a = pages.findIndex(p => p.key === anchor), [x, y] = a < i ? [a, i] : [i, a]; for (let k = x; k <= y; k++) sel.add(pages[k].key) } else { sel.has(key) ? sel.delete(key) : sel.add(key); anchor = key }
    paint()
  }
  // drag to reorder: at once with a mouse, after a short hold with a finger
  let held = null
  grid.addEventListener('pointerdown', e => {
    const el = e.target.closest('.leaf')
    if (!el || e.button) return
    held = { el, x: e.clientX, y: e.clientY, id: e.pointerId, touch: e.pointerType !== 'mouse', live: false }
    if (held.touch) held.timer = setTimeout(() => lift(held.x, held.y), 260)
  })
  const lift = (x, y) => {
    if (!held || held.live) return
    held.live = true
    if (!sel.has(held.el.$key)) { sel = new Set([held.el.$key]); paint() }
    const src = held.el.querySelector('canvas'), c = h('canvas', { class: 'pg' }); c.width = src.width; c.height = src.height; c.getContext('2d').drawImage(src, 0, 0)
    held.ghost = h('div', { class: 'ghost' }, c, sel.size > 1 && h('b', {}, sel.size)); document.body.append(held.ghost)
    for (const p of chosen()) leaves.get(p.key).classList.add('lift')
    navigator.vibrate?.(15); over(x, y)
  }
  const over = (x, y) => {
    held.ghost.style.left = x + 'px'; held.ghost.style.top = y + 'px'; held.x = x; held.y = y
    grid.querySelectorAll('.before,.after').forEach(n => n.classList.remove('before', 'after'))
    const t = document.elementFromPoint(x, y)?.closest('.leaf')
    held.to = null
    if (t && t.parentNode === grid) { const r = t.getBoundingClientRect(), after = x > r.left + r.width / 2; t.classList.add(after ? 'after' : 'before'); held.to = { key: t.$key, after } }
  }
  const scroller = setInterval(() => { if (!held?.live) return; const r = pane.getBoundingClientRect(), d = held.y < r.top + 60 ? -14 : held.y > r.bottom - 60 ? 14 : 0; if (d) pane.scrollTop += d }, 16)
  const mv = e => { if (!held || e.pointerId !== held.id) return; const far = Math.hypot(e.clientX - held.x, e.clientY - held.y) > 6; if (!held.live) { if (far && held.touch) { clearTimeout(held.timer); held = null; return } if (far) lift(e.clientX, e.clientY); return } over(e.clientX, e.clientY) }
  const up = e => {
    if (!held || e.pointerId !== held.id) return
    const q = held; held = null; clearTimeout(q.timer)
    if (!q.live) { if (e.type === 'pointerup') click(q.el.$key, e); return }
    q.ghost.remove(); grid.querySelectorAll('.lift,.before,.after').forEach(n => n.classList.remove('lift', 'before', 'after'))
    if (q.to && e.type === 'pointerup' && !(sel.size === 1 && sel.has(q.to.key))) change(() => { const mine = chosen(), rest = pages.filter(p => !sel.has(p.key)); let at = rest.findIndex(p => p.key === q.to.key); if (at < 0) { const i = pages.findIndex(p => p.key === q.to.key); at = pages.slice(0, i).filter(p => !sel.has(p.key)).length - (q.to.after ? 1 : 0) } rest.splice(at + (q.to.after ? 1 : 0), 0, ...mine); pages = rest })
    else paint()
  }
  const block = e => { if (held?.live) e.preventDefault() }
  addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', up); grid.addEventListener('touchmove', block, { passive: false }); grid.addEventListener('contextmenu', e => { if (held) e.preventDefault() })
  const keys = e => {
    if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName) || document.querySelector('dialog[open]')) return
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase(), on = e.target.closest?.('.leaf')
    if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? swap(future, past) : swap(past, future) } else if (mod && k === 'y') { e.preventDefault(); swap(future, past) }
    else if (mod && k === 'a') { e.preventDefault(); pick(() => true) } else if ((k === 'delete' || k === 'backspace') && sel.size) { e.preventDefault(); act.drop() }
    else if (k === 'escape') pick(() => false)
    else if (on && (k === ' ' || k === 'enter')) { e.preventDefault(); const key = on.$key; click(key, e); leaves.get(key)?.focus() }
    else if (on && k.startsWith('arrow')) { e.preventDefault(); const cols = Math.max(1, Math.round(grid.clientWidth / (on.offsetWidth + 20))), i = [...grid.children].indexOf(on), n = grid.children[i + { arrowleft: -1, arrowright: 1, arrowup: -cols, arrowdown: cols }[k]]; n?.focus() }
  }
  addEventListener('keydown', keys)

  let chain = Promise.resolve()
  const sync = () => { chain = chain.then(async () => { for (const rec of [...desk.files]) if (!known.has(rec) && !rec.broken) { try { const pdf = await asPdf(rec); known.set(rec, pdf); leaves.clear(); for (let i = 0; i < pdf.info.pages; i++) pages.push({ key: uid(), rec, pdf, page: i }); paint() } catch (e) { known.delete(rec); fail(e) } } }) }
  desk.subs.add(sync); paint(); sync()

  function finish(e) {
    const go = async (list, name) => {
      save.disabled = true
      const box = h('div', { class: 'toasts' }); document.body.append(box)
      try { const r = await working(box, 'Saving', c => engine.call('assemble', { pages: list.map(p => p.blank ? { blank: p.blank } : { id: p.pdf.id, page: p.page, rotate: p.rotate || 0 }), name }, c)); past = []; future = []; bar(); resultDialog(r) } catch (x) { fail(x) } finally { box.remove(); save.disabled = false }
    }
    const base = stem([...known.keys()][0]?.name || 'document')
    if (!sel.size || sel.size === pages.length) return go(pages, base + '-arranged.pdf')
    menu(e.currentTarget, [{ label: `All ${plural(pages.length, 'page')}`, icon: 'download', run: () => go(pages, base + '-arranged.pdf') }, { label: `Only the ${sel.size} selected`, icon: 'check', run: () => go(chosen(), base + '-selected.pdf') }])
  }
  return () => { desk.subs.delete(sync); removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); removeEventListener('keydown', keys); clearInterval(scroller); held?.ghost?.remove() }
}
