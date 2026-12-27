// Tiny call/response layer shared by the workers. Heavy jobs yield between pages so viewing and cancelling stay responsive.
export function serve(api) {
  const stopped = new Set(), chan = new MessageChannel(), waiting = []
  chan.port1.onmessage = () => waiting.shift()?.()
  const yieldNow = () => new Promise(r => { waiting.push(r); chan.port2.postMessage(0) })
  self.onmessage = async e => {
    const { i, fn, a, stop } = e.data
    if (stop) return void stopped.add(stop)
    let last = 0
    const ctx = {
      progress(done, total, label) { const t = performance.now(); if (t - last > 60 || done === total) { last = t; self.postMessage({ i, p: [done, total, label] }) } },
      async tick() { await yieldNow(); if (stopped.has(i)) { stopped.delete(i); throw Object.assign(new Error('Stopped.'), { code: 'stopped' }) } },
    }
    try {
      const r = await api[fn](a, ctx), move = new Set()
      const scan = (v, d) => { if (!v || typeof v !== 'object' || d > 4) return; if (ArrayBuffer.isView(v)) { if (v.byteLength > 4096 && v.byteLength === v.buffer.byteLength) move.add(v.buffer); return } if (typeof ImageBitmap !== 'undefined' && v instanceof ImageBitmap) return void move.add(v); if (v instanceof Blob) return; for (const k of Object.keys(v)) scan(v[k], d + 1) }
      scan(r, 0)
      self.postMessage({ i, ok: true, r }, [...move])
    } catch (err) {
      self.postMessage({ i, ok: false, e: { message: String(err?.message || err), code: err?.code || '', stack: err?.stack || '' } })
    }
  }
  self.postMessage({ ready: true })
}
