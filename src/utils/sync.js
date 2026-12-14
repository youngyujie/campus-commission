// 与后端同步
// 连不上 /api/ping → 纯本地模式；连得上 → 共享模式
// 共享模式下必须登录：服务端只下发「这个人该看的」那部分数据
import { SHARED_KEYS, sharedSnapshot, applyShared, applyPatch, setPersistHook, setRemoteLoginHook, logout } from './store.js'
import {
  setBase,
  setKey,
  getKey,
  getBase,
  setRemote,
  setToken,
  loadToken,
  getToken,
  setServerUp,
  get,
  call,
  ping
} from './api.js'

const KEY_STORE = 'cc_access_key_v1'

let enabled = false
let version = 0
let lastSent = null
let pushTimer = null
let polling = null
let needKey = false
let needLogin = false
// SSE：只做「有变更了」的实时提醒，真正落地仍走 pullSince/applyPatch，
// 这样断线、版本断层、本地未推送改动等边界情况和轮询完全一致。
let stream = null
let streamReady = false

function resolveBase() {
  try {
    // 支持用 ?api=https://你的服务器 指定后端，静态托管时也能连自己的服务器
    const q = new URLSearchParams(location.search || '')
    const given = q.get('api')
    if (given) return String(given).replace(/\/+$/, '')
    return location.origin
  } catch (e) {
    return ''
  }
}

// 口令来源：优先 URL 里的 ?key=，其次本地记住的
function resolveKey() {
  try {
    const q = new URLSearchParams(location.search || '')
    const k = q.get('key')
    if (k) {
      try {
        uni.setStorageSync(KEY_STORE, String(k))
      } catch (e) {
        /* 忽略 */
      }
      return String(k)
    }
  } catch (e) {
    /* 忽略 */
  }
  try {
    return String(uni.getStorageSync(KEY_STORE) || '')
  } catch (e) {
    return ''
  }
}

export function saveKey(k) {
  const v = String(k || '').trim()
  try {
    uni.setStorageSync(KEY_STORE, v)
  } catch (e) {
    /* 忽略 */
  }
  setKey(v)
  needKey = false
}

export function keyMissing() {
  return needKey
}

export function loginMissing() {
  return needLogin
}

function emitSync() {
  try {
    uni.$emit('state:sync')
  } catch (e) {
    /* 忽略 */
  }
}

function diffChanges(prev, now) {
  const changes = {}
  SHARED_KEYS.forEach((name) => {
    const a = (prev && prev[name]) || []
    const b = now[name] || []
    // 有的集合（categories）用 key 而不是 id，统一取一个主键，否则会永远被判为「有改动」
    const pk = (x) => (x.id !== undefined && x.id !== null ? x.id : x.key)
    const mapA = new Map(a.map((x) => [pk(x), x]))
    const mapB = new Map(b.map((x) => [pk(x), x]))
    const upsert = []
    b.forEach((item) => {
      const old = mapA.get(pk(item))
      if (!old || JSON.stringify(old) !== JSON.stringify(item)) {
        // 带上「我开始改之前的那份」作为基线：服务端据此只覆盖我真正改过的字段，
        // 并发编辑时不会被整条覆盖（字段级三方合并）。老服务端会忽略 _base。
        if (old) upsert.push(Object.assign({}, item, { _base: old }))
        else upsert.push(item)
      }
    })
    const remove = []
    a.forEach((item) => {
      if (!mapB.has(pk(item))) remove.push(pk(item))
    })
    if (upsert.length || remove.length) changes[name] = { upsert, remove }
  })
  if (now.seq !== undefined && (!prev || prev.seq !== now.seq)) {
    changes.scalars = { seq: now.seq }
  }
  return changes
}

function hasPending() {
  if (!enabled || !lastSent) return false
  return Object.keys(diffChanges(lastSent, sharedSnapshot())).length > 0
}

async function pushNow() {
  if (!enabled) return
  const now = sharedSnapshot()
  const changes = diffChanges(lastSent, now)
  if (!Object.keys(changes).length) return
  const base = version
  // 带上「我这一版基于哪个版本」：服务端据此判断是否已经被别人抢先改过
  const res = await call('/api/sync', { changes, baseVersion: base })
  if (res && res.ok) {
    version = res.version
    lastSent = now
    // 软冲突：别人在我推之前也写了。立刻按「我原来的基线」拉一次增量，
    // 把别人的改动合进来（服务端已经接受我的写入，不会丢数据）
    if (res.conflict) pullSince(base)
  } else if (res && res.__conflict) {
    await initServer(now)
  }
}

async function initServer(snapshot) {
  const res = await call('/api/state', { data: snapshot })
  if (res && res.ok) {
    version = res.version || 1
    lastSent = snapshot
  }
}

export function schedulePush() {
  if (!enabled) return
  clearTimeout(pushTimer)
  pushTimer = setTimeout(() => {
    pushNow()
  }, 350)
}

// 轻量内容签名：集合数量 + 任务状态 + seq。用来判断远端数据到底变没变，
// 不能只看 version —— 并发写入后版本号可能被推高，但本端还没拉到别人的改动。
function snapshotKey(s) {
  const tasks = (s.tasks || [])
    .map((t) => t.id + ':' + t.status + ':' + (t.assigneeId || '') + ':' + (t.title || ''))
    .join('|')
  // 用户的封禁 / 角色 / 信誉分变化也要能同步到其它设备
  const users = (s.users || [])
    .map((u) => u.id + ':' + (u.status || '') + ':' + (u.role || '') + ':' + (u.credit || 0))
    .join('|')
  const counts = SHARED_KEYS.map((k) => (s[k] || []).length).join(',')
  return counts + '#' + tasks + '#' + users + '#' + (s.seq || 0)
}

// 拉一次数据：带 since 走增量包，服务端变更日志覆盖不到时自动回退全量
async function pullSince(since) {
  if (!enabled) return false
  // 本地还有没推上去的改动，先不拉，避免覆盖
  if (hasPending()) return false
  const res = await get('/api/state' + (since ? '?since=' + since : ''))
  if (!res) return false
  if (res.__needLogin || res.__needKey) return false
  if (res.unchanged) {
    if (typeof res.version === 'number') version = res.version
    return false
  }
  // 请求期间本地又产生了新改动 → 丢弃这次结果
  if (hasPending()) return false
  // 过期响应（版本比本端还旧）→ 丢弃，避免把刚发布的内容覆盖掉
  if (typeof res.version === 'number' && res.version < version) return false

  // 增量包：只应用变化的记录
  if (res.patch) {
    version = res.version
    applyPatch(res.patch)
    lastSent = sharedSnapshot()
    emitSync()
    return true
  }

  if (!res.data) return false
  if (snapshotKey(res.data) === snapshotKey(sharedSnapshot())) {
    if (typeof res.version === 'number') version = res.version
    return false
  }
  version = res.version
  applyShared(res.data)
  lastSent = sharedSnapshot()
  emitSync()
  return true
}

// ---------------- SSE 实时提醒 ----------------
// EventSource 不能带自定义请求头，口令与 token 走 query（与 ?key= 分享链接一致）。
function streamUrl() {
  const base = getBase()
  if (!base) return ''
  const q = new URLSearchParams()
  const k = getKey()
  const t = getToken()
  if (k) q.set('key', k)
  if (t) q.set('token', t)
  // 托管平台分享码透传
  try {
    const cur = new URLSearchParams(location.search || '')
    const sc = cur.get('sharecode')
    if (sc) q.set('sharecode', sc)
  } catch (e) {
    /* 忽略 */
  }
  return base + '/api/stream?' + q.toString()
}

function onStreamEvent(e) {
  let data = null
  try {
    data = JSON.parse(e.data)
  } catch (err) {
    return
  }
  if (!data || typeof data.version !== 'number') return
  // 自己刚才写入的版本（推送是 commit 后发的，本地可能已经推完并更新过 version）
  if (data.version <= version) return
  // 直接走 pullSince：它已经处理了 hasPending / patch / 全量回退 / emitSync 的所有边界
  pullSince(version)
}

function stopStream() {
  if (stream) {
    try {
      stream.close()
    } catch (e) {
      /* 忽略 */
    }
    stream = null
  }
  streamReady = false
}

function startStream() {
  // 小程序 / 老浏览器没有 EventSource：轮询照常工作
  if (!enabled || typeof EventSource === 'undefined') return
  if (stream || !getToken()) return
  const url = streamUrl()
  if (!url) return
  try {
    stream = new EventSource(url)
  } catch (e) {
    stream = null
    return
  }
  stream.onopen = () => {
    streamReady = true
    // 重连后补拉一次，把断线期间漏掉的变化合进来
    pullSince(version)
    console.log('[SSE] 已连接')
  }
  stream.onerror = () => {
    streamReady = false
    // 登录态已清（登出 / 会话失效）：别再拿旧 token 无限重连
    if (!getToken()) {
      stopStream()
      return
    }
    // 其余情况靠 EventSource 自带的 retry:1500 自动重连；这里不手动 close，
    // 否则会陷入「关了又开、开了又关」。彻底连不上时轮询仍在，不影响功能。
  }
  // hello 只用于握手，补拉由 onopen 统一做，避免重复请求
  ;['message', 'task', 'notification', 'change'].forEach((type) => {
    if (stream) stream.addEventListener(type, onStreamEvent)
  })
}

let pollTick = 0

function startPolling() {
  if (polling) return
  polling = setInterval(() => {
    pollTick += 1
    // 后台标签页降频：每 8 个周期（约 32 秒）才拉一次，省流量也省服务器
    let hidden = false
    try {
      hidden = typeof document !== 'undefined' && document.hidden
    } catch (e) {
      hidden = false
    }
    if (hidden && pollTick % 8 !== 0) return
    pullSince(version)
  }, 4000)
}

// 登录后拉一次「自己的那份数据」
export async function pullState() {
  const res = await get('/api/state')
  if (!res) return false
  if (res.__needLogin) {
    // 会话已失效：连本地登录态一起清掉，否则页面以为自己还登录着，
    // 所有接口却一直返回「请先登录」，卡在半登录状态。
    stopStream()
    logout()
    return false
  }
  if (res.__needKey) return false

  enabled = true
  needLogin = false
  setRemote(true)
  setPersistHook(schedulePush)

  if (res.data) {
    applyShared(res.data)
    version = res.version
    lastSent = sharedSnapshot()
  } else {
    version = res.version || 0
    lastSent = sharedSnapshot()
  }
  startPolling()
  startStream()
  emitSync()
  console.log('[同步] 已拉取个人数据，版本', version, stream ? '· SSE 已订阅' : '· 仅轮询')
  return true
}

export async function bootstrap() {
  const b = resolveBase()
  setBase(b)
  setKey(resolveKey())
  loadToken()

  // 登录成功之后要拉数据，把钩子交给 store
  setRemoteLoginHook(pullState)

  // 冷启动 / 网络抖动：ping 失败后等 1.2 秒再试一次，避免误判成「本地模式」
  let p = await ping(6000)
  if (!p || !p.ok) {
    await new Promise((r) => setTimeout(r, 1200))
    p = await ping(8000)
  }
  if (!p || !p.ok) {
    enabled = false
    setServerUp(false)
    setRemote(false)
    console.log('[同步] 没检测到后端，使用纯本地模式')
    return false
  }
  setServerUp(true)

  // 服务端说这个口令不行（不管我们有没有带）→ 都要挡
  if (p.needKey) {
    needKey = true
    enabled = false
    setRemote(false)
    console.log('[同步] 后端需要访问口令')
    return 'needkey'
  }
  needKey = false

  // 空库：先把本地种子推上去，否则没人能登录
  if (!p.initialized) {
    await initServer(sharedSnapshot())
    needLogin = true
    return 'needlogin'
  }

  // 还没登录：不拉数据，等登录
  if (!getToken()) {
    needLogin = true
    stopStream()
    return 'needlogin'
  }

  const ok = await pullState()
  if (!ok) {
    needLogin = true
    setToken('')
    return 'needlogin'
  }
  return true
}

// 只跑一次 bootstrap，App 和登录页共用同一个结果
let bootPromise = null
export function bootstrapOnce() {
  if (!bootPromise) bootPromise = bootstrap()
  return bootPromise
}

// 填了口令之后重新连一次
export async function reconnect(k) {
  saveKey(k)
  clearInterval(polling)
  polling = null
  stopStream()
  return bootstrap()
}

export function syncStatus() {
  return { enabled, version, needKey, needLogin, sse: !!streamReady }
}

// 调试出口：排查「轮询没发」时看看到底哪里还有未推送的差异
if (typeof window !== 'undefined') {
  window.__ccSync = {
    status: () => ({
      enabled,
      version,
      sse: !!streamReady,
      pendingKeys: lastSent ? Object.keys(diffChanges(lastSent, sharedSnapshot())) : ['no-lastSent']
    }),
    localCounts: () => {
      const s = sharedSnapshot()
      return SHARED_KEYS.reduce((o, k) => ((o[k] = (s[k] || []).length), o), {})
    },
    sentCounts: () => {
      if (!lastSent) return null
      return SHARED_KEYS.reduce((o, k) => ((o[k] = (lastSent[k] || []).length), o), {})
    }
  }
}
