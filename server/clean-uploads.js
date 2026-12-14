// 独立清理脚本（可挂 crontab）：node server/clean-uploads.js [--dry-run] [--hours=24]
// 直接读 server/data.json 取引用，不依赖运行中的服务，也不写任何业务数据。
const fs = require('fs')
const path = require('path')
const Cleaner = require('./upload-cleaner.js')

const ROOT = __dirname
const UPLOAD_DIR = path.join(ROOT, 'uploads')
const DATA_FILE = path.join(ROOT, 'data.json')
const args = process.argv.slice(2)
const dryRun = args.indexOf('--dry-run') >= 0
const hourArg = args.find((a) => a.indexOf('--hours=') === 0)
const graceMs = hourArg ? Number(hourArg.slice(8)) * 3600000 : Cleaner.DEFAULT_GRACE_MS

let data = {}
try {
  data = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'))
} catch (e) {
  console.error('读取 data.json 失败：', e.message)
  process.exit(1)
}

const r = Cleaner.clean(UPLOAD_DIR, data, { dryRun, graceMs })
console.log(JSON.stringify(r, null, 2))
if (r.errors.length) process.exitCode = 1
