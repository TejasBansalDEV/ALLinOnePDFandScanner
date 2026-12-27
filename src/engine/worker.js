import * as ops from './ops.js'
import { setFonts } from './pdfkit.js'
import { serve } from '../rpc-worker.js'
setFonts(self.$boot.fonts)
serve(ops)
