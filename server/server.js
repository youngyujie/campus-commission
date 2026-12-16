// 校园委托 · 后端服务
// 纯 Node，零依赖：一个进程同时提供 API 和网页
// 数据存 data.json（原子写 + fsync + 定时备份到 backups/）
// 安全：① 所有 /api/*（除 ping）都要带访问口令 x-cc-key
//       ② 密码 scrypt 加盐哈希，服务端不可逆，password 字段永不下发
//       ③ 接口按 IP 限流，登录失败 5 次锁定 10 分钟
//       ④ 会话 token 为 HMAC 签名，带 7 天有效期

const http = require('http')
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const zlib = require('zlib')
const { SqlStore } = require('./db.js')
const AI = require('./ai.js')
const UploadCleaner = require('./upload-cleaner.js')
const Pay = require('./pay.js')

const PORT = Number(process.env.PORT) || 3000
const ROOT = __dirname
const DATA_FILE = path.join(ROOT, 'data.json')
const SQL_FILE = path.join(ROOT, 'data.sqlite')
const KEY_FILE = path.join(ROOT, 'access-key.txt')
const PUBLIC_DIR = path.join(ROOT, 'public')
const UPLOAD_DIR = path.join(ROOT, 'uploads')
const BACKUP_DIR = path.join(ROOT, 'backups')

// 上传限制：单张图片 3MB（base64 后约 4MB），只收常见图片格式
const MAX_UPLOAD_BYTES = 3 * 1024 * 1024
const UPLOAD_MIME = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif'
}

// 文件头校验：光看 Content-Type 不够，防止把别的文件改名成图片传上来
function looksLikeImage(buf, mime) {
  if (!buf || buf.length < 12) return false
  const b = buf
  if (mime === 'image/jpeg' || mime === 'image/jpg') return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff
  if (mime === 'image/png') return b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47
  if (mime === 'image/gif') return b.slice(0, 4).toString('ascii') === 'GIF8'
  if (mime === 'image/webp') {
    return b.slice(0, 4).toString('ascii') === 'RIFF' && b.slice(8, 12).toString('ascii') === 'WEBP'
  }
  return false
}

// 需要同步的集合（sessionUserId 是设备本地的，不参与同步）
const COLLECTIONS = [
  'users',
  'tasks',
  'messages',
  'reviews',
  'notifications',
  'disputes',
  'announcements',
  'portfolios',
  'favorites',
  'reports',
  'friends',
  'ledger',
  'payments',
  'categories'
]

// SSE 在线连接：{ res, uid, ts, timer, dead }。
// 只在内存里，进程重启后客户端靠 EventSource 自动重连 + 首次 open 补拉恢复。
const sseClients = new Set()
const SSE_MAX_CLIENTS = 200

// ---------------- 访问口令 ----------------
let ACCESS_KEY = ''

// 站点所有者手机号：注册或登录时自动获得管理员身份
// 可用 OWNER_PHONE 环境变量覆盖（多个用英文逗号分隔）
const OWNER_PHONES = String(process.env.OWNER_PHONE || '17381081281')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)

function isOwnerPhone(phone) {
  const p = String(phone || '').trim()
  return !!p && OWNER_PHONES.indexOf(p) >= 0
}

function randomKey() {
  const chars = 'abcdefghijkmnpqrstuvwxyz23456789'
  const buf = crypto.randomBytes(8)
  let s = ''
  for (let i = 0; i < 8; i++) s += chars[buf[i] % chars.length]
  return s
}

// 填 off / none / open 表示「不设口令，任何人可访问」
const OFF_WORDS = ['off', 'none', 'open', '0', 'false']

function isOff(v) {
  return OFF_WORDS.indexOf(String(v || '').trim().toLowerCase()) >= 0
}

function loadKey() {
  const env = String(process.env.ACCESS_KEY || '').trim()
  if (env) {
    if (isOff(env)) {
      ACCESS_KEY = ''
      return
    }
    ACCESS_KEY = env
    return
  }
  try {
    if (fs.existsSync(KEY_FILE)) {
      const k = fs.readFileSync(KEY_FILE, 'utf8').trim()
      if (k) {
        if (isOff(k)) {
          ACCESS_KEY = ''
          return
        }
        ACCESS_KEY = k
        return
      }
    }
  } catch (e) {
    /* 忽略 */
  }
  ACCESS_KEY = randomKey()
  fs.writeFileSync(KEY_FILE, ACCESS_KEY + '\n')
}

function keyOk(req, parsed) {
  if (!ACCESS_KEY) return true
  const h = String(req.headers['x-cc-key'] || '').trim()
  const q = String(parsed.searchParams.get('key') || '').trim()
  return h === ACCESS_KEY || q === ACCESS_KEY
}

// ---------------- 密码：scrypt 加盐哈希 ----------------
// 存储格式：scrypt$N$r$p$salt(hex)$hash(hex)
// 老数据是明文，启动时自动升级一次；之后内存与 data.json 里都不再有明文密码。
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 32, saltlen: 16 }

function hashPassword(pwd) {
  const salt = crypto.randomBytes(SCRYPT.saltlen)
  const key = crypto.scryptSync(String(pwd), salt, SCRYPT.keylen, {
    N: SCRYPT.N,
    r: SCRYPT.r,
    p: SCRYPT.p,
    maxmem: 64 * 1024 * 1024
  })
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('hex'), key.toString('hex')].join('$')
}

function isHashedPassword(v) {
  return typeof v === 'string' && v.indexOf('scrypt$') === 0
}

// 返回 { ok, legacy }：legacy=true 表示命中老明文，调用方应顺手升级成哈希
function verifyPassword(input, stored) {
  const raw = String(input === undefined || input === null ? '' : input)
  const saved = String(stored === undefined || stored === null ? '' : stored)
  if (!isHashedPassword(saved)) {
    return { ok: saved === raw, legacy: true }
  }
  const parts = saved.split('$')
  if (parts.length !== 6) return { ok: false, legacy: false }
  const N = Number(parts[1])
  const r = Number(parts[2])
  const p = Number(parts[3])
  if (!N || !r || !p) return { ok: false, legacy: false }
  let expect
  try {
    expect = Buffer.from(parts[5], 'hex')
  } catch (e) {
    return { ok: false, legacy: false }
  }
  let actual
  try {
    actual = crypto.scryptSync(raw, Buffer.from(parts[4], 'hex'), expect.length, {
      N,
      r,
      p,
      maxmem: 64 * 1024 * 1024
    })
  } catch (e) {
    return { ok: false, legacy: false }
  }
  if (actual.length !== expect.length) return { ok: false, legacy: false }
  try {
    return { ok: crypto.timingSafeEqual(actual, expect), legacy: false }
  } catch (e) {
    return { ok: false, legacy: false }
  }
}

// 启动时把历史明文密码批量升级为哈希
function upgradeLegacyPasswords() {
  if (!db.data || !Array.isArray(db.data.users)) return 0
  let n = 0
  db.data.users.forEach((u) => {
    if (!u || !u.password) return
    if (isHashedPassword(u.password)) return
    u.password = hashPassword(u.password)
    n++
  })
  if (n > 0) {
    commit()
    console.log('[安全] 已将 ' + n + ' 个账号的明文密码升级为 scrypt 哈希')
  }
  return n
}

// ---------------- 限流与登录锁定 ----------------
const RATE_WINDOW_MS = 60 * 1000
const RATE_MAX = Number(process.env.CC_RATE_MAX) || 300 // 每 IP 每分钟
const LOGIN_MAX_FAIL = 5

// 图片清理：默认 24 小时宽限期；CC_UPLOAD_CLEAN_INTERVAL_MS=0 可关闭自动清理
const UPLOAD_GRACE_MS = Number(process.env.CC_UPLOAD_GRACE_HOURS) >= 0
  ? Number(process.env.CC_UPLOAD_GRACE_HOURS) * 3600000
  : UploadCleaner.DEFAULT_GRACE_MS
const UPLOAD_CLEAN_INTERVAL_MS = Number(process.env.CC_UPLOAD_CLEAN_INTERVAL_MS) >= 0
  ? Number(process.env.CC_UPLOAD_CLEAN_INTERVAL_MS)
  : 6 * 3600000
const LOGIN_LOCK_MS = 10 * 60 * 1000

const rateBuckets = new Map() // ip -> { count, resetAt }
const loginFails = new Map() // ip|account -> { count, until }

function clientIp(req) {
  const xf = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()
  if (xf) return xf
  return (req.socket && (req.socket.remoteAddress || '')) || 'unknown'
}

// 令牌桶（简单计数窗口）。返回 false 表示这一分钟额度用完。
function rateOk(ip) {
  const now = Date.now()
  let b = rateBuckets.get(ip)
  if (!b || now > b.resetAt) {
    b = { count: 0, resetAt: now + RATE_WINDOW_MS }
    rateBuckets.set(ip, b)
  }
  b.count += 1
  // 顺手清理过期桶，避免 Map 无限增长
  if (rateBuckets.size > 5000) {
    rateBuckets.forEach((v, k) => {
      if (now > v.resetAt) rateBuckets.delete(k)
    })
  }
  return b.count <= RATE_MAX
}

function loginKey(req, account) {
  return clientIp(req) + '|' + String(account || '').trim().toLowerCase()
}

function loginLocked(key) {
  const rec = loginFails.get(key)
  if (!rec || !rec.until) return 0
  const left = rec.until - Date.now()
  if (left <= 0) {
    loginFails.delete(key)
    return 0
  }
  return left
}

function markLoginFail(key) {
  const now = Date.now()
  let rec = loginFails.get(key)
  if (!rec || (rec.until && now > rec.until)) rec = { count: 0, until: 0 }
  rec.count += 1
  if (rec.count >= LOGIN_MAX_FAIL) {
    rec.until = now + LOGIN_LOCK_MS
    rec.count = 0
  }
  loginFails.set(key, rec)
}

function clearLoginFail(key) {
  loginFails.delete(key)
}

// ---------------- 会话令牌 ----------------
// 无状态签名 token：签在 userId+时间戳上，服务端重启/重新部署后旧登录仍然有效。
// 旧版随机 token 仍保留在内存 sessions 里做兼容。
const sessions = new Map()
const SESSION_TTL = 7 * 24 * 3600 * 1000
const SESSION_SECRET = process.env.CC_SESSION_SECRET || 'campus-commission-session-v1'

function signPayload(payload) {
  return crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('hex').slice(0, 32)
}

function issueToken(userId) {
  const payload = String(userId) + '.' + Date.now()
  return payload + '.' + signPayload(payload)
}

function resolveSessionUser(uid) {
  if (!db.data || !Array.isArray(db.data.users)) return null
  const u = db.data.users.find((x) => x.id === uid)
  return u && u.status !== 'banned' ? u : null
}

function whoami(req) {
  const t = String(req.headers['x-cc-token'] || '').trim()
  if (!t) return null
  // 兼容旧版：内存里的随机 token
  const legacy = sessions.get(t)
  if (legacy) {
    if (Date.now() - legacy.ts > SESSION_TTL) {
      sessions.delete(t)
      return null
    }
    return resolveSessionUser(legacy.userId)
  }
  // 新版：u7.<时间戳>.<签名>
  const parts = t.split('.')
  if (parts.length !== 3) return null
  const uid = parts[0]
  const ts = Number(parts[1])
  const sig = parts[2]
  if (!uid || !Number.isFinite(ts) || !sig) return null
  if (Date.now() - ts > SESSION_TTL) return null
  const expect = signPayload(uid + '.' + parts[1])
  if (sig.length !== expect.length) return null
  try {
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expect))) return null
  } catch (e) {
    return null
  }
  return resolveSessionUser(uid)
}

// ---------------- 按人过滤 ----------------
// 公开字段：头像昵称这些别人本来就该看到的
const PUBLIC_USER_FIELDS = [
  'id',
  'nickname',
  'name',
  'avatar',
  'college',
  'credit',
  'skills',
  'bio',
  'role',
  'status',
  'accepting',
  'currentTitle'
]

// 只属于本人的集合：字段名 -> 判断归属
const OWNER_FIELD = {
  notifications: 'userId',
  ledger: 'userId',
  favorites: 'userId',
  reports: 'userId',
  portfolios: 'userId'
}

function mineOnly(list, uid) {
  return (list || []).filter((x) => x && x.userId === uid)
}

function relatedToMe(list, uid, fields) {
  return (list || []).filter((x) => x && fields.some((f) => x[f] === uid))
}

function filterFor(me) {
  const d = db.data
  const isAdmin = me && me.role === 'admin'
  const uid = me ? me.id : ''
  const out = {}

  out.seq = d.seq
  out.categories = d.categories || []
  out.announcements = d.announcements || []

  // 用户：所有人只给公开字段；本人给完整（去掉密码）
  out.users = (d.users || []).map((u) => {
    if (isAdmin || u.id === uid) {
      const c = Object.assign({}, u)
      delete c.password
      return c
    }
    const c = {}
    PUBLIC_USER_FIELDS.forEach((f) => {
      if (u[f] !== undefined) c[f] = u[f]
    })
    return c
  })

  // 委托：全部可见（大厅本来就是公开的），但别人的交付凭证不给
  out.tasks = (d.tasks || []).map((t) => {
    if (isAdmin || t.publisherId === uid || t.assigneeId === uid) return t
    const c = Object.assign({}, t)
    delete c.proof
    return c
  })

  // 私密：只有本人（管理员全见）
  if (isAdmin) {
    out.messages = d.messages || []
    out.notifications = d.notifications || []
    out.ledger = d.ledger || []
    out.payments = d.payments || []
    out.favorites = d.favorites || []
    out.reports = d.reports || []
    out.disputes = d.disputes || []
  } else {
    out.messages = relatedToMe(d.messages, uid, ['fromId', 'toId'])
    out.notifications = mineOnly(d.notifications, uid)
    out.ledger = mineOnly(d.ledger, uid)
    out.payments = mineOnly(d.payments, uid)
    out.favorites = mineOnly(d.favorites, uid)
    out.reports = mineOnly(d.reports, uid)
    // 申诉：自己提的，或自己那单的
    const myTaskIds = new Set(
      (d.tasks || []).filter((t) => t.publisherId === uid || t.assigneeId === uid).map((t) => t.id)
    )
    out.disputes = (d.disputes || []).filter((x) => x && (x.fromId === uid || myTaskIds.has(x.taskId)))
  }

  // 评价与好友：本来就在主页/大厅公开显示，保留全量（否则他人主页会空）
  out.reviews = d.reviews || []
  out.friends = d.friends || []
  out.portfolios = d.portfolios || []

  return out
}

// ---------------- 存储 ----------------
// 仍然是 data.json（零依赖、方便带走），但补齐了工程上该有的东西：
//   · 原子写：先写 .tmp，fsync 落盘，再 rename
//   · 崩溃恢复：data.json 读不出来时，自动回退到 backups/ 里最新的备份
//   · 滚动备份：启动时 + 每 50 次写入存一份，保留最近 10 份
//   · 变更日志：记录「哪个集合的哪条记录在第几版变了」，供增量同步使用
let db = { version: 1, data: null }
let lastSaveAt = 0
let saveCount = 0

const BACKUP_KEEP = 10
const BACKUP_EVERY = 50
const CHANGE_LOG_MAX = 4000

let changeLog = [] // [{ v, name, id, op }]，op: 'upsert' | 'remove'
let pendingChanges = []
let logBaseVersion = 0 // changeLog 覆盖到的最小版本；小于它的请求只能全量

function ensureDir(dir) {
  try {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
  } catch (e) {
    console.error('[存储] 创建目录失败', dir, e.message)
  }
}

function backupNow(tag) {
  if (!fs.existsSync(DATA_FILE)) return ''
  ensureDir(BACKUP_DIR)
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  const name =
    'data-' +
    d.getFullYear() +
    p(d.getMonth() + 1) +
    p(d.getDate()) +
    '-' +
    p(d.getHours()) +
    p(d.getMinutes()) +
    p(d.getSeconds()) +
    (tag ? '-' + tag : '') +
    '.json'
  const dst = path.join(BACKUP_DIR, name)
  try {
    fs.copyFileSync(DATA_FILE, dst)
    const list = fs
      .readdirSync(BACKUP_DIR)
      .filter((f) => f.indexOf('data-') === 0 && f.slice(-5) === '.json')
      .sort()
    while (list.length > BACKUP_KEEP) {
      const old = list.shift()
      try {
        fs.unlinkSync(path.join(BACKUP_DIR, old))
      } catch (e) {
        /* 忽略 */
      }
    }
    return dst
  } catch (e) {
    console.error('[存储] 备份失败：', e.message)
    return ''
  }
}

function loadFrom(file) {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
  if (!raw || typeof raw !== 'object' || !raw.data) throw new Error('结构不正确')
  db = { version: Number(raw.version) || 1, data: raw.data }
}

let sqlStore = null

function loadSql() {
  try {
    sqlStore = new SqlStore(SQL_FILE)
    sqlStore.open()
    const got = sqlStore.loadAll()
    if (got && got.data && Array.isArray(got.data.users)) {
      db = got
      console.log('[数据] 已从 SQLite 载入，版本', db.version)
      return true
    }
    console.log('[数据] SQLite 为空，尝试 data.json / 备份')
    return false
  } catch (e) {
    console.error('[数据] SQLite 不可用：', e.message, '（回退 data.json）')
    try {
      if (sqlStore) sqlStore.close()
    } catch (e2) {
      /* 忽略 */
    }
    sqlStore = null
    return false
  }
}

function loadJsonOrBackup() {
  if (!fs.existsSync(DATA_FILE)) return
  try {
    loadFrom(DATA_FILE)
    console.log('[数据] 已载入 data.json，版本', db.version)
  } catch (e) {
    console.error('[数据] data.json 读取失败：', e.message)
    let recovered = false
    try {
      ensureDir(BACKUP_DIR)
      const list = fs
        .readdirSync(BACKUP_DIR)
        .filter((f) => f.indexOf('data-') === 0 && f.slice(-5) === '.json')
        .sort()
        .reverse()
      for (const f of list) {
        try {
          loadFrom(path.join(BACKUP_DIR, f))
          console.log('[数据] 已从备份恢复：', f, '版本', db.version)
          recovered = true
          break
        } catch (e2) {
          /* 继续试下一份 */
        }
      }
    } catch (e3) {
      /* 忽略 */
    }
    if (!recovered) console.error('[数据] 没有可用备份，将从空库开始')
  }
}

function load() {
  // SQLite 优先；空库或损坏则回退老的 data.json / 备份路径
  if (!loadSql()) loadJsonOrBackup()
  // JSON 侧有数据而 SQLite 空 → 自动迁移一次（免去手工跑脚本）
  if (sqlStore && db.data && !sqlStore.loadAll()) {
    try {
      sqlStore.saveAll(db)
      console.log('[数据] 已把 data.json 自动迁移到 SQLite')
    } catch (e) {
      console.error('[数据] 自动迁移失败：', e.message)
    }
  }
  // 旧库没有 payments 字段：补齐空数组，避免新接口读写时报错
  if (db && db.data && !Array.isArray(db.data.payments)) db.data.payments = []
}

function save() {
  // 主存储：SQLite（单事务原子写）。失败不让整个服务挂掉，降级为仅写 JSON。
  if (sqlStore) {
    try {
      sqlStore.saveAll(db)
    } catch (e) {
      console.error('[存储] SQLite 写入失败：', e.message)
    }
  }
  // 镜像：data.json 继续保留，供备份 / 回退 / 直接拷走使用
  saveJsonMirror()
}

function saveJsonMirror() {
  const json = JSON.stringify(db)
  const tmp = DATA_FILE + '.tmp'
  let fd = null
  try {
    fd = fs.openSync(tmp, 'w')
    fs.writeFileSync(fd, json)
    // fsync：确保 rename 之前数据真的落盘，断电不会留下半截文件
    try {
      fs.fsyncSync(fd)
    } catch (e) {
      /* 某些文件系统不支持，忽略 */
    }
    fs.closeSync(fd)
    fd = null
    fs.renameSync(tmp, DATA_FILE)
    lastSaveAt = Date.now()
    saveCount += 1
    if (json.length > 20 * 1024 * 1024) {
      console.warn('[存储] data.json 已超过 20MB（' + Math.round(json.length / 1048576) + 'MB），建议迁移到数据库')
    }
    if (saveCount % BACKUP_EVERY === 0) backupNow('auto')
  } catch (e) {
    if (fd !== null) {
      try {
        fs.closeSync(fd)
      } catch (e2) {
        /* 忽略 */
      }
    }
    console.error('[存储] 写入失败：', e.message)
  }
}

// 记录「某条记录变了」，等 commit 时统一打上版本号
function markChange(name, id, op) {
  if (!name || !id) return
  pendingChanges.push({ name: name, id: id, op: op || 'upsert' })
}

// 统一收口：版本号 +1、落盘、变更日志入队
function commit() {
  if (!db.data) return 0
  db.version += 1
  const v = db.version
  save()
  if (pendingChanges.length) {
    pendingChanges.forEach((c) => changeLog.push({ v: v, name: c.name, id: c.id, op: c.op }))
    pendingChanges = []
    // 日志过长时裁掉最老的，并抬高可增量服务的起点
    while (changeLog.length > CHANGE_LOG_MAX) {
      const dropped = changeLog.shift()
      logBaseVersion = dropped.v
    }
  }
  // 写操作统一收口在这里广播：广播失败绝不能影响落盘，所以整段吞异常
  broadcastCommit(v)
  return v
}

// ---------------- SSE 实时推送 ----------------
// 每条连接按「登录者」裁剪：直接复用 buildPatch 的 filterOne 结果，
// 保证密码、他人私聊/通知/凭证绝不因为推送而泄露。
function sseWrite(client, event, payload) {
  if (client.dead) return false
  try {
    client.res.write('event: ' + event + '\n')
    client.res.write('data: ' + JSON.stringify(payload) + '\n\n')
    return true
  } catch (e) {
    client.dead = true
    return false
  }
}

function broadcastCommit(version) {
  if (!sseClients.size || !db.data) return
  const dead = []
  sseClients.forEach((client) => {
    // 每次广播都重新解析一次用户：封禁 / 改角色后立刻不再收到推送
    const me = resolveSessionUser(client.uid)
    if (!me) {
      dead.push(client)
      return
    }
    try {
      const patch = buildPatch(version - 1, me)
      if (!Object.keys(patch).length) return
      // 一次 commit 只发一个事件，事件类型按优先级取名（便于聊天页只订阅 message）。
      // patch 仍带全部集合——客户端据此一次落地所有变化，版本只推进一格。
      let type = 'change'
      if (patch.messages) type = 'message'
      else if (patch.tasks) type = 'task'
      else if (patch.notifications) type = 'notification'
      sseWrite(client, type, { version: version, patch: patch })
    } catch (e) {
      console.error('[推送] 广播失败：', e.message)
    }
  })
  dead.forEach((c) => {
    try {
      c.res.end()
    } catch (e) {
      /* 忽略 */
    }
    sseClients.delete(c)
  })
}

function closeSse(client) {
  client.dead = true
  if (client.timer) clearInterval(client.timer)
  sseClients.delete(client)
  try {
    client.res.end()
  } catch (e) {
    /* 忽略 */
  }
}

// since 之后的所有变更是否都被 changeLog 完整覆盖
function logCovers(since) {
  if (!changeLog.length) return false
  if (since < logBaseVersion) return false
  return changeLog[0].v <= since + 1
}

// 把「某条记录」按当前登录者过滤成能下发的样子；不可见返回 null
function filterOne(name, rec, me) {
  if (!rec) return null
  const isAdmin = me && me.role === 'admin'
  const uid = me ? me.id : ''
  switch (name) {
    case 'users': {
      if (isAdmin || rec.id === uid) {
        const c = Object.assign({}, rec)
        delete c.password
        return c
      }
      const c = {}
      PUBLIC_USER_FIELDS.forEach((f) => {
        if (rec[f] !== undefined) c[f] = rec[f]
      })
      return c
    }
    case 'tasks': {
      if (isAdmin || rec.publisherId === uid || rec.assigneeId === uid) return rec
      const c = Object.assign({}, rec)
      delete c.proof
      return c
    }
    case 'messages':
      if (isAdmin) return rec
      return rec.fromId === uid || rec.toId === uid ? rec : null
    case 'notifications':
    case 'ledger':
    case 'payments':
    case 'favorites':
    case 'reports':
    case 'portfolios':
      if (isAdmin) return rec
      return rec.userId === uid ? rec : null
    case 'disputes': {
      if (isAdmin) return rec
      if (rec.fromId === uid) return rec
      const t = (db.data.tasks || []).find((x) => x.id === rec.taskId)
      return t && (t.publisherId === uid || t.assigneeId === uid) ? rec : null
    }
    case 'reviews':
    case 'friends':
    case 'categories':
    case 'announcements':
      return rec
    default:
      return rec
  }
}

// 根据变更日志生成增量包
function buildPatch(since, me) {
  const latest = new Map() // name|id -> entry
  changeLog.forEach((c) => {
    if (c.v <= since) return
    latest.set(c.name + '|' + c.id, c)
  })
  const patch = {}
  latest.forEach((c) => {
    if (COLLECTIONS.indexOf(c.name) < 0) return
    if (!patch[c.name]) patch[c.name] = { upsert: [], remove: [] }
    if (c.op === 'remove') {
      patch[c.name].remove.push(c.id)
      return
    }
    const list = (db.data && db.data[c.name]) || []
    const rec = list.find((x) => x && x.id === c.id)
    if (!rec) {
      patch[c.name].remove.push(c.id)
      return
    }
    const out = filterOne(c.name, rec, me)
    if (out) patch[c.name].upsert.push(out)
    else patch[c.name].remove.push(c.id)
  })
  return patch
}

// 下发给客户端的版本：剥掉密码
function publicData() {
  if (!db.data) return null
  const d = Object.assign({}, db.data)
  if (Array.isArray(d.users)) {
    d.users = d.users.map((u) => {
      const c = Object.assign({}, u)
      delete c.password
      return c
    })
  }
  return d
}

function safeUser(u) {
  if (!u) return null
  const c = Object.assign({}, u)
  delete c.password
  return c
}

// ---------------- 合并逻辑 ----------------
// 判断一条记录是不是「这个人的」——写入和删除都用同一套规则
function ownsRecord(name, rec, uid) {
  if (!rec || !uid) return false
  switch (name) {
    case 'users':
      return rec.id === uid
    case 'tasks':
      // 发布者能改，接单人也要能改（接单、交付、完成都在改这条）
      return rec.publisherId === uid || rec.assigneeId === uid
    case 'messages':
      return rec.fromId === uid || rec.toId === uid
    case 'reviews':
      return rec.fromId === uid || rec.toId === uid
    case 'ledger':
    case 'notifications':
    case 'favorites':
    case 'reports':
    case 'portfolios':
      return rec.userId === uid
    case 'disputes':
      return rec.fromId === uid
    case 'friends':
      return rec.aId === uid || rec.bId === uid || rec.requesterId === uid
    default:
      // announcements / categories 这类公共数据，只有管理员能改
      return false
  }
}

// 字段级三方合并：base=客户端开始编辑时的快照，incoming=客户端新值，current=服务端当前值。
// 规则：客户端真正改过的字段（与 base 不同）覆盖服务端；没改的字段保留服务端值。
// 没有 base 的老客户端退回整条覆盖（LWW），保证兼容。
function mergeRecord(base, incoming, current) {
  if (!base || typeof base !== 'object') return Object.assign({}, incoming)
  const out = Object.assign({}, current)
  Object.keys(incoming).forEach((k) => {
    if (k === '_base') return
    if (JSON.stringify(incoming[k]) !== JSON.stringify(base[k])) out[k] = incoming[k]
  })
  return out
}

function applyChanges(changes, me) {
  if (!db.data) db.data = {}
  const d = db.data
  let touched = 0

  const isAdmin = me && me.role === 'admin'
  const uid = me ? me.id : ''

  // 保险丝：正常使用不会一次删十几条。客户端状态回退时会算出大批 remove，
  // 这里直接拒掉整批，避免「一个浏览器缓存坏了就把全站删光」。
  let removeCount = 0
  COLLECTIONS.forEach((name) => {
    const patch = changes[name]
    if (patch && Array.isArray(patch.remove)) removeCount += patch.remove.length
  })
  if (!isAdmin && removeCount > 15) {
    console.warn('[拦截] 一次请求要删除', removeCount, '条，已拒绝（用户', uid + '）')
    return -1
  }

  COLLECTIONS.forEach((name) => {
    const patch = changes[name]
    if (!patch) return
    if (!Array.isArray(d[name])) d[name] = []
    const list = d[name]

    if (Array.isArray(patch.upsert)) {
      patch.upsert.forEach((item) => {
        if (!item || !item.id) return
        const i = list.findIndex((x) => x.id === item.id)
        // 客户端带的基线快照（字段级合并用），落盘前必须剥离，不能进数据库/下发
        const base = item._base
        const incoming = Object.assign({}, item)
        delete incoming._base

        if (i >= 0) {
          // 改已有记录：原记录或新记录任一方归自己才允许
          // （接单时 assigneeId 变成自己，所以「新记录归自己」这条必须放行）
          if (!isAdmin && !ownsRecord(name, list[i], uid) && !ownsRecord(name, incoming, uid)) return
          const serverRev = Number(list[i].rev) || 0
          const clientRev = Number(incoming.rev) || 0
          let next
          if (clientRev && clientRev !== serverRev && base) {
            // 冲突：只覆盖客户端真正改过的字段，其余保留服务端值
            next = mergeRecord(base, incoming, list[i])
          } else {
            // 版本一致 / 老客户端无 rev → 整条覆盖（保持旧行为）
            next = incoming
          }
          next.rev = serverRev + 1
          // 密码只能走 /api/register 与 /api/reset-password，同步接口一律不认。
          // 否则任何登录用户都能用 /api/sync 直接改掉自己的密码。
          if (name === 'users') next.password = list[i].password
          list[i] = next
          markChange(name, next.id, 'upsert')
        } else {
          // 新增：必须归自己名下
          if (!isAdmin && !ownsRecord(name, incoming, uid)) return
          if (name === 'users' && !isHashedPassword(incoming.password)) incoming.password = ''
          incoming.rev = 1
          list.push(incoming)
          markChange(name, incoming.id, 'upsert')
        }
        touched++
      })
    }

    if (Array.isArray(patch.remove)) {
      patch.remove.forEach((id) => {
        const i = list.findIndex((x) => x.id === id)
        if (i < 0) return
        // 删除同样要验归属：别人的东西一律不许删
        if (!isAdmin && !ownsRecord(name, list[i], uid)) return
        list.splice(i, 1)
        markChange(name, id, 'remove')
        touched++
      })
    }
  })

  // seq 只增不减，减少两端撞 id 的概率
  if (changes.scalars && typeof changes.scalars.seq === 'number') {
    d.seq = Math.max(Number(d.seq) || 0, changes.scalars.seq)
    touched++
  }

  return touched
}

// ---------------- 账号操作 ----------------
function findUser(account) {
  if (!db.data || !Array.isArray(db.data.users)) return null
  const k = String(account || '').trim().toLowerCase()
  if (!k) return null
  return (
    db.data.users.find((x) => {
      const cands = [x.username, x.studentId, x.phone, x.email, x.nickname, x.name]
      return cands.some((v) => v && String(v).trim().toLowerCase() === k)
    }) || null
  )
}

function doLogin(body) {
  const u = findUser(body.account)
  if (!u) return { ok: false, msg: '账号或密码不对' }
  const v = verifyPassword(body.password, u.password)
  if (!v.ok) {
    return { ok: false, msg: '账号或密码不对' }
  }
  // 老账号命中明文密码：这次登录顺手升级成哈希，下次就是 scrypt 校验
  if (v.legacy) {
    u.password = hashPassword(body.password)
    markChange('users', u.id, 'upsert')
    commit()
    console.log('[安全] 账号 ' + u.id + ' 的密码已升级为 scrypt 哈希')
  }
  if (u.status === 'banned') return { ok: false, msg: '账号已被封禁，请联系管理员' }
  // 所有者手机号：登录时自动恢复管理员身份（数据重置后也能找回）
  if (isOwnerPhone(u.phone) && u.role !== 'admin') {
    u.role = 'admin'
    markChange('users', u.id, 'upsert')
    commit()
  }
  return { ok: true, msg: '登录成功', user: safeUser(u) }
}

function doLoginCode(body) {
  if (!/^1\d{10}$/.test(String(body.phone || ''))) return { ok: false, msg: '请输入 11 位手机号' }
  if (String(body.code) !== '123456') return { ok: false, msg: '验证码不正确（演示码 123456）' }
  const phone = String(body.phone).trim()
  const u = (db.data.users || []).find((x) => x.phone === phone)
  if (!u) return { ok: false, msg: '这个手机号还没有注册' }
  if (u.status === 'banned') return { ok: false, msg: '账号已被封禁，请联系管理员' }
  if (isOwnerPhone(u.phone) && u.role !== 'admin') {
    u.role = 'admin'
    markChange('users', u.id, 'upsert')
    commit()
  }
  return { ok: true, msg: '登录成功', user: safeUser(u) }
}

function doRegister(body) {
  if (!db.data) db.data = {}
  if (!Array.isArray(db.data.users)) db.data.users = []

  const un = String(body.username || '').trim()
  const ph = String(body.phone || '').trim()
  const sid = String(body.studentId || '').trim()
  const pwd = String(body.password || '')

  if (un.length < 2 || un.length > 12) return { ok: false, msg: '用户名需要 2-12 位' }
  if (!/^1\d{10}$/.test(ph)) return { ok: false, msg: '请输入 11 位手机号' }
  if (pwd.length < 6) return { ok: false, msg: '密码至少 6 位' }
  if (sid && !/^\d{4,20}$/.test(sid)) return { ok: false, msg: '学号应为 4-20 位数字' }

  const users = db.data.users
  if (users.some((u) => String(u.username || '').toLowerCase() === un.toLowerCase())) {
    return { ok: false, code: 'dup_username', msg: '这个用户名已被使用，换一个' }
  }
  if (users.some((u) => String(u.phone || '').trim() === ph)) {
    return { ok: false, code: 'dup_phone', msg: '这个手机号已经注册过了，请直接登录' }
  }
  if (sid && users.some((u) => String(u.studentId || '').trim() === sid)) {
    return { ok: false, code: 'dup_sid', msg: '这个学号已经注册过了，请直接登录' }
  }

  // 生成不会撞的 id
  let n = 1
  const ids = new Set(users.map((u) => u.id))
  while (ids.has('u' + n)) n++

  const user = {
    id: 'u' + n,
    username: un,
    studentId: sid,
    name: un,
    email: '',
    phone: ph,
    password: hashPassword(pwd),
    avatar: '🙂',
    nickname: String(body.nickname || '').trim() || un,
    bio: '',
    skills: [],
    college: '',
    credit: 100,
    deposit: 0,
    role: isOwnerPhone(ph) ? 'admin' : 'user',
    status: 'active',
    accepting: true,
    joinedAt: Date.now()
  }
  users.push(user)
  markChange('users', user.id, 'upsert')
  commit()
  return {
    ok: true,
    msg: sid ? '注册成功' : '注册成功，补填学号后才能发单和接单',
    user: safeUser(user)
  }
}

// ---------------- HTTP ----------------
function send(res, code, obj) {
  const body = JSON.stringify(obj)
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, x-cc-key, x-cc-token',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Cache-Control': 'no-store'
  })
  res.end(body)
}

function readBody(req) {
  return new Promise((resolve) => {
    let buf = ''
    req.on('data', (c) => {
      buf += c
      if (buf.length > 30 * 1024 * 1024) req.destroy()
    })
    req.on('end', () => {
      try {
        resolve(buf ? JSON.parse(buf) : {})
      } catch (e) {
        resolve(null)
      }
    })
    req.on('error', () => resolve(null))
  })
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
}

// 网页本体压缩缓存：单文件版 600KB+，gzip 后约 1/4，手机首屏快很多
let indexCache = null
function getIndex() {
  const file = path.join(PUBLIC_DIR, 'index.html')
  try {
    const stat = fs.statSync(file)
    if (!indexCache || indexCache.mtime !== stat.mtimeMs) {
      const buf = fs.readFileSync(file)
      indexCache = {
        buf,
        gz: zlib.gzipSync(buf, { level: 9 }),
        etag: '"' + crypto.createHash('md5').update(buf).digest('hex') + '"',
        mtime: stat.mtimeMs
      }
    }
    return indexCache
  } catch (e) {
    return null
  }
}

function sendIndex(req, res) {
  const c = getIndex()
  if (!c) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('404 找不到页面。请把 index.html 放进 public/ 目录。')
    return
  }
  if (req.headers['if-none-match'] === c.etag) {
    res.writeHead(304, { ETag: c.etag, 'Cache-Control': 'public, max-age=60' })
    res.end()
    return
  }
  const gz = /gzip/i.test(req.headers['accept-encoding'] || '')
  const body = gz ? c.gz : c.buf
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Encoding': gz ? 'gzip' : 'identity',
    'Content-Length': body.length,
    ETag: c.etag,
    'Cache-Control': 'public, max-age=60',
    Vary: 'Accept-Encoding'
  })
  res.end(body)
}

// 上传的图片：文件名是内容哈希，可以放心长缓存
function serveUpload(res, pathname) {
  let rel = decodeURIComponent(pathname).replace(/^\/uploads\//, '')
  const file = path.join(UPLOAD_DIR, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''))
  if (!file.startsWith(UPLOAD_DIR)) {
    res.writeHead(403)
    res.end('forbidden')
    return
  }
  fs.readFile(file, (err, buf) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('404 图片不存在')
      return
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': buf.length,
      'Cache-Control': 'public, max-age=31536000, immutable'
    })
    res.end(buf)
  })
}

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname)
  if (rel === '/' || rel === '') rel = '/index.html'
  const file = path.join(PUBLIC_DIR, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''))
  if (!file.startsWith(PUBLIC_DIR)) {
    res.writeHead(403)
    res.end('forbidden')
    return
  }
  // 网页本体走压缩缓存
  if (path.basename(file).toLowerCase() === 'index.html') {
    sendIndex(req, res)
    return
  }
  fs.readFile(file, (err, buf) => {
    if (err) {
      // 单页应用：找不到就回 index.html
      sendIndex(req, res)
      return
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': buf.length,
      'Cache-Control': 'public, max-age=86400'
    })
    res.end(buf)
  })
}

const server = http.createServer(async (req, res) => {
  const parsed = new URL(req.url, 'http://' + (req.headers.host || 'localhost'))
  const pathname = parsed.pathname

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, x-cc-key, x-cc-token',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      'Access-Control-Max-Age': '86400'
    })
    res.end()
    return
  }

  // 探活：客户端用它判断要不要进入「共享模式」；顺便告诉它要不要口令
  if (pathname === '/api/ping') {
    send(res, 200, {
      ok: true,
      version: db.version,
      initialized: !!db.data,
      needKey: !keyOk(req, parsed)
    })
    return
  }

  // 健康检查：给运维、压测、答辩演示用，不暴露任何敏感字段
  if (pathname === '/api/health') {
    const d = db.data || {}
    let dataKB = 0
    try {
      dataKB = Math.round(fs.statSync(DATA_FILE).size / 1024)
    } catch (e) {
      /* 文件还不存在 */
    }
    send(res, 200, {
      ok: true,
      uptimeSec: Math.round(process.uptime()),
      version: db.version,
      users: (d.users || []).length,
      tasks: (d.tasks || []).length,
      messages: (d.messages || []).length,
      dataKB: dataKB,
      lastSaveAt: lastSaveAt,
      memMB: Math.round(process.memoryUsage().rss / 1048576),
      sseClients: sseClients.size,
      storage: sqlStore ? 'sqlite+json-mirror' : 'json-only',
      uploads: UploadCleaner.stats(UPLOAD_DIR),
      payments: (d.payments || []).length,
      pay: Pay.payStatus(process.env),
      ai: AI.aiStatus(process.env)
    })
    return
  }

  // SSE 长连接：EventSource 不能自定义请求头，所以口令与 token 都从 query 读。
  // 鉴权强度与普通接口一致（口令 + 7 天 HMAC 会话），只是换了传递位置。
  // 长连接不占「每分钟 300 次」的请求预算，但限制同时在线连接数。
  if (pathname === '/api/stream' && req.method === 'GET') {
    // 路由在全局口令校验之前，这里必须自己校验一次（key 走 query，EventSource 带不了头）
    if (!keyOk(req, parsed)) {
      send(res, 401, { ok: false, code: 'need_key', msg: '需要访问口令' })
      return
    }
    const me = whoami({ headers: { 'x-cc-token': parsed.searchParams.get('token') || '' } })
    if (!me) {
      send(res, 401, { ok: false, code: 'need_login', msg: '请先登录' })
      return
    }
    if (sseClients.size >= SSE_MAX_CLIENTS) {
      send(res, 429, { ok: false, code: 'too_many_connections', msg: '在线连接过多，请稍后重试' })
      return
    }
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, x-cc-key, x-cc-token',
      'Access-Control-Allow-Methods': 'GET,OPTIONS'
    })
    // 断线后 1.5 秒重连；首次 open 客户端会自己补拉一次增量
    res.write('retry: 1500\n\n')
    const client = { res: res, uid: me.id, ts: Date.now(), timer: null, dead: false }
    client.timer = setInterval(() => {
      try {
        res.write(': ping\n\n')
      } catch (e) {
        closeSse(client)
      }
    }, 20000)
    sseClients.add(client)
    sseWrite(client, 'hello', { version: db.version, userId: me.id })
    console.log('[推送] 新连接，用户', me.id, '，当前在线', sseClients.size)
    const cleanup = () => closeSse(client)
    req.on('close', cleanup)
    res.on('close', cleanup)
    return
  }

  // 限流：除探活/健康检查/SSE 长连接外，每个 IP 每分钟 300 次
  if (
    pathname.startsWith('/api/') &&
    pathname !== '/api/ping' &&
    pathname !== '/api/health' &&
    pathname !== '/api/stream'
  ) {
    if (!rateOk(clientIp(req))) {
      send(res, 429, { ok: false, code: 'rate_limited', msg: '请求太频繁，请稍后再试' })
      return
    }
  }

  if (pathname.startsWith('/api/')) {
    if (!keyOk(req, parsed)) {
      send(res, 401, { ok: false, code: 'need_key', msg: '需要访问口令' })
      return
    }
  }

  // 账号：登录 / 验证码登录 / 注册（密码只在服务端比对）
  if (pathname === '/api/login' && req.method === 'POST') {
    const body = await readBody(req)
    const lk = loginKey(req, body && body.account)
    const left = loginLocked(lk)
    if (left > 0) {
      send(res, 429, {
        ok: false,
        code: 'login_locked',
        msg: '密码错误次数过多，请 ' + Math.ceil(left / 60000) + ' 分钟后再试'
      })
      return
    }
    const r = doLogin(body || {})
    if (r.ok) clearLoginFail(lk)
    else markLoginFail(lk)
    if (r.ok && r.user) r.token = issueToken(r.user.id)
    send(res, 200, r)
    return
  }

  if (pathname === '/api/login-code' && req.method === 'POST') {
    const body = await readBody(req)
    if (!db.data) {
      send(res, 200, { ok: false, msg: '服务器还没有数据' })
      return
    }
    const r = doLoginCode(body || {})
    if (r.ok && r.user) r.token = issueToken(r.user.id)
    send(res, 200, r)
    return
  }

  if (pathname === '/api/register' && req.method === 'POST') {
    const body = await readBody(req)
    const r = doRegister(body || {})
    if (r.ok && r.user) r.token = issueToken(r.user.id)
    send(res, 200, r)
    return
  }

  // 图片上传：前端把压缩后的 dataURL 传上来，服务端落盘并返回 URL
  // 好处：同步包和 localStorage 里只存一个短 URL，不再塞几百 KB 的 base64
  if (pathname === '/api/upload' && req.method === 'POST') {
    const me = whoami(req)
    if (!me) {
      send(res, 401, { ok: false, code: 'need_login', msg: '请先登录' })
      return
    }
    const body = await readBody(req)
    const dataUrl = String((body && body.dataUrl) || '')
    const m = /^data:([\w/+.-]+);base64,([\s\S]+)$/.exec(dataUrl)
    if (!m) {
      send(res, 200, { ok: false, msg: '图片格式不正确，需要 dataURL' })
      return
    }
    const mime = m[1].toLowerCase()
    const ext = UPLOAD_MIME[mime]
    if (!ext) {
      send(res, 200, { ok: false, msg: '只支持 jpg / png / webp / gif' })
      return
    }
    let buf = null
    try {
      buf = Buffer.from(m[2], 'base64')
    } catch (e) {
      buf = null
    }
    if (!buf || !buf.length) {
      send(res, 200, { ok: false, msg: '图片内容为空' })
      return
    }
    if (buf.length > MAX_UPLOAD_BYTES) {
      send(res, 200, { ok: false, msg: '图片超过 3MB，请压缩后再传' })
      return
    }
    if (!looksLikeImage(buf, mime)) {
      send(res, 200, { ok: false, msg: '文件内容不是有效图片' })
      return
    }
    // 内容哈希命名：同一张图重复上传不会产生多份文件
    const hash = crypto.createHash('sha1').update(buf).digest('hex')
    const d = new Date()
    const sub = d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0')
    const dir = path.join(UPLOAD_DIR, sub)
    ensureDir(dir)
    const file = path.join(dir, hash + '.' + ext)
    try {
      if (!fs.existsSync(file)) fs.writeFileSync(file, buf)
    } catch (e) {
      console.error('[上传] 写入失败：', e.message)
      send(res, 500, { ok: false, msg: '服务器保存图片失败' })
      return
    }
    send(res, 200, { ok: true, url: '/uploads/' + sub + '/' + hash + '.' + ext, size: buf.length })
    return
  }

  // 修改 / 重置密码：手机号 + 演示验证码 123456 + 新密码
  if (pathname === '/api/reset-password' && req.method === 'POST') {
    const body = await readBody(req)
    const phone = String((body && body.phone) || '').trim()
    const code = String((body && body.code) || '')
    const np = String((body && body.newPassword) || '')
    if (!/^1\d{10}$/.test(phone)) {
      send(res, 200, { ok: false, msg: '请输入 11 位手机号' })
      return
    }
    if (code !== '123456') {
      send(res, 200, { ok: false, msg: '验证码不正确（演示码 123456）' })
      return
    }
    if (np.length < 6) {
      send(res, 200, { ok: false, msg: '新密码至少 6 位' })
      return
    }
    if (!db.data || !Array.isArray(db.data.users)) {
      send(res, 200, { ok: false, msg: '服务器还没有数据' })
      return
    }
    const u = db.data.users.find((x) => String(x.phone || '').trim() === phone)
    if (!u) {
      send(res, 200, { ok: false, msg: '这个手机号还没有注册' })
      return
    }
    u.password = hashPassword(np)
    markChange('users', u.id, 'upsert')
    commit()
    send(res, 200, { ok: true, msg: '密码已修改，请用新密码登录' })
    return
  }

  // 按手机号找人：手机号不下发，改成服务端精确匹配
  if (pathname === '/api/find-user' && req.method === 'POST') {
    const me = whoami(req)
    if (!me) {
      send(res, 401, { ok: false, code: 'need_login', msg: '请先登录' })
      return
    }
    const body = (await readBody(req)) || {}
    const phone = String(body.phone || '').trim()
    if (!/^1\d{10}$/.test(phone)) {
      send(res, 200, { ok: false, msg: '请输入完整的 11 位手机号', list: [] })
      return
    }
    // 允许搜到自己（含管理员账号）：管理员身份不能成为「搜不到自己」的理由。
    // 前端已用 isMe / user.role 隐藏加好友与聊天按钮，不会再给管理员发好友请求。
    const hit = (db.data.users || []).find(
      (u) => u.phone === phone && u.status !== 'banned'
    )
    if (!hit) {
      send(res, 200, { ok: false, msg: '没有找到这个手机号对应的同学', list: [] })
      return
    }
    // 称号：按该用户真实完成数据计算，优先显示其已悬挂的称号
    const allTasks = db.data.tasks || []
    const pubDone = allTasks.filter((t) => t.publisherId === hit.id && t.status === 'done').length
    const takeDone = allTasks.filter((t) => t.assigneeId === hit.id && t.status === 'done').length
    const earned = ['chu']
    if ((Number(hit.credit) || 0) >= 95 && takeDone >= 10) earned.push('zhi')
    if ((Number(hit.credit) || 0) >= 95 && pubDone >= 10) earned.push('yu')
    const titleKey = earned.indexOf(hit.currentTitle) >= 0 ? hit.currentTitle : 'chu'
    const titleMap = { chu: '校园之初', zhi: '校园之星', yu: '校园之誉' }
    const titleEmojiMap = { chu: '🌱', zhi: '⭐', yu: '🏅' }
    const masked = phone.slice(0, 3) + '****' + phone.slice(7)
    send(res, 200, {
      ok: true,
      msg: '',
      list: [
        {
          id: hit.id,
          nickname: hit.nickname || hit.name || '同学',
          avatar: hit.avatar || '🙂',
          college: hit.college || '',
          credit: hit.credit,
          phoneMasked: masked,
          title: titleMap[titleKey],
          titleEmoji: titleEmojiMap[titleKey],
          isMe: hit.id === me.id
        }
      ]
    })
    return
  }

  // 管理员：查看所有注册人员（完整信息，含手机号 / 学号 / 角色 / 状态 / 订单统计）
  if (pathname === '/api/admin/users' && req.method === 'GET') {
    const me = whoami(req)
    if (!me) {
      send(res, 401, { ok: false, code: 'need_login', msg: '请先登录' })
      return
    }
    if (me.role !== 'admin') {
      send(res, 403, { ok: false, msg: '仅管理员可访问' })
      return
    }
    if (!db.data) {
      send(res, 200, { ok: true, list: [] })
      return
    }
    const tasks = db.data.tasks || []
    const list = (db.data.users || []).map((u) => {
      const c = Object.assign({}, u)
      delete c.password
      return Object.assign(c, {
        publishedCount: tasks.filter((t) => t.publisherId === u.id).length,
        takenCount: tasks.filter((t) => t.assigneeId === u.id).length,
        doneCount: tasks.filter(
          (t) => (t.publisherId === u.id || t.assigneeId === u.id) && t.status === 'done'
        ).length
      })
    })
    send(res, 200, { ok: true, list })
    return
  }

  // 管理员：管理账号（封禁 / 解封 / 设管理员 / 取消管理员 / 重置密码 / 调整信誉分）
  if (pathname === '/api/admin/user' && req.method === 'POST') {
    const me = whoami(req)
    if (!me) {
      send(res, 401, { ok: false, code: 'need_login', msg: '请先登录' })
      return
    }
    if (me.role !== 'admin') {
      send(res, 403, { ok: false, msg: '仅管理员可操作' })
      return
    }
    const body = (await readBody(req)) || {}
    const id = String(body.id || '')
    const action = String(body.action || '')
    const u = (db.data.users || []).find((x) => x.id === id)
    if (!u) {
      send(res, 200, { ok: false, msg: '用户不存在' })
      return
    }
    const isSelf = u.id === me.id
    const isOwner = OWNER_PHONES.indexOf(String(u.phone || '').trim()) >= 0
    let msg = ''
    let note = ''

    if (action === 'ban' || action === 'unban') {
      if (isSelf || isOwner) {
        send(res, 200, { ok: false, msg: '不能封禁自己或站点所有者' })
        return
      }
      u.status = action === 'ban' ? 'banned' : 'active'
      msg = action === 'ban' ? '已封禁' : '已解封'
      note = action === 'ban' ? '你的账号已被管理员封禁' : '你的账号已解封'
    } else if (action === 'setAdmin') {
      u.role = 'admin'
      msg = '已设为管理员'
      note = '你已被设为管理员'
    } else if (action === 'unsetAdmin') {
      if (isSelf || isOwner) {
        send(res, 200, { ok: false, msg: '不能取消自己或站点所有者的管理员身份' })
        return
      }
      u.role = 'user'
      msg = '已取消管理员'
      note = '你的管理员身份已被取消'
    } else if (action === 'resetPassword') {
      u.password = hashPassword('123456')
      msg = '密码已重置为 123456'
      note = '管理员已将你的密码重置为 123456，请尽快修改'
    } else if (action === 'setCredit') {
      const raw = String(body.value === undefined || body.value === null ? '' : body.value).trim()
      // 空字符串 Number('') === 0，会把信誉分误清零，必须严格校验
      if (!/^\d{1,3}$/.test(raw) || Number(raw) > 100) {
        send(res, 200, { ok: false, msg: '信誉分需为 0-100 的整数' })
        return
      }
      u.credit = Number(raw)
      msg = '信誉分已更新为 ' + u.credit
      note = '管理员将你的信誉分调整为 ' + u.credit
    } else {
      send(res, 200, { ok: false, msg: '未知操作' })
      return
    }

    // 给被操作的用户留一条系统通知
    if (note) {
      if (!Array.isArray(db.data.notifications)) db.data.notifications = []
      db.data.notifications.unshift({
        id: 'n' + Date.now() + Math.floor(Math.random() * 1000),
        userId: u.id,
        type: 'system',
        title: '账号管理通知',
        body: note,
        taskId: '',
        read: false,
        createdAt: Date.now()
      })
    }
    markChange('users', u.id, 'upsert')
    commit()
    send(res, 200, { ok: true, msg, user: safeUser(u) })
    return
  }

  // 管理员手动清理无用图片：dryRun=true 只预览不删。
  // 只删文件、不改业务数据，所以不写 commit()、不产生同步事件。
  if (pathname === '/api/admin/clean-uploads' && req.method === 'POST') {
    const me = whoami(req)
    if (!me) {
      send(res, 401, { ok: false, code: 'need_login', msg: '请先登录' })
      return
    }
    if (me.role !== 'admin') {
      send(res, 403, { ok: false, msg: '仅管理员可操作' })
      return
    }
    const body = (await readBody(req)) || {}
    const graceMs = body.graceHours !== undefined && Number(body.graceHours) >= 0
      ? Number(body.graceHours) * 3600000 : UPLOAD_GRACE_MS
    const r = UploadCleaner.clean(UPLOAD_DIR, db.data, {
      dryRun: !!body.dryRun,
      graceMs: graceMs,
    })
    console.log('[清理] 管理员触发' + (r.dryRun ? '（预览）' : '') + '：', JSON.stringify(r))
    send(res, 200, Object.assign({ ok: true, msg: r.dryRun ? '预览完成' : '清理完成' }, r))
    return
  }

  // ---------------- AI 接口（密钥只在服务端；模型不可用时规则兜底） ----------------
  // 三个接口都不写业务数据，不需要 commit()，也不会新增同步集合（避免动「改四处」）
  if (pathname.indexOf('/api/ai/') === 0 && req.method === 'POST') {
    const me = whoami(req)
    if (!me) {
      send(res, 401, { ok: false, code: 'need_login', msg: '请先登录' })
      return
    }
    const body = (await readBody(req)) || {}
    const text = String(body.text || body.title || '')

    if (pathname === '/api/ai/parse-task') {
      const parsed = await AI.parseTask(text, process.env)
      send(res, 200, {
        ok: true,
        msg: '解析完成（' + (parsed._source === 'ai' ? 'AI' : '规则兜底') + '）',
        fields: parsed
      })
      return
    }
    if (pathname === '/api/ai/price-hint') {
      const hint = AI.priceHint((db.data && db.data.tasks) || [], String(body.category || ''))
      send(res, 200, hint)
      return
    }
    if (pathname === '/api/ai/moderate') {
      const result = await AI.moderate(text, process.env)
      send(res, 200, Object.assign({ ok: true, msg: result.banned ? '命中违规内容' : '未发现违规内容' }, result))
      return
    }
  }

  // 支付网关：mock 默认走通资金流，真实渠道预留（密钥只在服务端，回调一律验签）
  if (pathname.indexOf('/api/pay/') === 0 && req.method === 'POST') {
    const me = whoami(req)
    if (!me) {
      send(res, 401, { ok: false, code: 'need_login', msg: '请先登录' })
      return
    }
    const body = (await readBody(req)) || {}

    // 创建支付单：押金金额一律按 task.budget 由服务端重算，绝不信任前端传来的 amount
    if (pathname === '/api/pay/create') {
      let amount = Math.round(Number(body.amount))
      const type = String(body.type || 'deposit')
      const taskId = String(body.taskId || '')
      if (type === 'deposit' && taskId) {
        const t = ((db.data && db.data.tasks) || []).find((x) => x && x.id === taskId)
        if (!t) {
          send(res, 404, { ok: false, msg: '订单不存在' })
          return
        }
        amount = Pay.requiredDeposit(t.budget)
      }
      const r = Pay.createPayment(
        db,
        {
          userId: me.id,
          taskId,
          type,
          amount,
          channel: String(body.channel || 'mock'),
          clientKey: String(body.clientKey || '')
        },
        process.env
      )
      if (!r.ok) {
        send(res, 400, r)
        return
      }
      if (r.changed) {
        markChange('payments', r.payment.id, 'upsert')
        commit()
      }
      send(res, 200, r)
      return
    }

    // 支付回调：验签在 Pay.notify 内部做（含 timingSafeEqual），失败一律 400
    if (pathname === '/api/pay/notify') {
      const r = Pay.notify(db, body, process.env)
      if (!r.ok) {
        send(res, 400, r)
        return
      }
      if (r.changed) {
        markChange('payments', r.payment.id, 'upsert')
        commit()
      }
      send(res, 200, r)
      return
    }

    // 退款 / 扣罚：只允许退自己的支付单（管理员除外）
    if (pathname === '/api/pay/refund') {
      const list = (db.data && db.data.payments) || []
      const target = list.find((x) => x && x.id === String(body.paymentId || ''))
      if (!target) {
        send(res, 404, { ok: false, msg: '支付单不存在' })
        return
      }
      if (me.role !== 'admin' && target.userId !== me.id) {
        send(res, 403, { ok: false, msg: '无权操作他人的支付单' })
        return
      }
      const r = Pay.refund(db, body, process.env)
      if (!r.ok) {
        send(res, 400, r)
        return
      }
      if (r.changed) {
        markChange('payments', r.payment.id, 'upsert')
        commit()
      }
      send(res, 200, r)
      return
    }
  }

  if (pathname === '/api/pay/orders' && req.method === 'GET') {
    const me = whoami(req)
    if (!me) {
      send(res, 401, { ok: false, code: 'need_login', msg: '请先登录' })
      return
    }
    send(res, 200, { ok: true, orders: Pay.paymentsOf(db, me.id) })
    return
  }

  // 拉取数据：必须登录，只给这个人该看的那部分
  // 带 since=版本号 时优先返回增量包（patch），日志覆盖不到才回退全量
  if (pathname === '/api/state' && req.method === 'GET') {
    if (!db.data) {
      send(res, 200, { version: db.version, data: null })
      return
    }
    const me = whoami(req)
    if (!me) {
      send(res, 401, { ok: false, code: 'need_login', msg: '请先登录' })
      return
    }
    const since = Number(parsed.searchParams.get('since') || 0)
    if (since && since === db.version) {
      send(res, 200, { version: db.version, unchanged: true })
      return
    }
    if (since && logCovers(since)) {
      const patch = buildPatch(since, me)
      // 增量包为空也要回，客户端据此推进版本号，避免反复全量拉取
      send(res, 200, { version: db.version, patch: patch, incremental: true })
      return
    }
    send(res, 200, { version: db.version, data: filterFor(me) })
    return
  }

  // 首次初始化：空库时接受客户端推上来的初始数据
  if (pathname === '/api/state' && req.method === 'POST') {
    const body = await readBody(req)
    if (!body || !body.data) {
      send(res, 400, { ok: false, msg: 'body.data 不能为空' })
      return
    }
    if (db.data) {
      send(res, 200, { ok: true, version: db.version, alreadyInitialized: true })
      return
    }
    db.data = body.data
    db.version = 1
    changeLog = []
    pendingChanges = []
    logBaseVersion = 0
    // 初始数据（种子账号）里的密码也要立刻哈希，别让明文躺在磁盘上
    if (Array.isArray(db.data.users)) {
      db.data.users.forEach((u) => {
        if (u && u.password && !isHashedPassword(u.password)) u.password = hashPassword(u.password)
      })
    }
    save()
    console.log('[初始化] 已接收初始数据，用户', (db.data.users || []).length, '个')
    send(res, 200, { ok: true, version: db.version })
    return
  }

  // 增量同步
  if (pathname === '/api/sync' && req.method === 'POST') {
    const body = await readBody(req)
    if (!body || !body.changes) {
      send(res, 400, { ok: false, msg: 'body.changes 不能为空' })
      return
    }
    const me = whoami(req)
    if (!me) {
      send(res, 401, { ok: false, code: 'need_login', msg: '请先登录' })
      return
    }
    if (!db.data) {
      send(res, 409, { ok: false, msg: '服务端还没有初始数据', needInit: true })
      return
    }
    const touched = applyChanges(body.changes, me)
    if (touched < 0) {
      send(res, 400, { ok: false, msg: '一次删除太多，已拒绝。如果确实要清理，请联系管理员' })
      return
    }
    // 乐观锁（软冲突）：客户端带上自己基于的版本号，服务端发现已经落后就照常写入，
    // 但回一个 conflict，让客户端立刻拉增量包把别人的改动合进来。
    const base = Number(body.baseVersion || 0)
    const conflict = !!base && base < db.version
    if (touched > 0) {
      commit()
    } else {
      pendingChanges = []
    }
    send(res, 200, { ok: true, version: db.version, touched: touched, conflict: conflict })
    return
  }

  if (pathname.startsWith('/api/')) {
    send(res, 404, { ok: false, msg: '接口不存在' })
    return
  }

  if (pathname.indexOf('/uploads/') === 0) {
    serveUpload(res, pathname)
    return
  }

  serveStatic(req, res, pathname)
})

loadKey()
load()
ensureDir(UPLOAD_DIR)
ensureDir(BACKUP_DIR)
upgradeLegacyPasswords()
backupNow('startup')

server.listen(PORT, '0.0.0.0', () => {
  console.log('')
  console.log('  校园委托 后端已启动')
  console.log('  ------------------------------------')
  console.log('  本机访问：  http://localhost:' + PORT)
  if (ACCESS_KEY) {
    console.log('  访问口令：  ' + ACCESS_KEY)
    console.log('  分享链接：  http://<公网IP>:' + PORT + '/?key=' + ACCESS_KEY)
  } else {
    console.log('  访问口令：  已关闭（任何人打开网址即可访问）')
    console.log('  分享链接：  http://<公网IP>:' + PORT + '/')
  }
  console.log('  数据文件：  ' + SQL_FILE + '（主）+ ' + DATA_FILE + '（镜像）' + (sqlStore ? '' : ' [SQLite 不可用，仅 JSON]'))
  console.log('  口令文件：  ' + KEY_FILE)
  console.log('  图片目录：  ' + UPLOAD_DIR)
  console.log('  备份目录：  ' + BACKUP_DIR + '（保留最近 ' + BACKUP_KEEP + ' 份）')
  console.log('  安全策略：  密码 scrypt 哈希 · 登录失败 ' + LOGIN_MAX_FAIL + ' 次锁 ' + LOGIN_LOCK_MS / 60000 + ' 分钟 · 限流 ' + RATE_MAX + ' 次/分钟/IP')
  console.log('  实时推送：  SSE /api/stream 已启用（轮询仍保留作降级）')
  console.log('  图片清理：  ' + (UPLOAD_CLEAN_INTERVAL_MS
    ? '每 ' + Math.round(UPLOAD_CLEAN_INTERVAL_MS / 60000) + ' 分钟扫描，宽限期 ' + Math.round(UPLOAD_GRACE_MS / 3600000) + ' 小时'
    : '已关闭（可手动调用 /api/admin/clean-uploads）'))
  console.log(
    '  AI 接口：  ' +
      (process.env.AI_API_KEY ? '已配置模型 ' + (process.env.AI_MODEL || 'gpt-4o-mini') : '未配置模型，使用规则兜底（演示不中断）')
  )
  const ps = Pay.payStatus(process.env)
  console.log(
    '  支付网关：  ' +
      (ps.channel === 'mock'
        ? 'mock 模拟渠道（资金流演示完整，不碰真实资金）'
        : ps.secretConfigured ? '真实渠道 ' + ps.channel + '（已配置密钥）' : '真实渠道 ' + ps.channel + '（缺密钥，建单会被拒绝）')
  )
  console.log('  当前版本：  ' + db.version + (db.data ? '（已有数据）' : '（空库，等待首次初始化）'))
  if (String(process.env.CC_SESSION_SECRET || '') === '') {
    console.log('  提示：生产环境请设置 CC_SESSION_SECRET，否则 token 签名密钥用默认值')
  }
  console.log('')
})

// 定时清理无用图片：首次延迟 1 分钟，避免启动时与新上传竞争。
// 清理异常绝不能影响服务，整段吞掉只记日志。
if (UPLOAD_CLEAN_INTERVAL_MS > 0) {
  setTimeout(() => {
    const run = () => {
      try {
        const r = UploadCleaner.clean(UPLOAD_DIR, db.data, { graceMs: UPLOAD_GRACE_MS })
        if (r.deleted) console.log('[清理] 自动清理删除', r.deleted, '张，释放', r.freedBytes, '字节')
      } catch (e) {
        console.error('[清理] 自动清理失败：', e.message)
      }
    }
    run()
    setInterval(run, UPLOAD_CLEAN_INTERVAL_MS).unref()
  }, 60000).unref()
}
