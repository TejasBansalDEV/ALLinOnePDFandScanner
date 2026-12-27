import { h, ibtn, btn, form, drag, fail, clamp, toast, parsePages } from '../lib.js'
import { drawPage } from '../files.js'
import { engine } from '../engine.js'
import { oneFile } from './one.js'
import { resultDialog, working } from './tool.js'

export const crop = (root, tool, params) => oneFile(root, tool, params, ({ body, rec, root }) => {
  const n = rec.info.pages, state = { apply: 'all', pages: '' }, boxes = {}
  let at = 0, k = 1
  const canvas = h('canvas'), box = h('div', { class: 'box', tabIndex: 0, 'aria-label': 'Area to keep' }), wrap = h('div', { class: 'cropper' }, canvas, box), pane = h('section', { class: 'mat crop-pane' }, wrap), side = h('section', { class: 'side' }), label = h('span')
  body.append(h('div', { class: 'two' }, pane, side))
  const size = () => rec.info.sizes[at], full = () => [0, 0, ...size()], cur = () => boxes[at] ||= full()
  const place = () => { const b = cur(); Object.assign(box.style, { left: b[0] * k + 'px', top: b[1] * k + 'px', width: (b[2] - b[0]) * k + 'px', height: (b[3] - b[1]) * k + 'px' }); label.textContent = `Page ${at + 1} of ${n}`; dims.textContent = `Keeping ${Math.round((b[2] - b[0]) / 72 * 25.4)} × ${Math.round((b[3] - b[1]) / 72 * 25.4)} mm` }
  const dims = h('p', { class: 'note' })
  const show = async () => {
    const [w, hh] = size(), W = pane.clientWidth - 52, H = pane.clientHeight - 52
    k = Math.min(W / w, H / hh, 2.5); wrap.style.width = w * k + 'px'; wrap.style.height = hh * k + 'px'
    canvas.style.width = '100%'; canvas.style.height = '100%'; place()
    try { await drawPage(rec, at, canvas, w * k * Math.min(2, devicePixelRatio)) } catch (e) { fail(e) }
  }
  for (const [x, y] of [[0, 0], [0.5, 0], [1, 0], [1, 0.5], [1, 1], [0.5, 1], [0, 1], [0, 0.5]]) { const i = h('i', { style: { left: x * 100 + '%', top: y * 100 + '%', cursor: x === 0.5 ? 'ns-resize' : y === 0.5 ? 'ew-resize' : x === y ? 'nwse-resize' : 'nesw-resize' } }); i.$x = x; i.$y = y; box.append(i) }
  drag(box, {
    start: e => { e.preventDefault(); const t = e.target; return { x: e.clientX, y: e.clientY, b: [...cur()], gx: t.$x, gy: t.$y } },
    move: (e, s) => {
      const dx = (e.clientX - s.x) / k, dy = (e.clientY - s.y) / k, [w, hh] = size(), b = [...s.b], min = 12
      if (s.gx == null) { const mx = clamp(dx, -b[0], w - b[2]), my = clamp(dy, -b[1], hh - b[3]); b[0] += mx; b[2] += mx; b[1] += my; b[3] += my } else { if (s.gx === 0) b[0] = clamp(b[0] + dx, 0, b[2] - min); if (s.gx === 1) b[2] = clamp(b[2] + dx, b[0] + min, w); if (s.gy === 0) b[1] = clamp(b[1] + dy, 0, b[3] - min); if (s.gy === 1) b[3] = clamp(b[3] + dy, b[1] + min, hh) }
      boxes[at] = b; root.toggleAttribute('data-dirty', true); place()
    },
  })
  box.addEventListener('keydown', e => { const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (!d) return; e.preventDefault(); const b = cur(), [w, hh] = size(); if (e.shiftKey) { b[2] = clamp(b[2] + d[0] * 2, b[0] + 12, w); b[3] = clamp(b[3] + d[1] * 2, b[1] + 12, hh) } else { const mx = clamp(d[0] * 2, -b[0], w - b[2]), my = clamp(d[1] * 2, -b[1], hh - b[3]); b[0] += mx; b[2] += mx; b[1] += my; b[3] += my } place() })
  const auto = async pages => { try { Object.assign(boxes, await working(side, 'Finding margins', c => engine.call('autoCrop', { id: rec.id, pages }, c))); root.toggleAttribute('data-dirty', true); place() } catch (e) { fail(e) } }
  const targets = () => state.apply === 'all' ? Array.from({ length: n }, (_, i) => i) : state.apply === 'this' ? [at] : state.apply === 'own' ? null : parsePages(state.pages, n)
  const save = async () => {
    try {
      const out = {}, t = targets()
      if (t) { const b = cur(), [w, hh] = size(); for (const i of t) { const s = rec.info.sizes[i]; out[i] = [b[0] / w * s[0], b[1] / hh * s[1], b[2] / w * s[0], b[3] / hh * s[1]] } } else Object.assign(out, boxes)
      for (const i in out) { const s = rec.info.sizes[i]; if (out[i][0] < 0.5 && out[i][1] < 0.5 && out[i][2] > s[0] - 0.5 && out[i][3] > s[1] - 0.5) delete out[i] }
      if (!Object.keys(out).length) return toast('Drag the yellow frame first, or use Trim margins.')
      const r = await working(side, 'Cropping', c => engine.call('crop', { id: rec.id, boxes: out }, c)); root.removeAttribute('data-dirty'); resultDialog(r)
    } catch (e) { fail(e) }
  }
  side.append(h('div', { class: 'pager' }, ibtn('left', 'Previous page', () => { if (at) { at--; show() } }), label, ibtn('right', 'Next page', () => { if (at < n - 1) { at++; show() } })), dims,
    h('div', { class: 'row' }, btn('Trim margins here', () => auto([at])), btn('Reset', () => { boxes[at] = full(); place() })),
    form([{ key: 'apply', type: 'select', label: 'Use this frame on', options: [['all', 'Every page'], ['this', 'Only this page'], ['some', 'Pages I choose'], ['own', 'Each page has its own frame']] }, { key: 'pages', type: 'text', label: 'Pages', placeholder: '1-3, 7', when: o => o.apply === 'some' }], state, k2 => { if (k2 === 'apply') each.hidden = state.apply !== 'own' }))
  const each = btn('Trim margins on every page', () => auto(Array.from({ length: n }, (_, i) => i))); each.hidden = true
  side.append(each, h('p', { class: 'note' }, 'Cropping hides the outside of the page but does not delete it. To remove something private, use Black out text.'), btn('Crop and save', save, { kind: 'primary wide', icon: 'crop' }))
  const ro = new ResizeObserver(() => show()); ro.observe(pane)
  return () => ro.disconnect()
})
