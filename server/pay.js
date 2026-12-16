// 校园委托 · 支付网关（零依赖）
// 设计原则：
//   1. mock 渠道默认即可走通完整资金流 —— 演示不中断；
//   2. 真实渠道（wechat / campus）只留接口与验签骨架，未配置密钥时拒绝，绝不假装成功；
//   3. 密钥只在服务端环境变量 CC_PAY_SECRET，绝不下发；回调一律 HMAC-SHA256 验签；
//   4. 幂等：同一 clientKey 不重复建单，同一 outTradeNo 不重复入账；
//   5. 本模块只改传入的 db.data.payments 数组并回传变更信息，
//      markChange() / commit() 一律由路由层调用 —— 写操作唯一收口不被绕过。
const crypto = require('node:crypto')

const PAY_CHANNELS = ['mock', 'wechat', 'campus']
const PAY_TYPES = ['deposit', 'release', 'refund', 'penalty']
const PAY_STATUS = ['pending', 'paid', 'refunded', 'failed', 'closed']
const DEFAULT_SECRET = 'cc-demo-pay-secret-change-me'
const AMOUNT_MIN = 1
const AMOUNT_MAX = 200

// 押金规则：与 constants.js 保持一致（服务端权威重算，不信任前端金额）
function requiredDeposit(budget) {
  const b = Number(budget) || 0
  return Math.min(200, Math.max(50, b))
}

function secretOf(env) {
  const e = env || process.env
  return String(e.CC_PAY_SECRET || DEFAULT_SECRET)
}

function hmac(payload, secret) {
  return crypto.createHmac('sha256', secret).update(String(payload)).digest('hex')
}

// 回调签名：HMAC(outTradeNo|amount|status)
function sign(outTradeNo, amount, status, env) {
  return hmac(String(outTradeNo) + '|' + Number(amount) + '|' + String(status), secretOf(env))
}

function verifySign(outTradeNo, amount, status, signValue, env) {
  if (!signValue || typeof signValue !== 'string') return false
  const a = Buffer.from(signValue, 'hex')
  const b = Buffer.from(sign(outTradeNo, amount, status, env), 'hex')
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

function genOutTradeNo(channel) {
  const prefix = channel === 'mock' ? 'MOCK' : String(channel || 'PAY').toUpperCase().slice(0, 4)
  const ts = Date.now().toString(36).toUpperCase()
  const rnd = crypto.randomBytes(4).toString('hex').toUpperCase()
  return prefix + ts + rnd
}

function genId() {
  return 'pay' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex')
}

function ensureList(db) {
  if (!db || !db.data) return null
  if (!Array.isArray(db.data.payments)) db.data.payments = []
  return db.data.payments
}

// 创建支付单。
// body: { userId, taskId, type, amount, channel, clientKey }
// 返回 { ok, payment, changed, msg } —— changed 表示是否新建（路由据此决定是否 markChange+commit）
function createPayment(db, body, env) {
  const list = ensureList(db)
  if (!list) return { ok: false, msg: '数据未就绪' }

  const uid = String((body && body.userId) || '')
  if (!uid) return { ok: false, msg: '缺少用户' }

  const type = String((body && body.type) || 'deposit')
  if (PAY_TYPES.indexOf(type) < 0) return { ok: false, msg: '支付类型不合法' }

  const channel = String((body && body.channel) || 'mock')
  if (PAY_CHANNELS.indexOf(channel) < 0) return { ok: false, msg: '支付渠道不合法' }

  const amount = Math.round(Number(body && body.amount))
  if (!Number.isFinite(amount) || amount < AMOUNT_MIN || amount > AMOUNT_MAX) {
    return { ok: false, msg: '支付金额需在 ' + AMOUNT_MIN + '-' + AMOUNT_MAX + ' 元之间' }
  }

  // 幂等键：前端传 clientKey；没有就用 userId+taskId+type+amount 兜底去重
  const clientKey = String((body && body.clientKey) || '') ||
    [uid, String((body && body.taskId) || ''), type, amount].join('|')
  const existing = list.find((p) => p && p.clientKey === clientKey && p.status !== 'failed' && p.status !== 'closed')
  if (existing) return { ok: true, payment: existing, changed: false, msg: '支付单已存在' }

  // 真实渠道未配密钥 → 明确拒绝，绝不假装成功
  const e = env || process.env
  if (channel !== 'mock' && !e.CC_PAY_SECRET) {
    return { ok: false, code: 'channel_not_configured', msg: '真实支付渠道尚未配置，请使用 mock 演示渠道' }
  }

  const now = Date.now()
  const outTradeNo = genOutTradeNo(channel)
  const isMock = channel === 'mock'
  const payment = {
    id: genId(),
    userId: uid,
    taskId: String((body && body.taskId) || ''),
    type,
    amount,
    channel,
    // mock 立即成功；真实渠道先 pending，等 /api/pay/notify 带签名回调才入账
    status: isMock ? 'paid' : 'pending',
    outTradeNo,
    clientKey,
    createdAt: now,
    settledAt: isMock ? now : 0,
    // 真实渠道的支付凭证占位（接入商户后替换为二维码 / 小程序 prepay_id）
    credential: isMock ? '' : { channel, outTradeNo, amount, paySign: sign(outTradeNo, amount, 'paid', env) }
  }
  list.unshift(payment)
  return {
    ok: true,
    payment,
    changed: true,
    msg: isMock ? '模拟支付成功' : '支付单已创建，等待支付回调'
  }
}

// 支付回调：验签 + 幂等，只有 pending 单能被置为 paid
// body: { outTradeNo, amount, status, sign }
function notify(db, body, env) {
  const list = ensureList(db)
  if (!list) return { ok: false, msg: '数据未就绪' }

  const outTradeNo = String((body && body.outTradeNo) || '')
  const amount = Math.round(Number(body && body.amount))
  const status = String((body && body.status) || 'paid')
  const signValue = String((body && body.sign) || '')

  if (!outTradeNo) return { ok: false, msg: '缺少商户单号' }
  if (PAY_STATUS.indexOf(status) < 0) return { ok: false, msg: '支付状态不合法' }
  if (!verifySign(outTradeNo, amount, status, signValue, env)) {
    return { ok: false, code: 'bad_sign', msg: '回调签名校验失败' }
  }

  const p = list.find((x) => x && x.outTradeNo === outTradeNo)
  if (!p) return { ok: false, msg: '支付单不存在' }
  if (p.amount !== amount) return { ok: false, msg: '回调金额与订单不符' }
  // 幂等：已终结的单据再次回调，直接成功但不产生变更
  if (p.status !== 'pending') return { ok: true, payment: p, changed: false, msg: '回调已处理（幂等）' }

  p.status = status
  p.settledAt = Date.now()
  p.credential = ''
  return { ok: true, payment: p, changed: true, msg: '支付回调已入账' }
}

// 退款 / 扣罚：原单必须已支付，按幂等原则只处理一次
// body: { paymentId, amount, type }
function refund(db, body, env) {
  const list = ensureList(db)
  if (!list) return { ok: false, msg: '数据未就绪' }

  const paymentId = String((body && body.paymentId) || '')
  const p = list.find((x) => x && x.id === paymentId)
  if (!p) return { ok: false, msg: '支付单不存在' }
  if (p.status !== 'paid') return { ok: false, msg: '只有已支付的订单可退款' }
  if (p.refundedAt) return { ok: true, payment: p, changed: false, msg: '已退款（幂等）' }

  const type = String((body && body.type) || 'refund')
  if (PAY_TYPES.indexOf(type) < 0) return { ok: false, msg: '退款类型不合法' }
  const amount = Math.round(Number(body && body.amount))
  if (!Number.isFinite(amount) || amount < AMOUNT_MIN || amount > Number(p.amount)) {
    return { ok: false, msg: '退款金额超出原支付金额' }
  }

  p.status = type === 'penalty' ? 'paid' : 'refunded'
  p.refundAmount = amount
  p.refundType = type
  p.refundedAt = Date.now()
  return { ok: true, payment: p, changed: true, msg: type === 'penalty' ? '扣罚已记账' : '退款成功' }
}

function paymentsOf(db, userId) {
  const list = ensureList(db)
  if (!list) return []
  const uid = String(userId || '')
  return list.filter((p) => p && p.userId === uid).sort((a, b) => b.createdAt - a.createdAt)
}

function payStatus(env) {
  const e = env || process.env
  const channel = String(e.CC_PAY_CHANNEL || 'mock')
  return {
    channel: PAY_CHANNELS.indexOf(channel) >= 0 ? channel : 'mock',
    secretConfigured: !!e.CC_PAY_SECRET,
    secretIsDefault: !e.CC_PAY_SECRET || e.CC_PAY_SECRET === DEFAULT_SECRET,
    channels: PAY_CHANNELS.slice()
  }
}

module.exports = {
  PAY_CHANNELS, PAY_TYPES, PAY_STATUS,
  requiredDeposit, secretOf, sign, verifySign, genOutTradeNo,
  createPayment, notify, refund, paymentsOf, payStatus
}
