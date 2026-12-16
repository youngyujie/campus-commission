// 校园委托 · 接口自动化测试（零依赖，Node 内置 node:test + assert）
// 覆盖交接文档任务 E 的 8 条主链路：注册→登录→发单→接单→交付→验收→评价→申诉
// 隔离性：用临时目录跑一个独立服务实例，不碰真实 server/data.json。
const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('http')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawn } = require('child_process')

const ROOT = path.resolve(__dirname, '..')
const SERVER = path.join(ROOT, 'server', 'server.js')

function httpJson(port, method, apiPath, body, token) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body)
    const headers = { 'Content-Type': 'application/json' }
    if (token) headers['x-cc-token'] = token
    const req = http.request({ host: '127.0.0.1', port, path: apiPath, method, headers }, (res) => {
      let buf = ''
      res.on('data', (c) => (buf += c))
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, body: JSON.parse(buf) })
        } catch (e) {
          reject(new Error('响应不是 JSON: ' + buf.slice(0, 120)))
        }
      })
    })
    req.on('error', reject)
    if (data) req.write(data)
    req.end()
  })
}

async function waitUp(port, child) {
  for (let i = 0; i < 80; i++) {
    if (child.exitCode !== null) throw new Error('服务提前退出，code=' + child.exitCode)
    try {
      const r = await httpJson(port, 'GET', '/api/ping')
      if (r.status === 200 && r.body.ok) return r.body
    } catch (e) {
      /* 还没起来 */
    }
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error('服务启动超时')
}

test('8 条主链路：注册→登录→发单→接单→交付→验收→评价→申诉', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-api-test-'))
  const node = process.execPath
  const port = 3100 + Math.floor(Math.random() * 800)
  let log = ''
  let child = null

  try {
    // 服务用 __dirname 定位数据文件，所以复制 server.js/db.js 到临时目录再启动，
    // 保证测试完全隔离，不碰真实 server/data.json。
    fs.copyFileSync(SERVER, path.join(tmp, 'server.js'))
    // 自动复制 server.js 里 require('./xxx.js') 的同目录依赖。
    // 以后新增模块不用再改这里；不扫整个目录，避免把 data.json 带进临时目录。
    const srcText = fs.readFileSync(SERVER, 'utf8')
    const deps = new Set()
    const depRe = /require\(['"]\.\/([\w-]+\.js)['"]\)/g
    let dm
    while ((dm = depRe.exec(srcText))) deps.add(dm[1])
    deps.forEach((f) => {
      const src = path.join(ROOT, 'server', f)
      if (fs.existsSync(src)) fs.copyFileSync(src, path.join(tmp, f))
    })
    child = spawn(node, [path.join(tmp, 'server.js')], {
      cwd: tmp,
      env: {
        ...process.env,
        PORT: String(port),
        ACCESS_KEY: 'off',
        CC_SESSION_SECRET: 'test-secret-' + Date.now(),
        OWNER_PHONE: '13900000000',
        NODE_NO_WARNINGS: '1'
      },
      stdio: ['ignore', 'pipe', 'pipe']
    })
    child.stdout.on('data', (c) => (log += c.toString()))
    child.stderr.on('data', (c) => (log += c.toString()))
    t.after(() => {
      try {
        child.kill()
      } catch (e) {
        /* 忽略 */
      }
      try {
        fs.rmSync(tmp, { recursive: true, force: true })
      } catch (e) {
        /* 忽略 */
      }
    })

    const boot = await waitUp(port, child)
    assert.equal(boot.ok, true)

    // 空库初始化：前端种子由客户端推上来，这里造最小可用数据
    const seed = {
      seq: 100,
      categories: [{ key: 'errand', name: '代取代买', emoji: '🛵', color: '#FF8A3D', soft: '#FFF2E8', needItemPrice: true }],
      announcements: [],
      users: [],
      tasks: [], messages: [], notifications: [], ledger: [], favorites: [],
      reports: [], disputes: [], reviews: [], friends: [], portfolios: []
    }
    const init = await httpJson(port, 'POST', '/api/state', { data: seed })
    assert.equal(init.body.ok, true, '空库初始化应成功')

    // 1. 注册两个用户（发布方 / 接单方）
    const phoneA = '13900000001'
    const phoneB = '13900000002'
    const regA = await httpJson(port, 'POST', '/api/register', {
      username: 'pub' + Date.now().toString().slice(-5), phone: phoneA, password: 'abc123456', studentId: '2023000001'
    })
    const regB = await httpJson(port, 'POST', '/api/register', {
      username: 'taker' + Date.now().toString().slice(-5), phone: phoneB, password: 'abc123456', studentId: '2023000002'
    })
    assert.equal(regA.body.ok, true, '发布方注册应成功: ' + regA.body.msg)
    assert.equal(regB.body.ok, true, '接单方注册应成功: ' + regB.body.msg)
    assert.ok(!('password' in (regA.body.user || {})), '注册响应不得含 password')
    const tokenA = regA.body.token
    const tokenB = regB.body.token
    const uidA = regA.body.user.id
    const uidB = regB.body.user.id

    // 校验磁盘上密码已哈希
    const disk = JSON.parse(fs.readFileSync(path.join(tmp, 'data.json'), 'utf8'))
    const stored = disk.data.users.find((u) => u.id === uidA)
    assert.ok(stored.password.startsWith('scrypt$'), '磁盘密码必须是 scrypt 哈希')

    // 2. 登录
    const loginA = await httpJson(port, 'POST', '/api/login', { account: phoneA, password: 'abc123456' })
    assert.equal(loginA.body.ok, true, '登录应成功')
    assert.ok(loginA.body.token)

    // 3. 发单（pending）
    const taskId = 't-test-' + Date.now()
    const newTask = {
      id: taskId, title: '取快递', desc: '菜鸟驿站', category: 'errand', budget: 10,
      itemPrice: 0, place: '5号楼', deadline: Date.now() + 86400000,
      publisherId: uidA, assigneeId: '', status: 'pending', deposit: 0, audit: 'approved'
    }
    const pub = await httpJson(port, 'POST', '/api/sync', {
      changes: { tasks: { upsert: [newTask], remove: [] } }, baseVersion: 0
    }, tokenA)
    assert.equal(pub.body.ok, true, '发单应成功')

    // 4. 接单（assigned）：接单方改任务归属，服务端按「新记录归自己」放行
    const taken = Object.assign({}, newTask, { assigneeId: uidB, status: 'assigned', deposit: 10 })
    const take = await httpJson(port, 'POST', '/api/sync', {
      changes: { tasks: { upsert: [taken], remove: [] } }, baseVersion: 0
    }, tokenB)
    assert.equal(take.body.ok, true, '接单应成功')

    // 5. 交付（submitted）
    const submitted = Object.assign({}, taken, { status: 'submitted', submittedAt: Date.now() })
    const sub = await httpJson(port, 'POST', '/api/sync', {
      changes: { tasks: { upsert: [submitted], remove: [] } }, baseVersion: 0
    }, tokenB)
    assert.equal(sub.body.ok, true, '交付应成功')

    // 6. 验收（done）：发布方确认
    const done = Object.assign({}, submitted, { status: 'done', doneAt: Date.now() })
    const fin = await httpJson(port, 'POST', '/api/sync', {
      changes: { tasks: { upsert: [done], remove: [] } }, baseVersion: 0
    }, tokenA)
    assert.equal(fin.body.ok, true, '验收应成功')

    // 7. 评价（reviews 全公开）
    const review = {
      id: 'r-test-' + Date.now(), taskId, fromId: uidA, toId: uidB,
      stars: 5, text: '很准时', createdAt: Date.now()
    }
    const rev = await httpJson(port, 'POST', '/api/sync', {
      changes: { reviews: { upsert: [review], remove: [] } }, baseVersion: 0
    }, tokenA)
    assert.equal(rev.body.ok, true, '评价应成功')

    // 8. 申诉（disputes：发起人可见）
    const dispute = {
      id: 'd-test-' + Date.now(), taskId, fromId: uidB, reason: '报酬未付',
      status: 'open', reply: '', penalty: 0, resolvedAt: 0, createdAt: Date.now()
    }
    const dis = await httpJson(port, 'POST', '/api/sync', {
      changes: { disputes: { upsert: [dispute], remove: [] } }, baseVersion: 0
    }, tokenB)
    assert.equal(dis.body.ok, true, '申诉应成功')

    // 9. 全量拉取校验：状态最终为 done，且 password 不下发
    const state = await httpJson(port, 'GET', '/api/state', undefined, tokenA)
    assert.equal(state.body.ok === false, false)
    const t2 = state.body.data.tasks.find((x) => x.id === taskId)
    assert.equal(t2 && t2.status, 'done')
    assert.ok(!JSON.stringify(state.body.data).includes('password'), '全量数据不得泄露 password')

    // 10. 增量包校验
    const patch = await httpJson(port, 'GET', '/api/state?since=1', undefined, tokenA)
    assert.ok(patch.body.patch, '增量请求应返回 patch')
  } catch (e) {
    console.error('[测试日志尾部]\n' + log.slice(-1500))
    throw e
  }
})

test('AI 接口：规则兜底解析、价格建议、违规识别、登录拦截', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-ai-test-'))
  const port = 3900 + Math.floor(Math.random() * 100)
  let child = null
  let log = ''
  try {
    fs.copyFileSync(SERVER, path.join(tmp, 'server.js'))
    const srcText = fs.readFileSync(SERVER, 'utf8')
    const deps = new Set()
    const depRe = /require\(['"]\.\/([\w-]+\.js)['"]\)/g
    let dm
    while ((dm = depRe.exec(srcText))) deps.add(dm[1])
    deps.forEach((f) => {
      const src = path.join(ROOT, 'server', f)
      if (fs.existsSync(src)) fs.copyFileSync(src, path.join(tmp, f))
    })
    child = spawn(process.execPath, [path.join(tmp, 'server.js')], {
      cwd: tmp,
      env: { ...process.env, PORT: String(port), ACCESS_KEY: 'off', CC_SESSION_SECRET: 'ai-test-' + Date.now(), NODE_NO_WARNINGS: '1' },
      stdio: ['ignore', 'pipe', 'pipe']
    })
    child.stdout.on('data', (c) => (log += c.toString()))
    child.stderr.on('data', (c) => (log += c.toString()))
    t.after(() => {
      try { child && child.kill() } catch (e) { /* 忽略 */ }
      try { fs.rmSync(tmp, { recursive: true, force: true }) } catch (e) { /* 忽略 */ }
    })
    await waitUp(port, child)

    const reg = await httpJson(port, 'POST', '/api/register', {
      username: 'aitester', phone: '13900008888', password: 'abc123456'
    })
    const token = reg.body.token
    assert.ok(token, '测试账号应注册成功')

    // parse-task：验收用例填出至少 6 个字段
    const parsed = await httpJson(port, 'POST', '/api/ai/parse-task', {
      text: '明天下午三点帮我去菜鸟驿站取个中通，5号楼，给8块'
    }, token)
    assert.equal(parsed.body.ok, true)
    const f = parsed.body.fields
    assert.equal(f.category, 'errand')
    assert.equal(f.place, '菜鸟驿站')
    assert.equal(f.budget, 8)
    assert.ok(f.deadline > 0)
    assert.ok(Object.keys(f).filter((k) => k !== '_source').length >= 6, '应填出至少 6 个字段')

    // price-hint 结构
    const hint = await httpJson(port, 'POST', '/api/ai/price-hint', { category: 'errand' }, token)
    assert.equal(hint.body.ok, true)
    assert.ok(typeof hint.body.suggest === 'number')

    // moderate 违规 / 正常
    const bad = await httpJson(port, 'POST', '/api/ai/moderate', { text: '帮我代考高数' }, token)
    assert.equal(bad.body.banned, true)
    const good = await httpJson(port, 'POST', '/api/ai/moderate', { text: '帮我取个快递' }, token)
    assert.equal(good.body.banned, false)

    // 未登录拦截
    const noAuth = await httpJson(port, 'POST', '/api/ai/parse-task', { text: 'test' })
    assert.equal(noAuth.status, 401)
    assert.equal(noAuth.body.code, 'need_login')
  } catch (e) {
    console.error('[AI 测试日志尾部]\n' + log.slice(-1200))
    throw e
  }
})

test('字段级并发合并：两个客户端基于同一 rev 改不同字段，互不覆盖', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-merge-test-'))
  const port = 4000 + Math.floor(Math.random() * 100)
  let child = null
  let log = ''
  try {
    fs.copyFileSync(SERVER, path.join(tmp, 'server.js'))
    const srcText = fs.readFileSync(SERVER, 'utf8')
    const deps = new Set()
    const depRe = /require\(['"]\.\/([\w-]+\.js)['"]\)/g
    let dm
    while ((dm = depRe.exec(srcText))) deps.add(dm[1])
    deps.forEach((f) => {
      const src = path.join(ROOT, 'server', f)
      if (fs.existsSync(src)) fs.copyFileSync(src, path.join(tmp, f))
    })
    child = spawn(process.execPath, [path.join(tmp, 'server.js')], {
      cwd: tmp,
      env: { ...process.env, PORT: String(port), ACCESS_KEY: 'off', CC_SESSION_SECRET: 'merge-test-' + Date.now(), NODE_NO_WARNINGS: '1' },
      stdio: ['ignore', 'pipe', 'pipe']
    })
    child.stdout.on('data', (c) => (log += c.toString()))
    child.stderr.on('data', (c) => (log += c.toString()))
    t.after(() => {
      try { child && child.kill() } catch (e) { /* 忽略 */ }
      try { fs.rmSync(tmp, { recursive: true, force: true }) } catch (e) { /* 忽略 */ }
    })
    await waitUp(port, child)

    // 空库初始化
    const seed = {
      seq: 10,
      categories: [], announcements: [], users: [], tasks: [], messages: [], notifications: [],
      ledger: [], favorites: [], reports: [], disputes: [], reviews: [], friends: [], portfolios: []
    }
    await httpJson(port, 'POST', '/api/state', { data: seed })

    // 两个用户：A 发布，B 接单（两人都拥有这条任务）
    const a = await httpJson(port, 'POST', '/api/register', {
      username: 'mergeA', phone: '13900006661', password: 'abc123456'
    })
    const b = await httpJson(port, 'POST', '/api/register', {
      username: 'mergeB', phone: '13900006662', password: 'abc123456'
    })
    const tokenA = a.body.token
    const tokenB = b.body.token
    const uidA = a.body.user.id
    const uidB = b.body.user.id

    const taskId = 'merge-t1'
    const baseTask = {
      id: taskId, title: '原始标题', desc: '原始描述', category: 'errand', budget: 10,
      publisherId: uidA, assigneeId: uidB, status: 'assigned', deposit: 10
    }
    const created = await httpJson(port, 'POST', '/api/sync', {
      changes: { tasks: { upsert: [baseTask], remove: [] } }, baseVersion: 0
    }, tokenA)
    assert.equal(created.body.ok, true)

    // 读取服务端记录，拿到 rev 与服务端版本
    const state1 = await httpJson(port, 'GET', '/api/state', undefined, tokenA)
    const srv = state1.body.data.tasks.find((x) => x.id === taskId)
    assert.equal(srv.rev, 1, '新建记录 rev 应为 1')

    // A 改标题（带 _base = 服务端原始记录）
    const aEdit = Object.assign({}, srv, { title: 'A改的标题' })
    const r1 = await httpJson(port, 'POST', '/api/sync', {
      changes: { tasks: { upsert: [Object.assign({}, aEdit, { _base: srv })], remove: [] } }, baseVersion: 0
    }, tokenA)
    assert.equal(r1.body.ok, true)

    // B 基于同一份原始快照改报酬（此时服务端 rev 已是 2）
    const bEdit = Object.assign({}, srv, { budget: 99 })
    const r2 = await httpJson(port, 'POST', '/api/sync', {
      changes: { tasks: { upsert: [Object.assign({}, bEdit, { _base: srv })], remove: [] } }, baseVersion: 0
    }, tokenB)
    assert.equal(r2.body.ok, true)

    // 最终：A 的标题与 B 的报酬都应保留，rev=3；_base 不得落盘/下发
    const state2 = await httpJson(port, 'GET', '/api/state', undefined, tokenA)
    const finalTask = state2.body.data.tasks.find((x) => x.id === taskId)
    assert.equal(finalTask.title, 'A改的标题', 'A 改的字段应保留')
    assert.equal(finalTask.budget, 99, 'B 改的字段应生效')
    assert.equal(finalTask.desc, '原始描述', '双方都没改的字段保持原值')
    assert.equal(finalTask.rev, 3, 'rev 应递增到 3')
    assert.ok(!('password' in finalTask))
    assert.ok(!('_base' in finalTask), '_base 不能下发')
    const disk = JSON.parse(fs.readFileSync(path.join(tmp, 'data.json'), 'utf8'))
    assert.ok(!JSON.stringify(disk).includes('_base'), '_base 不能落盘')
  } catch (e) {
    console.error('[合并测试日志尾部]\n' + log.slice(-1200))
    throw e
  }
})

test('图片清理：只删无引用且过宽限期的图片，引用中/新上传/非白名单文件保留', async () => {
  const Cleaner = require(path.join(ROOT, 'server', 'upload-cleaner.js'))
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-upload-clean-'))
  const h = (c) => c.repeat(40)
  const H1 = h('a'), H2 = h('b'), H3 = h('c'), H4 = h('d')
  const mon = '202612'
  try {
    // 四张图：引用中、无引用过期、无引用新上传、非白名单
    const files = [
      [mon + '/' + H1 + '.jpg', 'in-use'],
      [mon + '/' + H2 + '.jpg', 'old-unused'],
      [mon + '/' + H3 + '.png', 'fresh-unused'],
      [mon + '/notes.txt', 'not-an-image'],
    ]
    const now = Date.now()
    files.forEach(([rel, content], i) => {
      const abs = path.join(tmp, rel)
      fs.mkdirSync(path.dirname(abs), { recursive: true })
      fs.writeFileSync(abs, content)
      const ts = i === 2 ? now : now - 48 * 3600000 // 新上传的不够宽限期
      fs.utimesSync(abs, ts / 1000, ts / 1000)
    })

    // 引用散在不同集合的不同字段（含数组、嵌套），验证递归扫描覆盖全
    const data = {
      users: [{ avatar: '/uploads/' + mon + '/' + H1 + '.jpg', avatarHistory: [] }],
      messages: [{ image: '昨天发的 /uploads/' + mon + '/' + H1 + '.jpg 还在吗' }],
    }

    // 先预览
    const preview = Cleaner.clean(tmp, data, { dryRun: true, graceMs: 24 * 3600000, now })
    assert.equal(preview.dryRun, true)
    assert.equal(preview.deleted, 1, '预览只标记 1 张可删')
    assert.ok(fs.existsSync(path.join(tmp, mon, H2 + '.jpg')), '预览不能真删文件')

    // 实际清理
    const r = Cleaner.clean(tmp, data, { graceMs: 24 * 3600000, now })
    assert.equal(r.referenced, 1, '应识别出 1 个引用')
    assert.equal(r.deleted, 1, '只删 1 张无引用且过期的图')
    assert.ok(!fs.existsSync(path.join(tmp, mon, H2 + '.jpg')), '过期无引用图被删')
    assert.ok(fs.existsSync(path.join(tmp, mon, H1 + '.jpg')), '被引用的图保留')
    assert.ok(fs.existsSync(path.join(tmp, mon, H3 + '.png')), '宽限期内新图保留')
    assert.ok(fs.existsSync(path.join(tmp, mon, 'notes.txt')), '非白名单文件保留')
    assert.equal(r.errors.length, 0)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('支付网关：mock 资金流、金额服务端重算、幂等、订单隔离、回调验签、退款', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-pay-test-'))
  const port = 4100 + Math.floor(Math.random() * 100)
  let child = null
  let log = ''
  try {
    fs.copyFileSync(SERVER, path.join(tmp, 'server.js'))
    const srcText = fs.readFileSync(SERVER, 'utf8')
    const deps = new Set()
    const depRe = /require\(['"]\.\/([\w-]+\.js)['"]\)/g
    let dm
    while ((dm = depRe.exec(srcText))) deps.add(dm[1])
    deps.forEach((f) => {
      const src = path.join(ROOT, 'server', f)
      if (fs.existsSync(src)) fs.copyFileSync(src, path.join(tmp, f))
    })
    child = spawn(process.execPath, [path.join(tmp, 'server.js')], {
      cwd: tmp,
      env: { ...process.env, PORT: String(port), ACCESS_KEY: 'off',
        CC_SESSION_SECRET: 'pay-test-' + Date.now(), CC_PAY_SECRET: 'unit-test-pay-secret',
        NODE_NO_WARNINGS: '1' },
      stdio: ['ignore', 'pipe', 'pipe']
    })
    child.stdout.on('data', (c) => (log += c.toString()))
    child.stderr.on('data', (c) => (log += c.toString()))
    t.after(() => {
      try { child && child.kill() } catch (e) { /* 忽略 */ }
      try { fs.rmSync(tmp, { recursive: true, force: true }) } catch (e) { /* 忽略 */ }
    })
    await waitUp(port, child)

    // 空库初始化
    const seed = {
      seq: 100,
      categories: [{ key: 'errand', name: '代取代买', emoji: '🛵', color: '#FF8A3D', soft: '#FFF2E8', needItemPrice: true }],
      announcements: [], users: [], tasks: [], messages: [], notifications: [], ledger: [],
      payments: [], favorites: [], reports: [], disputes: [], reviews: [], friends: [], portfolios: []
    }
    const init = await httpJson(port, 'POST', '/api/state', { data: seed })
    assert.equal(init.body.ok, true, '空库初始化应成功')

    // 注册两个账号，验证订单隔离
    const regA = await httpJson(port, 'POST', '/api/register', {
      username: 'payA', phone: '13900001111', password: 'abc123456', studentId: '2023000011'
    })
    const regB = await httpJson(port, 'POST', '/api/register', {
      username: 'payB', phone: '13900002222', password: 'abc123456', studentId: '2023000022'
    })
    const tokenA = regA.body.token
    const tokenB = regB.body.token
    assert.ok(tokenA && tokenB, '两个账号应注册成功: ' + regA.body.msg + ' / ' + regB.body.msg)
    const idA = regA.body.user.id
    const idB = regB.body.user.id

    // 建一个订单（budget=80 → 服务端应据此把押金重算成 80）
    const taskId = 't-pay-' + Date.now()
    const newTask = {
      id: taskId, title: '支付测试订单', desc: '菜鸟驿站', category: 'errand', budget: 80,
      itemPrice: 0, place: '5号楼', deadline: Date.now() + 86400000,
      publisherId: idB, assigneeId: '', status: 'pending', deposit: 0, audit: 'approved'
    }
    const pub = await httpJson(port, 'POST', '/api/sync', {
      changes: { tasks: { upsert: [newTask], remove: [] } }, baseVersion: 0
    }, tokenB)
    assert.equal(pub.body.ok, true, '发单应成功: ' + JSON.stringify(pub.body).slice(0, 150))

    // mock 建单：前端故意传 amount=999，服务端必须按 task.budget 重算成 requiredDeposit(80)=80
    const created = await httpJson(port, 'POST', '/api/pay/create', {
      taskId, type: 'deposit', amount: 999, channel: 'mock', clientKey: 'unit-ck-1'
    }, tokenA)
    assert.equal(created.body.ok, true, JSON.stringify(created.body))
    assert.equal(created.body.payment.status, 'paid', 'mock 渠道应立即成功')
    assert.equal(created.body.payment.amount, 80, '金额必须由服务端按订单预算重算')
    const payId = created.body.payment.id
    const outTradeNo = created.body.payment.outTradeNo

    // 幂等：同一 clientKey 不重复建单
    const again = await httpJson(port, 'POST', '/api/pay/create', {
      taskId, type: 'deposit', amount: 999, clientKey: 'unit-ck-1'
    }, tokenA)
    assert.equal(again.body.changed, false, '重复 clientKey 应命中幂等')

    // orders 只看自己的；B 账号看不到 A 的支付单
    const mine = await httpJson(port, 'GET', '/api/pay/orders', undefined, tokenA)
    assert.equal(mine.body.ok, true)
    assert.ok(mine.body.orders.length >= 1)
    assert.ok(mine.body.orders.every((x) => x.userId === idA), '订单应属于本人')
    const other = await httpJson(port, 'GET', '/api/pay/orders', undefined, tokenB)
    assert.ok(other.body.orders.every((x) => x.userId !== idA), 'B 不应看到 A 的支付单')

    // 回调验签：坏签名被拒，正确签名幂等
    const badSign = await httpJson(port, 'POST', '/api/pay/notify', {
      outTradeNo, amount: 80, status: 'paid', sign: 'deadbeef'
    }, tokenA)
    assert.equal(badSign.status, 400)
    assert.equal(badSign.body.code, 'bad_sign')

    // 未登录拦截
    const noAuth = await httpJson(port, 'POST', '/api/pay/create', {
      taskId, type: 'deposit', amount: 50
    })
    assert.equal(noAuth.status, 401)
    assert.equal(noAuth.body.code, 'need_login')

    // 退款：只能退自己的单，成功后 status=refunded
    const refund = await httpJson(port, 'POST', '/api/pay/refund', {
      paymentId: payId, amount: 80, type: 'refund'
    }, tokenA)
    assert.equal(refund.body.ok, true, JSON.stringify(refund.body))
    assert.equal(refund.body.payment.status, 'refunded')
    const refundOther = await httpJson(port, 'POST', '/api/pay/refund', {
      paymentId: payId, amount: 80
    }, tokenB)
    assert.equal(refundOther.status, 403, 'B 不能退 A 的单')
  } catch (e) {
    console.error('[支付测试日志尾部]\n' + log.slice(-1200))
    throw e
  }
})
