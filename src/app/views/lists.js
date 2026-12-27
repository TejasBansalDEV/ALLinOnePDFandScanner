import { h, clear, ibtn, btn, fail, toast, fmtSize, download, pickFiles, plural } from '../lib.js'
import { drawPage } from '../files.js'
import { engine } from '../engine.js'
import { oneFile } from './one.js'
import { resultDialog, working } from './tool.js'

export const bookmarks = (root, tool, params) => oneFile(root, tool, params, ({ body, rec, right, slot, root }) => {
  let flat = []
  const n = rec.info.pages, rows = h('section', { class: 'mat scroll rows' }), canvas = h('canvas', { class: 'pg' }), cap = h('p', { class: 'note' }), side = h('section', { class: 'side' }, canvas, cap)
  body.append(h('div', { class: 'two' }, rows, side))
  const flatten = (t, d = 0) => t.flatMap(i => [{ title: i.title, page: i.page, y: i.y, uri: i.uri, d }, ...flatten(i.children, d + 1)])
  const tree = () => { const out = []; for (const i of flat) { let l = out; for (let d = 0; d < i.d && l.length; d++) l = l[l.length - 1].children; l.push({ title: i.title, page: i.page, y: i.y, uri: i.uri, children: [] }) } return out }
  const peek = p => { cap.textContent = `Page ${p + 1}`; drawPage(rec, p, canvas, 560).catch(() => {}) }
  const dirty = () => root.toggleAttribute('data-dirty', true)
  const paint = focus => {
    clear(rows)
    if (!flat.length) rows.append(h('div', { class: 'drop' }, h('h2', {}, 'No bookmarks yet'), h('p', {}, 'Add them one at a time, or let the app build a list from the headings in the document.'), h('div', { class: 'row' }, btn('Build from headings', guess, { kind: 'mark', icon: 'sparkles' }), btn('Add a bookmark', () => add(), { kind: 'onmat', icon: 'plus' }))))
    flat.forEach((it, i) => {
      const t = h('input', { class: 'in', value: it.title, 'aria-label': 'Title', oninput: e => { it.title = e.target.value; dirty() }, onfocus: () => it.page >= 0 && peek(it.page), onkeydown: e => { if (e.key === 'Enter') add(i + 1) } })
      rows.append(h('div', { class: 'r', style: { marginLeft: it.d * 26 + 'px' } }, t, h('input', { class: 'in pn', type: 'number', min: 1, max: n, value: it.page + 1, 'aria-label': 'Page', oninput: e => { const v = Math.max(1, Math.min(n, +e.target.value || 1)); it.page = v - 1; it.y = null; dirty(); peek(v - 1) } }),
        ibtn('outdent', 'Move out', () => { if (it.d) { it.d--; fix(); paint(i) } }, { size: 17, disabled: !it.d }), ibtn('indent', 'Move in', () => { if (i && it.d <= flat[i - 1].d) { it.d++; dirty(); paint(i) } }, { size: 17, disabled: !i || it.d > flat[i - 1].d }), ibtn('up', 'Move up', () => { if (i) { flat.splice(i - 1, 0, flat.splice(i, 1)[0]); fix(); paint(i - 1) } }, { size: 17, disabled: !i }), ibtn('down', 'Move down', () => { if (i < flat.length - 1) { flat.splice(i + 1, 0, flat.splice(i, 1)[0]); fix(); paint(i + 1) } }, { size: 17, disabled: i === flat.length - 1 }), ibtn('trash', 'Delete', () => { flat.splice(i, 1); fix(); paint() }, { size: 17 })))
      if (focus === i) t.focus()
    })
  }
  const fix = () => { flat.forEach((it, i) => { it.d = Math.min(it.d, i ? flat[i - 1].d + 1 : 0) }); dirty() }
  const add = (i = flat.length) => { const p = flat[i - 1]; flat.splice(i, 0, { title: '', page: p?.page ?? 0, d: p?.d ?? 0, y: null }); fix(); paint(i) }
  const guess = async () => { try { const g = await engine.call('guessOutline', { id: rec.id }); if (!g.length) return toast('No headings stood out in this document.'); flat = flatten(g); fix(); paint(); toast(`${plural(flat.length, 'bookmark')} added. Check them before saving.`) } catch (e) { fail(e) } }
  slot.append(btn('Add', () => add(), { icon: 'plus' }), btn('Build from headings', guess, { icon: 'sparkles' }))
  right.append(btn('Save PDF', async () => { try { const r = await working(side, 'Saving', c => engine.call('setOutline', { id: rec.id, items: tree() }, c)); root.removeAttribute('data-dirty'); resultDialog(r) } catch (e) { fail(e) } }, { kind: 'primary', icon: 'download' }))
  engine.call('outline', { id: rec.id }).then(t => { flat = flatten(t); paint() }).catch(fail)
  peek(0)
})

export const attachments = (root, tool, params) => oneFile(root, tool, params, ({ body, rec, right, slot, root }) => {
  let have = [], add = []
  const gone = new Set(), rows = h('section', { class: 'mat scroll rows' })
  body.append(rows)
  const pick = async () => { for (const f of await pickFiles('', true)) add.push(f); if (add.length) root.toggleAttribute('data-dirty', true); paint() }
  const paint = () => {
    clear(rows)
    const live = have.filter(a => !gone.has(a.key))
    if (!live.length && !add.length) rows.append(h('div', { class: 'drop' }, h('h2', {}, 'Nothing attached'), h('p', {}, 'A PDF can carry other files inside it, such as a spreadsheet or the original document.'), btn('Attach files', pick, { kind: 'mark', icon: 'paperclip' })))
    const row = (name, note, ...x) => h('div', { class: 'r' }, h('span', { style: { flex: 1, padding: '6px 8px', overflowWrap: 'anywhere' } }, name), h('small', { class: 'note' }, note), x)
    for (const a of live) rows.append(row(a.name, fmtSize(a.size), ibtn('download', 'Save ' + a.name, async () => { try { download((await engine.call('getAttachment', { id: rec.id, key: a.key })).files[0]) } catch (e) { fail(e) } }, { size: 17 }), ibtn('trash', 'Remove', () => { gone.add(a.key); root.toggleAttribute('data-dirty', true); paint() }, { size: 17 })))
    add.forEach((f, i) => rows.append(row(f.name, 'new, ' + fmtSize(f.size), ibtn('trash', 'Remove', () => { add.splice(i, 1); paint() }, { size: 17 }))))
    save.disabled = !add.length && !gone.size
  }
  slot.append(btn('Attach files', pick, { icon: 'paperclip' }))
  const save = btn('Save PDF', async () => { try { const r = await working(rows, 'Saving', async c => engine.call('editAttachments', { id: rec.id, remove: [...gone], add: await Promise.all(add.map(async f => ({ name: f.name, type: f.type, bytes: new Uint8Array(await f.arrayBuffer()) }))) }, c)); root.removeAttribute('data-dirty'); resultDialog(r) } catch (e) { fail(e) } }, { kind: 'primary', icon: 'download' })
  right.append(save)
  engine.call('attachments', { id: rec.id }).then(a => { have = a; paint() }).catch(fail)
  paint()
})
