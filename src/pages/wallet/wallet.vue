<template>
  <view class="cc-page">
    <AppHeader title="我的钱包" :back="true" />

    <view class="body">
      <view class="card">
        <view class="row between">
          <text class="section-title mb-0">我的钱包</text>
          <text class="wallet-hint">线下结算 · 平台仅记账</text>
        </view>

        <view class="wallet-row">
          <view class="w-item">
            <text class="w-num income">¥{{ wallet.income }}</text>
            <text class="w-label">累计收入</text>
          </view>
          <view class="w-item">
            <text class="w-num expense">¥{{ wallet.expense }}</text>
            <text class="w-label">累计支出</text>
          </view>
          <view class="w-item">
            <text class="w-num">¥{{ wallet.net }}</text>
            <text class="w-label">净收入</text>
          </view>
        </view>

        <view class="ledger">
          <text class="ledger-title">收入来源（{{ wallet.count }} 笔）</text>
          <view v-for="r in shownRecords" :key="r.id" class="lg">
            <view class="lg-icon" :class="r.type === 'income' ? 'lg-in' : 'lg-out'">
              <text class="lg-icon-text">{{ r.type === 'income' ? '↓' : '↑' }}</text>
            </view>
            <view class="col flex1">
              <text class="lg-title ellipsis">{{ r.taskTitle }}</text>
              <text class="lg-time">{{ r.dateLabel }} · {{ r.type === 'income' ? '接单收入' : '发单支出' }}</text>
            </view>
            <text class="lg-amt" :class="r.type === 'income' ? 'income' : 'expense'">
              {{ r.type === 'income' ? '+' : '-' }}{{ r.amount }}
            </text>
          </view>
          <view v-if="wallet.records.length > 5" class="lg-more" @tap="showAllLedger = !showAllLedger">
            <text class="lg-more-text">
              {{ showAllLedger ? '收起' : '查看全部 ' + wallet.records.length + ' 笔' }}
            </text>
          </view>
          <text v-if="!wallet.records.length" class="lg-empty">还没有收入记录，接一单试试</text>
        </view>
      </view>

      <!-- 押金：余额 / 缴纳 / 流水 -->
      <view class="card">
        <view class="row between">
          <text class="section-title mb-0">接单押金</text>
          <text class="wallet-hint">50 - 200 元 · 验收后返还</text>
        </view>
        <view class="row between mt-16">
          <view class="row">
            <text class="dep-num">¥{{ deposit }}</text>
            <text class="dep-label">可用押金</text>
          </view>
          <view class="mini-btn mini-soft" @tap="openRecharge">
            <text class="mini-btn-text blue">缴纳押金</text>
          </view>
        </view>
        <text class="dep-tip">接单需缴纳不低于订单报酬的押金；押金不足 50 元时需先补交</text>

        <view class="ledger">
          <text class="ledger-title">押金流水（{{ payFlow.length }} 笔）</text>
          <view v-for="p in shownFlow" :key="p.id" class="lg">
            <view class="lg-icon" :class="flowClass(p)">
              <text class="lg-icon-text">{{ flowIcon(p) }}</text>
            </view>
            <view class="col flex1">
              <text class="lg-title ellipsis">{{ flowLabel(p) }}</text>
              <text class="lg-time">{{ p.dateLabel }} · {{ p.channelLabel }}</text>
            </view>
            <text class="lg-amt" :class="flowClass(p)">
              {{ flowSign(p) }}{{ p.amount }}
            </text>
          </view>
          <view v-if="payFlow.length > 5" class="lg-more" @tap="showAllFlow = !showAllFlow">
            <text class="lg-more-text">
              {{ showAllFlow ? '收起' : '查看全部 ' + payFlow.length + ' 笔' }}
            </text>
          </view>
          <text v-if="!payFlow.length" class="lg-empty">暂无押金流水，缴纳后这里会显示</text>
        </view>
      </view>
    </view>

    <!-- 缴纳押金弹窗 -->
    <view v-if="showRecharge" class="mask" @tap="showRecharge = false">
      <view class="sheet pop" @tap.stop>
        <text class="sheet-title">缴纳押金</text>
        <text class="sheet-hint">演示环境使用模拟支付，不产生真实扣款</text>
        <text class="label">缴纳金额（元）</text>
        <input v-model="rechargeAmount" class="input" type="digit" placeholder="50" placeholder-class="ph" />
        <view class="quick-row">
          <text v-for="q in quickDeposit" :key="q" class="quick-chip" @tap="rechargeAmount = String(q)">{{ q }}</text>
        </view>
        <view class="row mt-32">
          <view class="btn btn-ghost flex1 mr-16" @tap="showRecharge = false">
            <text class="btn-text-dark">取消</text>
          </view>
          <view class="btn btn-primary flex1" @tap="doRecharge">
            <text class="btn-text-white">确认缴纳</text>
          </view>
        </view>
      </view>
    </view>
  </view>
</template>

<script>
import AppHeader from '../../components/AppHeader.vue'
import {
  currentUser, guardLogin, walletOf, depositOf, paymentsOf, dateLabel, rechargeDeposit, dataTick
} from '../../utils/store.js'
import { pay } from '../../utils/pay.js'

export default {
  components: { AppHeader },
  data() {
    return {
      showAllLedger: false,
      showAllFlow: false,
      showRecharge: false,
      rechargeAmount: '50',
      quickDeposit: [50, 100, 200]
    }
  },
  computed: {
    me() {
      // 依赖 dataTick：缴纳押金改的是同一对象引用，不读一下 ref Vue 不会重算
      dataTick.value
      const u = currentUser()
      return u ? { ...u } : null
    },
    wallet() {
      return walletOf(this.me ? this.me.id : '')
    },
    shownRecords() {
      return this.showAllLedger ? this.wallet.records : this.wallet.records.slice(0, 5)
    },
    deposit() {
      return depositOf(this.me)
    },
    // 押金流水：缴纳/冻结/返还/扣罚/退款，都来自支付单
    payFlow() {
      dataTick.value
      const uid = this.me ? this.me.id : ''
      return paymentsOf(uid).map((p) => {
        const labelMap = {
          deposit: '缴纳押金', release: '押金返还', refund: '押金退款', penalty: '押金扣罚'
        }
        const channelMap = { mock: '模拟支付', wechat: '微信支付', campus: '校园卡' }
        return Object.assign({}, p, {
          dateLabel: dateLabel(p.createdAt),
          channelLabel: channelMap[p.channel] || p.channel || '支付',
          baseLabel: p.note || labelMap[p.type] || '押金'
        })
      })
    },
    shownFlow() {
      return this.showAllFlow ? this.payFlow : this.payFlow.slice(0, 5)
    }
  },
  methods: {
    // 缴纳/返还为进账（绿），冻结/扣罚为出账（橙）
    flowClass(p) {
      return p.type === 'deposit' || p.type === 'release' || p.type === 'refund' ? 'lg-in' : 'lg-out'
    },
    flowIcon(p) {
      return this.flowClass(p) === 'lg-in' ? '↓' : '↑'
    },
    flowSign(p) {
      return this.flowClass(p) === 'lg-in' ? '+' : '-'
    },
    flowLabel(p) {
      return p.baseLabel
    },
    openRecharge() {
      this.rechargeAmount = '50'
      this.showRecharge = true
    },
    async doRecharge() {
      const amt = Number(this.rechargeAmount)
      if (!(amt > 0)) {
        uni.showToast({ title: '请输入有效金额', icon: 'none' })
        return
      }
      const me = this.me
      uni.showLoading({ title: '支付处理中…' })
      // 先走支付网关留资金流水，成功后再记押金账（本地演示与远端都兼容）
      const pr = await pay({ userId: me ? me.id : '', type: 'deposit', amount: amt })
      uni.hideLoading()
      if (!pr.ok) {
        uni.showToast({ title: pr.msg, icon: 'none' })
        return
      }
      const r = rechargeDeposit(amt)
      if (!r.ok) {
        uni.showToast({ title: r.msg, icon: 'none' })
        return
      }
      this.showRecharge = false
      uni.showToast({ title: r.msg, icon: 'none' })
    }
  },
  onLoad() {
    guardLogin()
  }
}
</script>

<style scoped>
.body {
  padding: 24rpx 32rpx 40rpx;
}
.card {
  background-color: var(--card);
  border-radius: 28rpx;
  padding: 28rpx;
  margin-bottom: 20rpx;
  box-shadow: 0 8rpx 28rpx rgba(76, 111, 255, 0.07);
}
.section-title {
  display: block;
  font-size: 26rpx;
  font-weight: 700;
  color: var(--ink);
  margin-bottom: 14rpx;
}
.mb-0 {
  margin-bottom: 0;
}
.wallet-hint {
  font-size: 20rpx;
  color: var(--ink-4);
}
.wallet-row {
  display: flex;
  flex-direction: row;
  margin-top: 22rpx;
  background-color: var(--bg);
  border-radius: 20rpx;
  padding: 24rpx 0;
}
.w-item {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
}
.w-num {
  font-size: 34rpx;
  font-weight: 800;
  color: var(--ink);
  line-height: 1.1;
  letter-spacing: -0.5rpx;
}
.w-num.income {
  color: #21c7a8;
}
.w-num.expense {
  color: #ff8a3d;
}
.w-label {
  font-size: 19rpx;
  color: var(--ink-3);
  margin-top: 8rpx;
}
.ledger {
  margin-top: 26rpx;
}
.ledger-title {
  display: block;
  font-size: 22rpx;
  color: var(--ink-3);
  margin-bottom: 8rpx;
}
.lg {
  display: flex;
  flex-direction: row;
  align-items: center;
  padding: 18rpx 0;
  border-bottom: 2rpx solid var(--bg);
}
.lg-icon {
  width: 56rpx;
  height: 56rpx;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-right: 16rpx;
  flex-shrink: 0;
}
.lg-in {
  background-color: var(--mint-soft);
}
.lg-out {
  background-color: var(--accent-soft);
}
.lg-icon-text {
  font-size: 26rpx;
  font-weight: 700;
  color: var(--ink-2);
}
.lg-title {
  font-size: 24rpx;
  color: var(--ink);
  font-weight: 600;
}
.lg-time {
  font-size: 19rpx;
  color: var(--ink-4);
  margin-top: 4rpx;
}
.lg-amt {
  font-size: 28rpx;
  font-weight: 800;
  margin-left: 12rpx;
}
.lg-amt.income {
  color: #21c7a8;
}
.lg-amt.expense {
  color: #ff8a3d;
}
.lg-more {
  padding: 20rpx 0 6rpx;
  text-align: center;
}
.lg-more-text {
  font-size: 21rpx;
  color: #4c6fff;
}
.lg-empty {
  display: block;
  font-size: 22rpx;
  color: var(--ink-4);
  padding: 20rpx 0;
}

/* ---- 押金卡片 ---- */
.mt-16 {
  margin-top: 16rpx;
}
.dep-num {
  font-size: 40rpx;
  font-weight: 800;
  color: #4c6fff;
  letter-spacing: -1rpx;
}
.dep-label {
  font-size: 20rpx;
  color: var(--ink-3);
  margin-left: 10rpx;
}
.dep-tip {
  display: block;
  font-size: 20rpx;
  color: var(--ink-4);
  margin-top: 14rpx;
  line-height: 1.5;
}
.mini-btn {
  height: 64rpx;
  padding: 0 24rpx;
  border-radius: 999rpx;
  display: flex;
  align-items: center;
  flex-shrink: 0;
  margin-left: 16rpx;
}
.mini-soft {
  background-color: var(--primary-soft);
}
.mini-btn-text {
  font-size: 22rpx;
  font-weight: 700;
}
.mini-btn-text.blue {
  color: #4c6fff;
}

/* ---- 缴纳弹窗 ---- */
.mask {
  position: fixed;
  left: 0;
  right: 0;
  top: 0;
  bottom: 0;
  background-color: rgba(20, 22, 31, 0.45);
  z-index: 200;
  display: flex;
  align-items: flex-end;
}
.sheet {
  width: 100%;
  background-color: var(--card);
  border-top-left-radius: 32rpx;
  border-top-right-radius: 32rpx;
  padding: 36rpx 32rpx;
  padding-bottom: calc(36rpx + env(safe-area-inset-bottom));
  box-sizing: border-box;
}
.sheet-title {
  display: block;
  font-size: 32rpx;
  font-weight: 800;
  color: var(--ink);
  margin-bottom: 12rpx;
}
.sheet-hint {
  display: block;
  font-size: 21rpx;
  color: var(--ink-4);
  margin-bottom: 24rpx;
}
.label {
  display: block;
  font-size: 24rpx;
  font-weight: 700;
  color: var(--ink);
  margin-bottom: 12rpx;
}
.input {
  height: 84rpx;
  line-height: 84rpx;
  background-color: var(--bg);
  border-radius: 16rpx;
  padding: 0 22rpx;
  font-size: 27rpx;
  color: var(--ink);
  box-sizing: border-box;
}
.ph {
  color: var(--ink-4);
  font-size: 25rpx;
}
.btn-text-dark {
  font-size: 26rpx;
  font-weight: 600;
  color: var(--ink-2);
}
.btn-text-white {
  font-size: 26rpx;
  font-weight: 700;
  color: #ffffff;
}
.quick-row {
  display: flex;
  flex-direction: row;
  margin-top: 14rpx;
}
.quick-chip {
  font-size: 23rpx;
  color: #4c6fff;
  background-color: var(--primary-soft);
  padding: 10rpx 24rpx;
  border-radius: 999rpx;
  margin-right: 12rpx;
}
</style>
