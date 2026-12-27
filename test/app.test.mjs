// Opens the built file from disk, with the network off, in a real browser. Skipped when Playwright is not installed.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { existsSync, readFileSync } from 'node:fs'
import { ops, ctx, sample, picture, text, pageCount } from './helpers.mjs'

let chromium
try { ({ chromium } = createRequire(import.meta.url)('playwright')) } catch { /* optional */ }
const html = new URL('../AllInOnePDF.html', import.meta.url), skip = !chromium ? 'Playwright is not installed' : !existsSync(html) ? 'run npm run build first' : false
const pdf = skip ? null : Buffer.from(await sample(3)), F = (name, mimeType, buffer) => ({ name, mimeType, buffer: Buffer.from(buffer) })

async function start(hash = '') {
  const browser = await chromium.launch(), c = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true }); await c.setOffline(true)
  const page = await c.newPage(), errors = [], net = [], blocked = []
  page.on('requestfailed', r => { if (r.failure()?.errorText === 'csp') blocked.push(r.url()) })
  page.setDefaultTimeout(15000)
  page.on('pageerror', e => errors.push(e.message)); page.on('request', r => { if (!/^(file|blob|data):/.test(r.url())) net.push(r.url()) })
  await page.goto(html.href + hash); await page.waitForSelector('.bar')
  const add = async (...files) => { const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.mat .btn', { hasText: /Choose|Add files/ }).first().click()]); await fc.setFiles(files) }
  const save = async sel => { const [d] = await Promise.all([page.waitForEvent('download'), page.locator(sel).first().click()]); return new Uint8Array(readFileSync(await d.path())) }
  return { page, add, save, async end() { await browser.close(); assert.deepEqual(errors, []); assert.deepEqual(net.filter(u => !blocked.includes(u)), [], 'the app tried to use the network') } }
}
test('merges a PDF and a photo offline', { skip }, async () => {
  const t = await start('#/merge')
  await t.add(F('a.pdf', 'application/pdf', pdf), F('b.jpg', 'image/jpeg', picture())); await t.page.waitForFunction(() => document.querySelectorAll('.card').length === 2)
  await t.page.click('.side .primary'); await t.page.waitForSelector('.out'); assert.equal(pageCount(await t.save('.out .primary')), 4); await t.end()
})
test('the page itself forbids network requests', { skip }, async () => {
  const t = await start(), seen = await t.page.evaluate(async () => { const v = []; document.addEventListener('securitypolicyviolation', e => v.push(e.violatedDirective)); await fetch('https://example.com').catch(() => {}); await new Promise(r => { const i = new Image(); i.onerror = r; i.src = 'https://example.com/x.png' }); await new Promise(r => setTimeout(r, 50)); return v })
  assert.ok(seen.includes('connect-src') && seen.includes('img-src'), String(seen)); await t.end()
})
test('types on a page and blacks out words in the editor', { skip }, async () => {
  const t = await start('#/edit'), p = t.page
  await t.add(F('a.pdf', 'application/pdf', pdf)); await p.waitForSelector('.sheet[data-text]')
  await p.locator('.tb .lab', { hasText: 'Add text' }).click(); const b = await p.locator('.sheet').first().boundingBox(); await p.mouse.click(b.x + 200, b.y + 450); await p.keyboard.type('Typed in the app'); await p.keyboard.press('Escape')
  await p.keyboard.press('Control+f'); await p.keyboard.type('invoice 4471'); await p.keyboard.press('Enter'); await p.waitForFunction(() => /1 of/.test(document.querySelector('.sbar [role=status]').textContent)); await p.locator('.sbar .btn', { hasText: 'Black out all' }).click()
  await p.locator('.head .primary').click(); await p.waitForSelector('dialog .out'); const out = await t.save('dialog .out .primary')
  assert.match(text(out, 0), /Typed in the app/); for (const i of [0, 1, 2]) assert.doesNotMatch(text(out, i), /4471/); await t.end()
})
test('reads the words in a picture (OCR)', { skip }, async () => {
  const id = 'ocr'; await ops.open({ id, bytes: new Uint8Array(pdf), name: 'a.pdf' }, ctx)
  const png = (await ops.toImages({ id, pages: [0], dpi: 200, format: 'png' }, ctx)).files[0].bytes, t = await start('#/ocr')
  await t.add(F('scan.png', 'image/png', png)); await t.page.waitForSelector('.card'); await t.page.click('.side .primary'); await t.page.waitForSelector('.out', { timeout: 60000 })
  assert.match(text(await t.save('.out .primary')), /auditor checked invoice 4471/); await t.end()
})
