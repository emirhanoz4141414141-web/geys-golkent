// Self-host the pinned PDF.js display layer, worker and rendering resources.
import {cp, mkdir, readFile, writeFile} from 'node:fs/promises'
import {resolve,join} from 'node:path'
const source=resolve('node_modules/pdfjs-dist')
const {version}=JSON.parse(await readFile(join(source,'package.json'),'utf8'))
if(version!=='6.5.438')throw new Error('Unexpected PDF.js version: '+version)
const target=resolve('public/pdfjs',version)
await mkdir(target,{recursive:true})
for(const file of ['pdf.min.mjs','pdf.worker.min.mjs'])await cp(join(source,'legacy/build',file),join(target,file))
for(const dir of ['cmaps','standard_fonts','wasm','iccs'])await cp(join(source,dir),join(target,dir),{recursive:true})
await cp(join(source,'LICENSE'),join(target,'LICENSE'))
await writeFile(join(target,'loader.mjs'),"import * as pdfjs from './pdf.min.mjs';\nwindow.__golkentPdf6=pdfjs;\n")
console.log('Prepared self-hosted PDF.js '+version)
