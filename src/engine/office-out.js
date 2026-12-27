// Writes Word, Excel, PowerPoint, Markdown and CSV from the page model in layout.js.
import { zipSync, strToU8 } from 'fflate'

const x = s => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const zip = parts => zipSync(Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, typeof v === 'string' ? strToU8(v) : [v, { level: 0 }]])), { level: 6 })
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', PKG = 'http://schemas.openxmlformats.org/package/2006/'
const rels = list => HEAD + `<Relationships xmlns="${PKG}relationships">${list.map(([id, type, target]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`).join('')}</Relationships>`
const types = list => HEAD + `<Types xmlns="${PKG}content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/>${list.map(([p, t]) => `<Override PartName="${p}" ContentType="application/vnd.openxmlformats-officedocument.${t}+xml"/>`).join('')}</Types>`

export function fontFamily(name) {
  const n = name.replace(/^[A-Z]{6}\+/, '')
  if (/^(helvetica|arial|nimbussans|liberationsans)/i.test(n.replace(/\s/g, ''))) return 'Arial'
  if (/^(times|nimbusroman|liberationserif|tinos)/i.test(n)) return 'Times New Roman'
  if (/^(courier|nimbusmono|liberationmono)/i.test(n)) return 'Courier New'
  const base = n.split(/[-,]/)[0].replace(/(PSMT|PS|MT|Std|Pro)$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/\s+(Regular|Bold|Italic|Oblique|Light|Medium|Roman)$/i, '')
  return base || 'Arial'
}
const tw = pt => Math.round(pt * 20)

/* ---------- Word ---------- */
const run = r => {
  const f = x(fontFamily(r.font)), sz = Math.max(2, Math.round(r.size * 2))
  return `<w:r><w:rPr><w:rFonts w:ascii="${f}" w:hAnsi="${f}" w:cs="${f}" w:eastAsia="${f}"/>${r.bold ? '<w:b/>' : ''}${r.italic ? '<w:i/>' : ''}${r.color !== '#000000' ? `<w:color w:val="${r.color.slice(1)}"/>` : ''}<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/></w:rPr><w:t xml:space="preserve">${x(r.text)}</w:t></w:r>`
}
const bodySize = model => {
  const c = {}
  for (const p of model) for (const it of p.items) if (it.type === 'para') for (const r of it.runs) { const s = Math.round(r.size * 2) / 2; c[s] = (c[s] || 0) + r.text.length }
  return +(Object.entries(c).sort((a, b) => b[1] - a[1])[0]?.[0] || 11)
}
const level = (it, body) => it.text.length > 140 || !/\p{L}/u.test(it.text) ? 0 : it.size >= body * 1.6 ? 1 : it.size >= body * 1.25 ? 2 : it.size >= body * 1.1 && it.runs.every(r => r.bold || !r.text.trim()) ? 3 : 0

export function toDocx(model, { headings }) {
  const media = {}, relList = [['rS', 'styles', 'styles.xml']], body = bodySize(model)
  let pic = 0, out = ''
  model.forEach((pg, pi) => {
    let first = pi > 0, lastY = null
    const brk = () => { const f = first; first = false; return f ? '<w:pageBreakBefore/>' : '' }
    if (!pg.items.length) { out += `<w:p><w:pPr>${brk()}</w:pPr></w:p>`; return }
    for (const it of pg.items) {
      if (it.type === 'para') {
        const lv = headings ? level(it, body) : 0, gap = lastY == null ? 0 : Math.min(36, Math.max(0, it.y - lastY))
        out += `<w:p><w:pPr>${lv ? `<w:pStyle w:val="Heading${lv}"/>` : ''}${brk()}<w:spacing w:before="${tw(gap)}" w:after="0"/>${it.indent > 4 ? `<w:ind w:left="${tw(it.indent)}"/>` : ''}<w:jc w:val="${it.align}"/></w:pPr>${it.runs.map(run).join('')}</w:p>`
        lastY = it.y1
      } else if (it.type === 'image') {
        const n = ++pic, max = pg.w - 72, k = Math.min(1, max / it.w), cx = Math.round(it.w * k * 12700), cy = Math.round(it.h * k * 12700)
        media[`word/media/image${n}.${it.ext}`] = it.bytes
        relList.push(['rP' + n, 'image', `media/image${n}.${it.ext}`])
        out += `<w:p><w:pPr>${brk()}<w:spacing w:before="60" w:after="60"/>${it.x - pg.left > 6 && k === 1 ? `<w:ind w:left="${tw(Math.min(it.x - pg.left, Math.max(0, pg.w - pg.left - it.w - 18)))}"/>` : ''}</w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${n}" name="Picture ${n}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${n}" name="image${n}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rP${n}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`
        lastY = it.y + it.h
      } else {
        if (first) { out += `<w:p><w:pPr>${brk()}<w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/></w:pPr></w:p>` }
        const at = Array.from({ length: it.nrows }, () => ({}))
        for (const c of it.cells) for (let r = c.r; r < c.r + c.rs; r++) at[r][c.c] = { c, cont: r > c.r }
        out += `<w:tbl><w:tblPr><w:tblW w:w="${tw(it.cols.reduce((a, b) => a + b, 0))}" w:type="dxa"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(s => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="808080"/>`).join('')}</w:tblBorders><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>${it.cols.map(c => `<w:gridCol w:w="${tw(c)}"/>`).join('')}</w:tblGrid>`
        for (let r = 0; r < it.nrows; r++) {
          out += '<w:tr>'
          for (let c = 0; c < it.ncols;) {
            const e = at[r][c]
            if (!e) { out += `<w:tc><w:tcPr><w:tcW w:w="${tw(it.cols[c])}" w:type="dxa"/></w:tcPr><w:p/></w:tc>`; c++; continue }
            const w = it.cols.slice(c, c + e.c.cs).reduce((a, b) => a + b, 0)
            out += `<w:tc><w:tcPr><w:tcW w:w="${tw(w)}" w:type="dxa"/>${e.c.cs > 1 ? `<w:gridSpan w:val="${e.c.cs}"/>` : ''}${e.c.rs > 1 ? `<w:vMerge${e.cont ? '' : ' w:val="restart"'}/>` : ''}</w:tcPr>${e.cont || !e.c.lines.length ? '<w:p/>' : e.c.lines.map(l => `<w:p><w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr>${l.map(run).join('')}</w:p>`).join('')}</w:tc>`
            c += e.c.cs
          }
          out += '</w:tr>'
        }
        out += '</w:tbl><w:p><w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr></w:p>'
        lastY = null
      }
    }
  })
  const p0 = model[0] || { w: 595, h: 842, left: 72, right: 72 }, mg = v => tw(Math.min(90, Math.max(28, v)))
  const doc = HEAD + `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="${REL}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${out}<w:sectPr><w:pgSz w:w="${tw(p0.w)}" w:h="${tw(p0.h)}"${p0.w > p0.h ? ' w:orient="landscape"' : ''}/><w:pgMar w:top="${tw(40)}" w:right="${mg(p0.right)}" w:bottom="${tw(36)}" w:left="${mg(p0.left)}" w:header="360" w:footer="360" w:gutter="0"/></w:sectPr></w:body></w:document>`
  const styles = HEAD + `<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>${[1, 2, 3].map(n => `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:outlineLvl w:val="${n - 1}"/></w:pPr></w:style>`).join('')}</w:styles>`
  return zip({ '[Content_Types].xml': types([['/word/document.xml', 'wordprocessingml.document.main'], ['/word/styles.xml', 'wordprocessingml.styles']]), '_rels/.rels': rels([['r1', 'officeDocument', 'word/document.xml']]), 'word/document.xml': doc, 'word/styles.xml': styles, 'word/_rels/document.xml.rels': rels(relList), ...media })
}

/* ---------- Excel and CSV ---------- */
const plain = lines => lines.map(l => l.map(r => r.text).join('').trim()).join('\n').trim()
const asNumber = s => { const t = s.replace(/^\((.+)\)$/, '-$1'); if (!/^-?[£$€₹¥]?\s?(\d{1,3}(,\d{2,3})+|\d+)(\.\d+)?$/.test(t) || /^-?0\d/.test(t)) return null; const v = Number(t.replace(/[,£$€₹¥\s]/g, '')); return Math.abs(v) < 1e15 ? v : null }
function sheetRows(pg) {
  const rows = []
  for (const it of pg.items) {
    if (it.type === 'para') rows.push({ cells: { 0: it.text } })
    else if (it.type === 'table') { const base = rows.length; for (let r = 0; r < it.nrows; r++) rows.push({ cells: {}, grid: !it.loose }); for (const c of it.cells) { rows[base + c.r].cells[c.c] = plain(c.lines); if (c.cs > 1 || c.rs > 1) (rows.merges ||= []).push([base + c.r, c.c, base + c.r + c.rs - 1, c.c + c.cs - 1]) } rows.widths ||= it.cols }
  }
  return rows
}
const col = n => { let s = ''; for (n++; n; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s }
export function toXlsx(model) {
  const parts = {}, sheets = []
  model.forEach((pg, i) => {
    const rows = sheetRows(pg)
    let d = ''
    rows.forEach((r, ri) => {
      d += `<row r="${ri + 1}">` + Object.keys(r.cells).map(Number).sort((a, b) => a - b).map(c => {
        const v = r.cells[c], n = asNumber(v), ref = col(c) + (ri + 1), st = r.grid ? ' s="1"' : ''
        return !v ? (r.grid ? `<c r="${ref}"${st}/>` : '') : n != null ? `<c r="${ref}"${st}><v>${n}</v></c>` : `<c r="${ref}"${st} t="inlineStr"><is><t xml:space="preserve">${x(v)}</t></is></c>`
      }).join('') + '</row>'
    })
    const cols = rows.widths ? `<cols>${rows.widths.map((w, k) => `<col min="${k + 1}" max="${k + 1}" width="${Math.min(80, Math.max(8, w / 5.2)).toFixed(1)}" customWidth="1"/>`).join('')}</cols>` : '<cols><col min="1" max="1" width="60" customWidth="1"/></cols>'
    parts[`xl/worksheets/sheet${i + 1}.xml`] = HEAD + `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${cols}<sheetData>${d}</sheetData>${rows.merges ? `<mergeCells count="${rows.merges.length}">${rows.merges.map(m => `<mergeCell ref="${col(m[1])}${m[0] + 1}:${col(m[3])}${m[2] + 1}"/>`).join('')}</mergeCells>` : ''}</worksheet>`
    sheets.push(`<sheet name="Page ${i + 1}" sheetId="${i + 1}" r:id="s${i + 1}"/>`)
  })
  return zip({
    '[Content_Types].xml': types([['/xl/workbook.xml', 'spreadsheetml.sheet.main'], ['/xl/styles.xml', 'spreadsheetml.styles'], ...model.map((_, i) => [`/xl/worksheets/sheet${i + 1}.xml`, 'spreadsheetml.worksheet'])]),
    '_rels/.rels': rels([['r1', 'officeDocument', 'xl/workbook.xml']]),
    'xl/workbook.xml': HEAD + `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${REL}"><sheets>${sheets.join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': rels([...model.map((_, i) => ['s' + (i + 1), 'worksheet', `worksheets/sheet${i + 1}.xml`]), ['st', 'styles', 'styles.xml']]),
    'xl/styles.xml': HEAD + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="2"><border/><border><left style="thin"/><right style="thin"/><top style="thin"/><bottom style="thin"/></border></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf xfId="0"/><xf xfId="0" borderId="1" applyBorder="1" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>', ...parts,
  })
}
export function toCsv(model) {
  const q = v => /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v
  return model.map(pg => sheetRows(pg).map(r => { const n = Math.max(-1, ...Object.keys(r.cells).map(Number)); return Array.from({ length: n + 1 }, (_, i) => q(r.cells[i] || '')).join(',') }).join('\r\n')).join('\r\n\r\n')
}

/* ---------- Markdown ---------- */
export function toMarkdown(model) {
  const body = bodySize(model), mdRun = r => { const t = r.text, c = t.trim(); if (!c || !(r.bold || r.italic)) return t; const m = r.bold && r.italic ? '***' : r.bold ? '**' : '*'; return t.replace(c, m + c + m) }
  return model.map(pg => pg.items.map(it => {
    if (it.type === 'para') { const lv = level(it, body); return lv ? '#'.repeat(lv) + ' ' + it.text : it.runs.map(mdRun).join('').trim().replace(/^[•●▪◦‣■]\s*/, '- ') }
    if (it.type !== 'table') return ''
    const g = Array.from({ length: it.nrows }, () => Array(it.ncols).fill(''))
    for (const c of it.cells) g[c.r][c.c] = plain(c.lines).replace(/\n/g, ' ').replace(/\|/g, '\\|')
    return [g[0], g[0].map(() => '---'), ...g.slice(1)].map(r => '| ' + r.join(' | ') + ' |').join('\n')
  }).filter(Boolean).join('\n\n')).join('\n\n') + '\n'
}

/* ---------- PowerPoint: one picture per slide, page text in the notes field of the picture ---------- */
export function toPptx(pages) {
  const E = 12700, first = pages[0], W = Math.round(first.w * E), H = Math.round(first.h * E)
  const ns = `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${REL}" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"`
  const tree = inner => `<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${inner}</p:spTree></p:cSld>`
  const parts = {}
  pages.forEach((p, i) => {
    const k = Math.min(W / p.w, H / p.h), cx = Math.round(p.w * k), cy = Math.round(p.h * k)
    parts[`ppt/media/image${i + 1}.jpg`] = p.image
    parts[`ppt/slides/slide${i + 1}.xml`] = HEAD + `<p:sld ${ns}>${tree(`<p:pic><p:nvPicPr><p:cNvPr id="2" name="Page ${i + 1}" descr="${x(p.notes.trim().slice(0, 4000))}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="r2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="${Math.round((W - cx) / 2)}" y="${Math.round((H - cy) / 2)}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`)}</p:sld>`
    parts[`ppt/slides/_rels/slide${i + 1}.xml.rels`] = rels([['r1', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['r2', 'image', `../media/image${i + 1}.jpg`]])
  })
  const clr = ['dk1:000000', 'lt1:FFFFFF', 'dk2:333333', 'lt2:EEEEEE', 'accent1:2E7D6B', 'accent2:C2571A', 'accent3:5B6ABF', 'accent4:B08900', 'accent5:3B8EA5', 'accent6:8A4F7D', 'hlink:0563C1', 'folHlink:954F72'].map(c => { const [n, v] = c.split(':'); return `<a:${n}><a:srgbClr val="${v}"/></a:${n}>` }).join('')
  const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>', font = '<a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/>'
  return zip({
    '[Content_Types].xml': types([['/ppt/presentation.xml', 'presentationml.presentation.main'], ['/ppt/slideMasters/slideMaster1.xml', 'presentationml.slideMaster'], ['/ppt/slideLayouts/slideLayout1.xml', 'presentationml.slideLayout'], ['/ppt/theme/theme1.xml', 'theme'], ...pages.map((_, i) => [`/ppt/slides/slide${i + 1}.xml`, 'presentationml.slide'])]),
    '_rels/.rels': rels([['r1', 'officeDocument', 'ppt/presentation.xml']]),
    'ppt/presentation.xml': HEAD + `<p:presentation ${ns}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="m1"/></p:sldMasterIdLst><p:sldIdLst>${pages.map((_, i) => `<p:sldId id="${256 + i}" r:id="s${i + 1}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${W}" cy="${H}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': rels([['m1', 'slideMaster', 'slideMasters/slideMaster1.xml'], ['t1', 'theme', 'theme/theme1.xml'], ...pages.map((_, i) => ['s' + (i + 1), 'slide', `slides/slide${i + 1}.xml`])]),
    'ppt/slideMasters/slideMaster1.xml': HEAD + `<p:sldMaster ${ns}>${tree('')}<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="r1"/></p:sldLayoutIdLst></p:sldMaster>`,
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': rels([['r1', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['r2', 'theme', '../theme/theme1.xml']]),
    'ppt/slideLayouts/slideLayout1.xml': HEAD + `<p:sldLayout ${ns} type="blank">${tree('')}</p:sldLayout>`,
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels': rels([['r1', 'slideMaster', '../slideMasters/slideMaster1.xml']]),
    'ppt/theme/theme1.xml': HEAD + `<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Plain"><a:themeElements><a:clrScheme name="Plain">${clr}</a:clrScheme><a:fontScheme name="Plain"><a:majorFont>${font}</a:majorFont><a:minorFont>${font}</a:minorFont></a:fontScheme><a:fmtScheme name="Plain"><a:fillStyleLst>${fill.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${`<a:ln w="6350">${fill}</a:ln>`.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fill.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`,
    ...parts,
  })
}
