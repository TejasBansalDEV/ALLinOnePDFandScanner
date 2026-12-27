import { test } from 'node:test'
import assert from 'node:assert/strict'
import { unzipSync, strFromU8 } from 'fflate'
import { kit, ops, ctx, sample, load, text, pageCount, lostStreams, picture } from './helpers.mjs'

const src = await sample(), id = await load(src), other = await load(await sample(2))
const out = async r => (await r).files[0].bytes
const at = (doc, ...pages) => pages.map(page => ({ id: doc, page }))

test('merge keeps every page, bookmarks each file, and loses no data', async () => {
  const b = await out(ops.assemble({ pages: [...at(id, 0, 1, 2, 3), { blank: [300, 400] }, ...at(other, 0, 1)], titles: { [id]: 'First', [other]: 'Second' } }, ctx))
  assert.equal(pageCount(b), 7); assert.equal(lostStreams(b), 0)
  const marks = kit.readOutline(kit.openDoc(b.slice()))
  assert.deepEqual(marks.map(m => [m.title, m.page]), [['First', 0], ['Second', 5]])
  assert.match(text(b, 5), /Chapter 1/)
})
test('reorder, rotate, repeat and split', async () => {
  const b = await out(ops.assemble({ pages: [{ id, page: 3, rotate: 90 }, { id, page: 0 }] }, ctx)), d = kit.openDoc(b.slice())
  assert.match(text(b, 0), /Chapter 4/); assert.equal(kit.pageRotate(d.findPage(0)), 90); assert.equal(kit.pageRotate(d.findPage(1)), 0)
  assert.equal(pageCount(await out(ops.assemble({ pages: at(id, 0, 0, 1) }, ctx))), 3)
  const parts = await ops.split({ id, groups: [{ name: 'a.pdf', pages: [0, 1] }, { name: 'b.pdf', pages: [3] }] }, ctx)
  assert.deepEqual(parts.files.map(f => pageCount(f.bytes)), [2, 1]); assert.match(text(parts.files[1].bytes), /Chapter 4/)
})
test('a mark repeated on many pages survives saving', async () => { // guards against garbage=deduplicate
  const b = await out(ops.watermark({ id, pages: [0, 1, 2, 3], text: 'गोपनीय ₹ ✓', size: 30, layout: 'tile' }, ctx))
  assert.equal(lostStreams(b), 0); assert.match(text(b, 2), /गोपनीय/)
})
test('page numbers, handout, booklet, resize, spreads, crop', async () => {
  assert.match(text(await out(ops.numberPages({ id, pages: [0, 1, 2, 3], template: 'Page {n} of {total}' }, ctx)), 2), /Page 3 of 4/)
  assert.equal(pageCount(await out(ops.nup({ id, cols: 2, rows: 1, size: [842, 595] }, ctx))), 2)
  const book = await out(ops.booklet({ id, size: [842, 595] }, ctx))
  assert.equal(pageCount(book), 2); assert.match(text(book, 0), /Chapter 4/); assert.match(text(book, 0), /Chapter 1/)
  assert.deepEqual(kit.upright(kit.openDoc(await out(ops.resize({ id, size: [612, 792] }, ctx))).findPage(0)).w, 612)
  const wide = await load(await out(ops.nup({ id, cols: 2, rows: 1, size: [842, 595], margin: 0, gap: 0 }, ctx)))
  assert.equal(pageCount(await out(ops.splitSpreads({ id: wide }))), 4)
  assert.equal(Math.round(kit.upright(kit.openDoc(await out(ops.crop({ id, boxes: { 0: [50, 50, 250, 350] } }))).findPage(0)).w), 200)
})
test('blacking out deletes the words from the file', async () => {
  const hit = (await ops.search({ id, needle: 'invoice 4471' }, ctx)).filter(h => h.page === 0)
  assert.ok(hit.length)
  const b = await out(ops.applyEdits({ id, pages: { 0: { items: hit.flatMap(h => h.rects.map(rect => ({ kind: 'redact', rect }))) } } }, ctx))
  assert.doesNotMatch(text(b, 0), /4471/); assert.match(text(b, 0), /auditor/); assert.match(text(b, 1), /4471/)
  await assert.rejects(ops.applyEdits({ id, pages: { 0: { items: [{ kind: 'redact', rect: [NaN, 0, 1, 1] }] } } }, ctx), /redaction area/)
})
test('changing a line leaves its neighbours alone', async () => {
  const lines = ops.textLines({ id, page: 0 }), l = lines[2]
  const b = await out(ops.applyEdits({ id, pages: { 0: { items: [{ kind: 'retext', remove: [[l.bbox[0], l.y - l.size * 0.42, l.bbox[2], l.y - l.size * 0.12]], x: l.x, y: l.bbox[1], baseline: l.y, lines: ['Replaced words'], size: l.size, color: '#000000', family: 'sans' }] } } }, ctx)), t = text(b, 0)
  assert.ok(!t.includes(l.text.trim())); assert.ok(t.includes('Replaced words')); assert.ok(t.includes(lines[1].text.trim())); assert.ok(t.includes(lines[3].text.trim()))
})
test('typed text, pictures and markup land on the page, in any script', async () => {
  const b = await out(ops.applyEdits({ id, assets: { p: picture() }, pages: { 0: { items: [{ kind: 'text', x: 60, y: 500, w: 40, lines: ['नमस्ते ₹500', 'plain'], size: 14, color: '#112233', align: 'right' }, { kind: 'image', asset: 'p', x: 60, y: 600, w: 100, h: 75, rotate: 15 }, { kind: 'mark', style: 'highlight', rects: [[60, 60, 160, 75]], color: '#ffee00' }, { kind: 'ink', paths: [[[10, 10], [50, 60], [90, 10]]], color: '#ff0000', width: 2 }, { kind: 'link', rect: [60, 700, 160, 720], uri: 'example.com' }] } } }, ctx))
  assert.match(text(b, 0), /नमस्ते ₹500/)
  const p = kit.openDoc(b.slice()).loadPage(0)
  assert.deepEqual(p.getAnnotations().map(a => a.getType()).filter(t => t !== 'Popup'), ['Highlight', 'Ink']); assert.equal(p.getLinks()[0].getURI(), 'https://example.com')
})
test('passwords: lock, refuse, open, unlock', async () => {
  for (const pw of ['secret', 'a,b=c', 'pä ss"x']) {
    const b = await out(ops.protect({ id, user: pw, allow: { print: true } }))
    assert.throws(() => kit.openDoc(b.slice(), 'a.pdf', 'wrong'), { code: 'password' })
    assert.match(text(b, 0, pw), /Chapter 1/)
    const free = await out(ops.unlock({ id: await load(b, pw) }))
    assert.match(text(free, 0), /Chapter 1/)
  }
  assert.throws(() => ops.protect({ id, user: 'a,"b' }), /comma/)
})
test('shrinking makes picture files much smaller and never larger', async () => {
  const big = await load(await out(ops.imagesToPdf({ images: [{ bytes: picture(2400, 1800) }] }, ctx)))
  const r = await ops.compress({ id: big, level: 'strong' }, ctx)
  assert.ok(r.after < r.before * 0.5, `${r.before} -> ${r.after}`); assert.equal(pageCount(r.files[0].bytes), 1)
  const t = await ops.compress({ id, level: 'light' }, ctx); assert.ok(t.after <= t.before)
})
test('hidden data goes, visible text stays', async () => {
  const b = await out(ops.sanitize({ id })), d = kit.openDoc(b.slice())
  for (let i = 1; i < d.countObjects(); i++) assert.ok(!d.newIndirect(i).resolve().toString().includes('Sample'), 'the title is still in object ' + i)
  assert.equal(kit.openDoc(b.slice()).getMetaData('info:Title') || '', ''); assert.match(text(b, 0), /Chapter 1/)
})
test('grey and dark versions keep selectable text', async () => { for (const mode of ['gray', 'invert', 'black']) assert.match(text(await out(ops.recolor({ id, mode }, ctx)), 0), /auditor/) })
test('Word, Excel, CSV and Markdown carry the table', async () => {
  const pages = [0, 1], x = async format => out(ops.toOffice({ id, pages, format }, ctx))
  const doc = strFromU8(unzipSync(await x('docx'))['word/document.xml']); assert.match(doc, /<w:tbl>/); assert.match(doc, /Heading1/); assert.match(doc, /Paper/)
  assert.match(strFromU8(unzipSync(await x('xlsx'))['xl/worksheets/sheet2.xml']), /<v>4.5<\/v>/)
  assert.match(new TextDecoder().decode(await x('csv')), /Paper,4\.50/)
  assert.match((await ops.toText({ id, pages, format: 'md' }, ctx)).text, /\| Paper \| 4\.50 \|/)
})
test('recognised words become searchable at the right place', async () => {
  const scan = await load(await out(ops.imagesToPdf({ images: [{ bytes: picture(), dpi: 100 }] }, ctx)))
  const b = await out(ops.addTextLayer({ id: scan, pages: { 0: { dpi: 100, words: [{ t: 'Invoice', x0: 50, y0: 50, x1: 150, y1: 80 }, { t: 'राशि', x0: 200, y0: 50, x1: 260, y1: 80 }] } } }, ctx))
  assert.match(text(b), /Invoice/); assert.match(text(b), /राशि/)
  const [h] = await ops.search({ id: await load(b), needle: 'invoice' }, ctx); assert.ok(Math.abs(h.rects[0][0] - 36) < 3 && Math.abs(h.rects[0][2] - 108) < 3, String(h.rects[0]))
})
test('bookmarks, attachments and repair', async () => {
  const b = await out(ops.setOutline({ id, items: ops.guessOutline({ id }) })); assert.equal(kit.readOutline(kit.openDoc(b.slice())).length, 4)
  const a = await load(await out(ops.editAttachments({ id, add: [{ name: 'n.txt', type: 'text/plain', bytes: kit.toBytes('hello') }] }))); assert.equal(new TextDecoder().decode(ops.getAttachment({ id: a, key: 'n.txt' }).files[0].bytes), 'hello')
  const cut = src.slice(0, src.length - 40), r = await ops.repair({ bytes: cut, name: 'broken.pdf' }); assert.equal(r.pages, 4); assert.equal(pageCount(r.files[0].bytes), 4)
})
