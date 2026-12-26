// 把 docs/AI对话快照-2026-12-27.html 里的 4 段对话（迭代 ⑤–⑧）分别渲染成 PNG，
// 并导出整页 PDF：docs/AI对话Prompt快照-2026-12-27.pdf
const { chromium } = require('playwright-core')
const path = require('path')
const fs = require('fs')

;(async () => {
  const b = await chromium.launch({ channel: 'msedge', headless: true })
  const ctx = await b.newContext({ viewport: { width: 1000, height: 1200 }, deviceScaleFactor: 2 })
  const p = await ctx.newPage()
  const htmlPath = path.resolve(__dirname, '../docs/AI对话快照-2026-12-27.html')
  await p.goto('file://' + htmlPath, { waitUntil: 'load' })
  await p.waitForSelector('.chat-window', { timeout: 10000 })

  const files = ['05-内容侧.png', '06-深色模式.png', '07-交互反馈8项.png', '08-AI提效4项.png']
  const wins = p.locator('.chat-window')
  const n = await wins.count()
  console.log('chat-windows =', n)
  if (n !== files.length) throw new Error('段落数量与文件名不匹配')

  const outDir = path.resolve(__dirname, '../docs/screenshots')
  fs.mkdirSync(outDir, { recursive: true })
  for (let i = 0; i < n; i++) {
    const el = wins.nth(i)
    const target = path.join(outDir, files[i])
    await el.screenshot({ path: target })
    const box = await el.boundingBox()
    console.log('saved', files[i], Math.round(box.width) + 'x' + Math.round(box.height))
  }

  const p2 = await b.newPage()
  await p2.goto('file://' + htmlPath, { waitUntil: 'load' })
  await p2.pdf({
    path: path.resolve(__dirname, '../docs/AI对话Prompt快照-2026-12-27.pdf'),
    format: 'A4',
    printBackground: true,
    margin: { top: '10mm', bottom: '10mm', left: '8mm', right: '8mm' },
    scale: 0.72
  })
  console.log('saved docs/AI对话Prompt快照-2026-12-27.pdf')
  await b.close()
})().catch(e => { console.error('ERR', e); process.exit(1) })
