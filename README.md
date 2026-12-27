# All-in-One PDF & Scanner

PDF tools, text recognition and a document scanner in **one HTML file** that runs entirely on your own device.

**To use it:** download [`AllInOnePDF.html`](AllInOnePDF.html) and open it in a browser. There is nothing to install, no account, and it works with the internet switched off.

## What it does

| | |
|---|---|
| **Scan and read** | Scan with the camera or from photos (finds the page edges, corrects the angle, removes shadows), read text from scans (OCR) in English, Spanish, French, German, Portuguese and Hindi, clean up scanned PDFs, read and make QR codes and barcodes |
| **Organise pages** | Merge, arrange, split, extract, remove, rotate, mix fronts and backs, several pages per sheet, booklet, cut double pages |
| **Edit and sign** | Change existing text, add text, highlight, draw, shapes, pictures, notes, links, signatures, form filling, watermark, page numbers, headers and Bates stamps, crop, page size, letterhead, bookmarks, greyscale and dark pages |
| **Convert to PDF** | Pictures, Word, Excel, PowerPoint, EPUB, HTML, Markdown, CSV, text |
| **Convert from PDF** | Word, Excel, CSV, PowerPoint, PNG, JPG, WebP, SVG, text, Markdown, HTML, embedded pictures |
| **Protect** | AES-256 passwords and permissions, remove a password you know, real redaction (the content is deleted, not covered), remove hidden data, flatten |
| **Shrink and fix** | Reduce file size (also to a target size), repair, edit properties, attachments, compare two versions |

## Privacy

The page carries a content security policy that blocks every kind of network request, so the browser itself stops files from leaving your device. `test/app.test.mjs` checks this. Signatures and preferences you choose to keep are stored in that browser only.

## Good to know

- Works in Chrome and Edge 110+, Firefox 114+ and Safari 16.4+. It has been tested in Chromium only.
- The scanner uses a camera or photos. Browsers cannot drive a USB or network flatbed scanner, so scan to a file first and open that.
- If a browser refuses camera access to a page opened from disk, use **Choose photos**, or put the file on any HTTPS address.
- Word, Excel and PowerPoint conversion keeps text, tables, pictures and basic styling. Complex layouts are simplified.
- More OCR languages: choose *Add a language file* and pick a Tesseract `.traineddata` file, or build with `--langs`.

## How it is built

The file holds four WebAssembly modules, compressed and stored as text, next to the JavaScript that starts them. All were compiled with Emscripten.

| Module | Job |
|---|---|
| MuPDF | opening, drawing, editing and saving PDFs |
| Tesseract | text recognition |
| ZXing | QR codes and barcodes |
| `native/scan.c` | page edge detection, perspective, lighting, black and white, straightening (written for this project) |

```bash
npm install
```
```bash
npm run build
```
```bash
npm test
```

`node build.mjs --langs eng,hin` chooses the built-in OCR languages; any `@tesseract.js-data/*` package you install can be used. `npm run build:native` recompiles the scanner module and needs Emscripten.

- `src/engine` PDF operations (run in a worker), `src/ocr` and `src/vision` the other workers
- `src/office` Word, Excel and PowerPoint reading
- `src/app` the interface, one file per screen in `src/app/views`, the list of tools in `src/app/tools.js`

## Licence

AGPL-3.0-or-later, because the app contains [MuPDF](https://mupdf.com), which is AGPL. You may use, change and share it if you share the source under the same licence. A closed-source product needs a commercial MuPDF licence from Artifex.

Other parts: Tesseract and ZXing-C++ (Apache-2.0), fflate (MIT), Lucide icons (ISC), Noto Sans, Archivo, Caveat and Great Vibes fonts (OFL-1.1), DejaVu Sans symbols (Bitstream Vera).
