// 校园委托 · SQLite 存储层（零依赖，基于 Node 22 内置 node:sqlite）
// 设计目标：db.data 仍是内存缓存，filterFor / buildPatch / applyChanges 等逻辑零改动。
// 关键约束：不在本文件硬编码集合列表——集合名从 db.data 动态发现，
//           这样"新增集合要同步改四处"不会因为引入 SQL 而变成五处。
const fs = require('fs')
const path = require('path')
const { DatabaseSync } = require('node:sqlite')

const TABLE_PREFIX = 'c_'   // 集合表名前缀，和 kv 元数据表区分
const META_VERSION = 'version'

function pkOf(rec) {
  if (!rec) return ''
  if (rec.id !== undefined && rec.id !== null) return String(rec.id)
  if (rec.key !== undefined && rec.key !== null) return String(rec.key)
  return ''
}

function quoteIdent(s) {
  // 表名只允许 [A-Za-z0-9_]，来自 COLLECTIONS，理论上都合法；这里防御性校验
  const name = String(s || '')
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(name)) throw new Error('非法集合名: ' + name)
  return name
}

class SqlStore {
  constructor(file) {
    this.file = file
    this.db = null
  }

  open() {
    const dir = path.dirname(this.file)
    if (dir && !fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
    this.db = new DatabaseSync(this.file)
    this.db.exec('PRAGMA journal_mode = WAL')
    this.db.exec('PRAGMA synchronous = NORMAL')
    this.db.exec('CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)')
  }

  close() {
    if (!this.db) return
    try {
      this.db.close()
    } catch (e) {
      /* 忽略 */
    }
    this.db = null
  }

  tableOf(name) {
    return TABLE_PREFIX + quoteIdent(name)
  }

  // 从内存快照写 SQL：单事务「清空各集合表 + 批量插入」，保证原子一致。
  // data 里的标量（如 seq）进 kv；数组进各自的表。
  saveAll(snapshot) {
    if (!this.db || !snapshot) return
    const version = snapshot.version
    const data = snapshot.data || {}
    const names = Object.keys(data).filter((k) => Array.isArray(data[k]))

    this.db.exec('BEGIN')
    try {
      // 清掉当前已知的所有集合表（含这次不再出现的集合），再重建
      const existing = this.db
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE ?")
        .all(TABLE_PREFIX + '%')
      existing.forEach((row) => this.db.exec('DELETE FROM ' + row.name))

      names.forEach((name) => {
        const table = this.tableOf(name)
        this.db.exec(
          'CREATE TABLE IF NOT EXISTS ' + table + ' (pk TEXT PRIMARY KEY, json TEXT NOT NULL)'
        )
        const stmt = this.db.prepare('INSERT OR REPLACE INTO ' + table + ' (pk, json) VALUES (?, ?)')
        data[name].forEach((rec) => {
          const pk = pkOf(rec)
          if (!pk) return
          stmt.run(pk, JSON.stringify(rec))
        })
      })

      // 标量：除数组外的字段全部写进 kv（version 单独存）
      const kvRows = []
      kvRows.push([META_VERSION, String(version)])
      Object.keys(data).forEach((k) => {
        if (Array.isArray(data[k])) return
        if (data[k] === undefined) return
        kvRows.push([k, JSON.stringify(data[k])])
      })
      const kvStmt = this.db.prepare('INSERT OR REPLACE INTO kv (k, v) VALUES (?, ?)')
      kvRows.forEach((r) => kvStmt.run(r[0], r[1]))
      this.db.exec('COMMIT')
    } catch (e) {
      try {
        this.db.exec('ROLLBACK')
      } catch (e2) {
        /* 忽略 */
      }
      throw e
    }
  }

  // 读回 {version, data}；空库返回 null（由调用方决定回退 data.json）
  loadAll() {
    if (!this.db) return null
    let version = 0
    const scalars = {}
    this.db
      .prepare('SELECT k, v FROM kv')
      .all()
      .forEach((row) => {
        if (row.k === META_VERSION) {
          version = Number(row.v) || 1
          return
        }
        try {
          scalars[row.k] = JSON.parse(row.v)
        } catch (e) {
          /* 忽略损坏的标量 */
        }
      })

    const tables = this.db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE ?")
      .all(TABLE_PREFIX + '%')
    const data = Object.assign({}, scalars)
    tables.forEach((row) => {
      const name = row.name.slice(TABLE_PREFIX.length)
      const list = []
      this.db
        .prepare('SELECT json FROM ' + row.name)
        .all()
        .forEach((r) => {
          try {
            list.push(JSON.parse(r.json))
          } catch (e) {
            /* 忽略损坏记录，不让它拖垮整个库 */
          }
        })
      data[name] = list
    })

    if (!Object.keys(data).length && !version) return null
    return { version: version, data: data }
  }

  // 供迁移脚本与自检使用：各集合条数
  counts() {
    if (!this.db) return {}
    const out = {}
    this.db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE ?")
      .all(TABLE_PREFIX + '%')
      .forEach((row) => {
        const name = row.name.slice(TABLE_PREFIX.length)
        out[name] = this.db.prepare('SELECT COUNT(*) AS n FROM ' + row.name).get().n
      })
    return out
  }
}

module.exports = { SqlStore, pkOf }
