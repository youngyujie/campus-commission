// 校园委托 · uploads 图片清理（零依赖）
// 设计目标：
//   1. 递归扫描整个 db.data 里的 /uploads/... 引用，不硬编码集合与字段名——
//      以后新增集合/字段不用回来改这里（不制造"第五处"）。
//   2. 宽限期：刚上传、还没写进记录的图片不能立刻删。按文件 mtime 算，默认 24 小时。
//   3. 白名单文件名：只处理 uploads/YYYYMM/<sha1>.<ext>，绝不碰目录里的其他文件。
//   4. 只删文件，不改业务数据、不碰 commit()/版本号，因此不影响增量同步与脱敏。
const fs = require('fs')
const path = require('path')

const FILE_RE = /^\d{6}[/\\][a-f0-9]{40}\.(jpg|jpeg|png|webp|gif)$/i
const URL_RE = /\/uploads\/(\d{6}\/[a-f0-9]{40}\.(?:jpg|jpeg|png|webp|gif))/gi
const DEFAULT_GRACE_MS = 24 * 60 * 60 * 1000

// 递归收集所有被引用的图片相对路径（YYYYMM/hash.ext）
function collectRefs(node, out) {
  out = out || new Set()
  if (typeof node === 'string') {
    URL_RE.lastIndex = 0
    let m
    while ((m = URL_RE.exec(node))) out.add(m[1].replace(/\\/g, '/').toLowerCase())
  } else if (Array.isArray(node)) {
    node.forEach((x) => collectRefs(x, out))
  } else if (node && typeof node === 'object') {
    Object.keys(node).forEach((k) => collectRefs(node[k], out))
  }
  return out
}

// 扫描 uploads 目录，返回符合白名单的文件列表 [{ rel, abs, mtimeMs, size }]
function scanFiles(dir) {
  const out = []
  let months = []
  try {
    months = fs.readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && /^\d{6}$/.test(e.name))
  } catch (e) {
    return out
  }
  months.forEach((month) => {
    let names = []
    try {
      names = fs.readdirSync(path.join(dir, month.name), { withFileTypes: true })
    } catch (e) {
      return
    }
    names.forEach((e) => {
      if (!e.isFile()) return
      const rel = month.name + '/' + e.name
      if (!FILE_RE.test(rel)) return
      const abs = path.join(dir, month.name, e.name)
      try {
        const st = fs.statSync(abs)
        out.push({ rel: rel.toLowerCase(), abs, mtimeMs: st.mtimeMs, size: st.size })
      } catch (e) {
        /* 文件刚好被删，跳过 */
      }
    })
  })
  return out
}

// 执行清理。opts: { dryRun, graceMs, now }
// 返回 { scanned, referenced, kept, deleted, freedBytes, dryRun, errors }
function clean(dir, data, opts) {
  opts = opts || {}
  const now = Number(opts.now) || Date.now()
  const graceMs = Number.isFinite(opts.graceMs) ? opts.graceMs : DEFAULT_GRACE_MS
  const refs = collectRefs(data)
  const files = scanFiles(dir)
  const result = {
    scanned: files.length,
    referenced: refs.size,
    kept: 0,
    deleted: 0,
    freedBytes: 0,
    dryRun: !!opts.dryRun,
    errors: [],
  }
  files.forEach((f) => {
    const inUse = refs.has(f.rel)
    const tooNew = now - f.mtimeMs < graceMs
    if (inUse || tooNew) {
      result.kept++
      return
    }
    if (!opts.dryRun) {
      try {
        fs.unlinkSync(f.abs)
      } catch (e) {
        result.errors.push(f.rel + ': ' + e.message)
        result.kept++
        return
      }
    }
    result.deleted++
    result.freedBytes += f.size
  })
  return result
}

// 供 /api/health 展示：不删任何文件，只统计
function stats(dir) {
  const files = scanFiles(dir)
  return {
    files: files.length,
    bytes: files.reduce((s, f) => s + f.size, 0),
  }
}

module.exports = { collectRefs, scanFiles, clean, stats, DEFAULT_GRACE_MS }
