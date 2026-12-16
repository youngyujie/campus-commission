// 支付入口封装 —— 页面不直接碰支付渠道
// 双轨设计：
//   · 远端模式：先向后端 /api/pay/create 建支付单（金额由服务端按订单重算，留资金流水），
//     成功后调用方再走 store 的 rechargeDeposit 记账（本地押金仍是演示账本，保证老流程不中断）。
//   · 本地模式：只在本地记一张 mock 支付单，再由调用方走 rechargeDeposit 记账。
// 真实渠道（微信/校园卡）预留：后端配好密钥后把 channel 传进来即可，前端无需改动。
import { isRemote, call } from './api.js'
import { recordPaymentLocal, paymentsOf } from './store.js'

let clientSeq = 0
function clientKey(userId, type, amount) {
  clientSeq += 1
  return 'c-' + userId + '-' + type + '-' + Date.now() + '-' + clientSeq
}

// 发起一笔支付。opts: { userId, taskId, type, amount, channel }
// 返回 { ok, msg, payment, mode } —— 调用方据此决定是否继续记账。
export async function pay({ userId, taskId, type, amount, channel } = {}) {
  const n = Number(amount)
  if (!(n > 0)) return { ok: false, msg: '支付金额无效' }

  const key = clientKey(String(userId || ''), String(type || 'deposit'), n)

  // 远端：服务端建单（mock 立即 paid，真实渠道返回 pending + 凭证）
  if (isRemote()) {
    try {
      const res = await call(
        '/api/pay/create',
        {
          taskId: taskId || '',
          type: type || 'deposit',
          amount: n,
          channel: channel || 'mock',
          clientKey: key
        },
        10000
      )
      if (!res || !res.ok) return { ok: false, msg: (res && res.msg) || '支付单创建失败', mode: 'remote' }
      const p = res.payment || {}
      if (p.status === 'pending') {
        return { ok: false, msg: '支付单已创建，等待支付渠道回调确认', mode: 'remote', payment: p, pending: true }
      }
      return { ok: true, msg: res.msg || '支付成功', payment: p, mode: 'remote' }
    } catch (e) {
      return { ok: false, msg: '支付请求失败：' + (e && e.message ? e.message : '网络异常'), mode: 'remote' }
    }
  }

  // 本地：记一张 mock 支付单
  const noteMap = {
    deposit: '缴纳押金', release: '押金返还', refund: '押金退款', penalty: '押金扣罚'
  }
  const r = recordPaymentLocal({
    taskId, type, amount: n, channel: channel || 'mock',
    note: noteMap[String(type || 'deposit')] || '支付'
  })
  if (!r.ok) return { ok: false, msg: r.msg, mode: 'local' }
  return { ok: true, msg: '模拟支付成功', payment: r.payment, mode: 'local' }
}

export function myPayments(userId) {
  return paymentsOf(userId)
}
