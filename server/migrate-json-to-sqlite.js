// data.json → SQLite 一次性迁移工具（零依赖）
// 用法：node server/migrate-json-to-sqlite.js [--force]
//   --force：目标 sqlite 已存在时也覆盖（默认拒绝覆盖，防误操作）
const fs = require('fs')
const path = require('path')
const { SqlStore } = require('./db.js')

const ROOT = __dirname
const JSON_FILE = path.join(ROOT, 'data.json')
const SQL_FILE = path.join(ROOT, 'data.sqlite')
const force = process.argv.indexOf('--force') >= 0

function main() {
  if (!fs.existsSync(JSON_FILE)) {
    console.error('找不到 data.json：' + JSON_FILE)
    process.exit(1)
  }
  if (fs.existsSync(SQL_FILE) && !force) {
    console.error('目标已存在：' + SQL_FILE + '（如确认覆盖请加 --force）')
    process.exit(1)
  }

  const raw = JSON.parse(fs.readFileSync(JSON_FILE, 'utf8'))
  if (!raw || typeof raw !== 'object' || !raw.data) throw new Error('data.json 结构不正确')

  if (fs.existsSync(SQL_FILE)) fs.unlinkSync(SQL_FILE)
  // WAL 模式的附属文件一并清掉，避免旧 WAL 污染新库
  ;['-wal', '-shm'].forEach((suf) => {
    const f = SQL_FILE + suf
    if (fs.existsSync(f)) fs.unlinkSync(f)
  })

  const store = new SqlStore(SQL_FILE)
  store.open()
  try {
    store.saveAll({ version: Number(raw.version) || 1, data: raw.data })
  } finally {
    store.close()
  }

  // 校验：重新读回，逐集合比对条数
  const check = new SqlStore(SQL_FILE)
  check.open()
  let ok = true
  try {
    const back = check.loadAll()
    if (!back) {
      console.error('校验失败：读回为空')
      process.exit(1)
    }
    console.log('SQLite 已生成，version =', back.version)
    console.log('集合'.padEnd(16), 'data.json', 'SQLite', '结果')
    Object.keys(raw.data).forEach((name) => {
      const expected = Array.isArray(raw.data[name]) ? raw.data[name].length : 1
      const actual = Array.isArray(back.data[name]) ? back.data[name].length : back.data[name] !== undefined ? 1 : 0
      const pass = expected === actual
      if (!pass) ok = false
      console.log(name.padEnd(16), String(expected).padStart(9), String(actual).padStart(6), pass ? 'OK' : 'FAIL')
    })
    if (back.version !== (Number(raw.version) || 1)) {
      ok = false
      console.log('version 不一致', back.version)
    }
  } finally {
    check.close()
  }
  console.log(ok ? '\n迁移校验通过' : '\n迁移校验失败')
  process.exit(ok ? 0 : 1)
}

main()
