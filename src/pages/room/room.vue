<template>
  <view class="cc-page room-page">
    <view class="room-hdr">
      <view :style="{ height: statusBarHeight + 'px' }"></view>
      <view class="room-hdr-bar">
        <text class="room-back" @tap="goBack">‹</text>
        <view class="col flex1" @tap="goProfile">
          <text class="room-title">{{ other ? other.nickname || other.name : '聊天' }}</text>
          <text class="room-sub ellipsis">{{ task ? task.title : '' }}</text>
        </view>
        <text class="room-more" @tap="goTask">详情</text>
      </view>
    </view>

    <!-- 聊天权限横幅 -->
    <view v-if="!perm.friend" class="temp-bar" :class="{ 'temp-bar-out': !perm.ok }">
      <view class="col flex1">
        <text class="temp-title">{{ perm.ok ? '临时聊天中' : '临时聊天已结束' }}</text>
        <text class="temp-sub">
          {{ perm.ok ? '还可发送 ' + perm.remaining + ' / ' + perm.limit + ' 句，添加好友后不限' : '已聊满 ' + perm.limit + ' 句，添加好友后可继续' }}
        </text>
      </view>
      <view class="temp-btn" @tap="onAddFriend">
        <text class="temp-btn-text">{{ friendLabel }}</text>
      </view>
    </view>
    <view v-else class="friend-bar">
      <text class="friend-bar-text">已是好友 · 不限聊天次数</text>
    </view>

    <scroll-view class="msgs" scroll-y :scroll-into-view="scrollTo" :scroll-with-animation="true" @scroll="onScroll">
      <view v-if="task" class="tip">
        <text class="tip-text">关于「{{ task.title }}」· {{ task.st.name }}</text>
      </view>

      <view v-for="m in msgs" :key="m.id" :id="'m' + m.id" class="msg" :class="{ 'msg-mine': m.mine }">
        <Avatar v-if="!m.mine" :value="other ? other.avatar : '🙂'" :size="68" />
        <view class="col msg-body">
          <view class="bubble" :class="{ 'bubble-mine': m.mine }">
            <image v-if="m.image" class="msg-img" :src="m.image" mode="widthFix" />
            <text v-if="m.text" class="msg-text" :class="{ 'msg-text-mine': m.mine }">{{ m.text }}</text>
          </view>
          <text class="msg-time">{{ m.timeLabel }}</text>
        </view>
        <Avatar v-if="m.mine" :value="me ? me.avatar : '🙂'" :size="68" />
      </view>

      <!-- 发送失败的消息：红色感叹号 + 点击重试 -->
      <view v-for="f in failedMsgs" :key="f.id" class="msg msg-mine" :id="'m' + f.id">
        <view class="col msg-body">
          <view class="bubble bubble-mine bubble-failed" @tap="retrySend(f)">
            <text class="msg-text msg-text-mine">{{ f.text }}</text>
            <text class="retry-ico">!</text>
          </view>
          <text class="msg-time">发送失败 · 点击重发</text>
        </view>
        <Avatar :value="me ? me.avatar : '🙂'" :size="68" />
      </view>

      <view v-if="!msgs.length && !failedMsgs.length" class="empty">
        <text class="empty-emoji">💬</text>
        <text class="empty-text">还没有聊天记录，打个招呼吧</text>
      </view>

      <view id="bottom" class="msgs-bottom"></view>
    </scroll-view>

    <!-- 新消息浮标：离开底部时若有新消息，浮出提示并可点回到底部 -->
    <view v-if="newMsgCount > 0" class="newmsg-float" @tap="backToBottom">
      <text class="newmsg-float-text">{{ newMsgCount }} 条新消息 ↓</text>
    </view>

    <!-- 场景化话术面板：按订单状态/角色生成，点一条填入输入框可编辑 -->
    <view v-if="perm.ok && scriptOpen" class="script-panel">
      <view class="script-head">
        <text class="script-badge">✦ 场景话术</text>
        <text class="script-hint">点一条填入输入框，可改后再发</text>
        <text class="script-close" @tap="scriptOpen = false">收起</text>
      </view>
      <view class="script-tabs">
        <text
          v-for="(g, i) in scriptGroups"
          :key="g.name"
          class="script-tab"
          :class="{ 'script-tab-on': scriptGroup === i }"
          @tap="scriptGroup = i"
        >{{ g.name }}</text>
      </view>
      <view v-if="scriptGroups[scriptGroup]" class="script-items">
        <view v-for="(s, i) in scriptGroups[scriptGroup].items" :key="i" class="script-item" @tap="fillScript(s)">
          <text class="script-item-text">{{ s }}</text>
          <text class="script-item-ico">↗</text>
        </view>
      </view>
    </view>

    <view v-if="perm.ok" class="quick">
      <text class="quick-item quick-ai" @tap="toggleScripts">{{ scriptOpen ? '收起话术 ✕' : '✦ 场景话术' }}</text>
      <text v-for="(q, i) in quickReplies" :key="i" class="quick-item" @tap="sendQuick(q)">{{ q }}</text>
    </view>

    <view v-if="perm.ok" class="inputbar">
      <text class="input-img" @tap="pickImage">🖼️</text>
      <input
        v-model="draft"
        class="input"
        placeholder="说点什么…"
        placeholder-class="ph"
        confirm-type="send"
        @confirm="send"
      />
      <view class="send-btn" :class="{ 'send-btn-on': draft.trim() }" @tap="send">
        <text class="send-text">发送</text>
      </view>
    </view>

    <view v-else class="locked">
      <text class="locked-text">临时聊天已用完，添加好友后可继续聊天</text>
      <view class="locked-btn" @tap="onAddFriend">
        <text class="locked-btn-text">{{ friendLabel }}</text>
      </view>
    </view>
  </view>
</template>

<script>
import Avatar from '../../components/Avatar.vue'
import {
  currentUser,
  guardLogin,
  getUser,
  getTask,
  messagesWith,
  sendMessage,
  chatPermission,
  friendState,
  requestFriend,
  respondFriend
} from '../../utils/store.js'
import { pickImage as pickImageFile, compressImage, persistImage, MAX_IMAGE_DATA_LEN } from '../../utils/file.js'
import { toastError, toastInfo, haptic } from '../../utils/feedback.js'
import { chatScripts } from '../../utils/ai-assist.js'

export default {
  components: { Avatar },
  data() {
    return {
      statusBarHeight: 0,
      taskId: '',
      otherId: '',
      draft: '',
      msgs: [],
      failedMsgs: [],
      newMsgCount: 0,
      atBottom: true,
      scrollTo: '',
      permTick: 0,
      quickReplies: ['你好，我看到你的委托了', '方便什么时候交付？', '已经完成了，你看下', '收到，谢谢！'],
      scriptOpen: false,
      scriptGroup: 0
    }
  },
  computed: {
    scriptGroups() {
      const t = this.task
      const me = this.me
      // 接单方 = 当前用户是该单的接单人；否则按发布方处理
      const role = t && me && t.assigneeId === me.id ? 'taker' : 'publisher'
      return chatScripts({ role, status: t ? t.status : 'pending', category: t ? t.category : '' })
    },
    me() {
      return currentUser()
    },
    other() {
      return getUser(this.otherId)
    },
    task() {
      return getTask(this.taskId)
    },
    perm() {
      if (!(this.permTick >= 0) || !this.otherId) {
        return { ok: false, friend: false, remaining: 0, limit: 10 }
      }
      return chatPermission(this.otherId)
    },
    friendLabel() {
      if (!this.me) return '加好友'
      const st = friendState(this.me.id, this.otherId).status
      if (st === 'friend') return '已是好友'
      if (st === 'requested') return '已申请'
      if (st === 'incoming') return '同意申请'
      return '加好友'
    }
  },
  onLoad(options) {
    try {
      const info = uni.getSystemInfoSync()
      this.statusBarHeight = info.statusBarHeight || 0
    } catch (e) {
      this.statusBarHeight = 0
    }
    if (!guardLogin()) return
    this.taskId = options.taskId || ''
    this.otherId = options.otherId || ''
    this.load()
  },
  onShow() {
    this.load()
  },
  methods: {
    load() {
      const prev = this.msgs.length
      const next = messagesWith(this.otherId)
      // 不在底部且消息增加：累计未读新消息并浮出浮标
      if (!this.atBottom && next.length > prev) {
        this.newMsgCount += next.length - prev
      }
      this.msgs = next
      this.$nextTick(() => this.toBottom())
    },
    onScroll(e) {
      // uni scroll-view: 距底部超过 80px 视为「不在底部」
      const d = e && e.detail ? e.detail : {}
      const sh = d.scrollHeight || 0
      const st = d.scrollTop || 0
      const ch = d.clientHeight || 0
      const nearBottom = ch ? (sh - st - ch < 80) : true
      this.atBottom = nearBottom
      if (nearBottom) this.newMsgCount = 0
    },
    backToBottom() {
      this.newMsgCount = 0
      this.atBottom = true
      this.toBottom()
    },
    toBottom() {
      const last = this.msgs[this.msgs.length - 1]
      this.scrollTo = last ? 'm' + last.id : 'bottom'
    },
    send() {
      const text = this.draft.trim()
      if (!text) return
      const r = sendMessage({ toId: this.otherId, text })
      if (!r.ok) {
        toastError(r.msg)
        this.failedMsgs.push({ id: 'f' + Date.now(), text, toId: this.otherId })
        this.permTick++
        this.$nextTick(() => this.toBottom())
        return
      }
      this.draft = ''
      this.permTick++
      this.load()
    },
    /* 重试失败消息：成功则移除，失败保留并提示 */
    retrySend(f) {
      const r = sendMessage({ toId: f.toId, text: f.text })
      if (!r.ok) {
        toastError(r.msg)
        return
      }
      this.failedMsgs = this.failedMsgs.filter((x) => x.id !== f.id)
      toastInfo('已重新发送')
      this.load()
    },
    toggleScripts() {
      this.scriptOpen = !this.scriptOpen
      this.scriptGroup = 0
      haptic('light')
    },
    fillScript(s) {
      this.draft = s
      this.scriptOpen = false
      haptic('light')
      toastInfo('已填入，可修改后发送')
    },
    sendQuick(q) {
      const r = sendMessage({ toId: this.otherId, text: q })
      if (!r.ok) {
        uni.showToast({ title: r.msg, icon: 'none' })
        this.permTick++
        return
      }
      this.permTick++
      this.load()
    },
    onAddFriend() {
      if (!this.me) {
        uni.showToast({ title: '请先登录', icon: 'none' })
        return
      }
      const info = friendState(this.me.id, this.otherId)
      if (info.status === 'friend') {
        uni.showToast({ title: '你们已经是好友了', icon: 'none' })
        return
      }
      if (info.status === 'requested') {
        uni.showToast({ title: '已发送申请，等对方同意', icon: 'none' })
        return
      }
      if (info.status === 'incoming') {
        const r = respondFriend(info.row.id, true)
        uni.showToast({ title: r.msg, icon: 'none' })
        this.permTick++
        this.load()
        return
      }
      const r = requestFriend(this.otherId)
      uni.showToast({ title: r.msg, icon: 'none' })
      this.permTick++
    },
    async pickImage() {
      const f = await pickImageFile()
      if (!f) return
      uni.showLoading({ title: '处理中' })
      // 先压到 1200px 再传：手机原图直接转 base64 会有几 MB
      const raw = await compressImage(f.path, { max: 1200, quality: 0.88 })
      if (!raw) {
        uni.hideLoading()
        uni.showToast({ title: '读取图片失败', icon: 'none' })
        return
      }
      // 能连后端就上传成短 URL；纯本地模式仍退回 dataURL
      const data = await persistImage(raw)
      uni.hideLoading()
      if (!data) {
        uni.showToast({ title: '读取图片失败', icon: 'none' })
        return
      }
      if (data.indexOf('data:') === 0 && data.length > MAX_IMAGE_DATA_LEN) {
        uni.showToast({ title: '图片太大，换一张小一点的', icon: 'none' })
        return
      }
      const r = sendMessage({ toId: this.otherId, text: '', image: data })
      if (r.ok) this.load()
    },
    goBack() {
      const pages = getCurrentPages()
      if (pages.length > 1) uni.navigateBack({ delta: 1 })
      else uni.reLaunch({ url: '/pages/chat/chat' })
    },
    goTask() {
      uni.navigateTo({ url: '/pages/detail/detail?id=' + this.taskId })
    },
    goProfile() {
      if (!this.otherId) return
      uni.navigateTo({ url: '/pages/profile/profile?id=' + this.otherId })
    }
  }
}
</script>

<style scoped>
.room-page {
  display: flex;
  flex-direction: column;
  height: 100vh;
  box-sizing: border-box;
}
.room-hdr {
  background-color: var(--card);
  border-bottom: 2rpx solid var(--line);
  flex-shrink: 0;
}
.room-hdr-bar {
  display: flex;
  flex-direction: row;
  align-items: center;
  height: 96rpx;
  padding: 0 24rpx;
}
.room-back {
  font-size: 46rpx;
  color: var(--ink);
  width: 56rpx;
  line-height: 46rpx;
  margin-top: -6rpx;
}
.room-title {
  font-size: 29rpx;
  font-weight: 700;
  color: var(--ink);
  text-align: center;
}
.room-sub {
  font-size: 19rpx;
  color: var(--ink-3);
  text-align: center;
  margin-top: 2rpx;
}
.room-more {
  font-size: 23rpx;
  color: #4c6fff;
  padding: 8rpx 4rpx;
}
.msgs {
  flex: 1;
  padding: 20rpx 28rpx 0;
  box-sizing: border-box;
  overflow: hidden;
}
.tip {
  text-align: center;
  margin-bottom: 24rpx;
}
.tip-text {
  font-size: 19rpx;
  color: var(--ink-4);
  background-color: #eef0f6;
  padding: 8rpx 18rpx;
  border-radius: 999rpx;
}
.msg {
  display: flex;
  flex-direction: row;
  align-items: flex-start;
  margin-bottom: 24rpx;
}
.msg-mine {
  justify-content: flex-end;
}
.msg-avatar {
  width: 68rpx;
  height: 68rpx;
  border-radius: 50%;
  background-color: var(--bg);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 32rpx;
  flex-shrink: 0;
}
.msg-body {
  max-width: 460rpx;
  margin: 0 14rpx;
}
.msg-mine .msg-body {
  align-items: flex-end;
}
.bubble {
  background-color: var(--card);
  border-radius: 20rpx;
  padding: 18rpx 22rpx;
  box-shadow: 0 4rpx 14rpx rgba(20, 22, 31, 0.05);
}
.bubble-mine {
  background-color: #4c6fff;
}
.msg-text {
  font-size: 26rpx;
  color: var(--ink);
  line-height: 1.55;
}
.msg-text-mine {
  color: #ffffff;
}
.msg-img {
  width: 300rpx;
  border-radius: 12rpx;
}
.newmsg-float {
  position: absolute;
  right: 28rpx;
  bottom: 180rpx;
  z-index: 50;
  padding: 14rpx 26rpx;
  border-radius: 999rpx;
  background-color: #4c6fff;
  color: #ffffff;
  font-size: 22rpx;
  font-weight: 600;
  box-shadow: 0 10rpx 26rpx rgba(76, 111, 255, 0.35);
}
.newmsg-float:active {
  transform: scale(0.96);
}
.bubble-failed {
  position: relative;
  background-color: #7c8394;
  padding-right: 56rpx;
}
.retry-ico {
  position: absolute;
  right: 16rpx;
  top: 50%;
  transform: translateY(-50%);
  width: 32rpx;
  height: 32rpx;
  border-radius: 999rpx;
  background-color: #e5484d;
  color: #ffffff;
  font-size: 22rpx;
  font-weight: 800;
  text-align: center;
  line-height: 32rpx;
}
.msg-time {
  font-size: 18rpx;
  color: var(--ink-4);
  margin-top: 6rpx;
}
.empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 120rpx 0;
}
.empty-emoji {
  font-size: 64rpx;
}
.empty-text {
  font-size: 23rpx;
  color: var(--ink-4);
  margin-top: 16rpx;
}
.msgs-bottom {
  height: 20rpx;
}
.quick {
  display: flex;
  flex-direction: row;
  flex-wrap: wrap;
  padding: 0 28rpx 12rpx;
  flex-shrink: 0;
}
.quick-item {
  font-size: 20rpx;
  color: #4c6fff;
  background-color: var(--primary-soft);
  padding: 8rpx 16rpx;
  border-radius: 999rpx;
  margin-right: 10rpx;
  margin-bottom: 10rpx;
}
.quick-ai {
  font-weight: 700;
  background-color: #4c6fff;
  color: #fff;
}
/* 场景话术面板 */
.script-panel {
  background-color: var(--card);
  border-top: 2rpx solid var(--line);
  padding: 18rpx 24rpx 8rpx;
  flex-shrink: 0;
  max-height: 440rpx;
  overflow-y: auto;
}
.script-head {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 12rpx;
}
.script-badge {
  font-size: 21rpx;
  font-weight: 700;
  color: #fff;
  background-color: #4c6fff;
  border-radius: 8rpx;
  padding: 4rpx 12rpx;
  flex: none;
}
.script-hint {
  font-size: 21rpx;
  color: var(--ink-3);
  flex: 1;
}
.script-close {
  font-size: 21rpx;
  color: #4c6fff;
  flex: none;
}
.script-tabs {
  display: flex;
  flex-direction: row;
  gap: 12rpx;
  margin-top: 14rpx;
}
.script-tab {
  font-size: 22rpx;
  color: var(--ink-3);
  background-color: var(--bg);
  border-radius: 999rpx;
  padding: 8rpx 20rpx;
}
.script-tab-on {
  background-color: var(--primary-soft);
  color: #4c6fff;
  font-weight: 700;
}
.script-items {
  margin-top: 14rpx;
}
.script-item {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 12rpx;
  padding: 16rpx 18rpx;
  margin-bottom: 10rpx;
  border-radius: 14rpx;
  background-color: var(--bg);
  border: 2rpx solid var(--line);
}
.script-item:active {
  border-color: #93C5FD;
}
.script-item-text {
  flex: 1;
  font-size: 24rpx;
  color: var(--ink);
  line-height: 1.45;
}
.script-item-ico {
  font-size: 24rpx;
  color: #4c6fff;
  flex: none;
}
.inputbar {
  display: flex;
  flex-direction: row;
  align-items: center;
  background-color: var(--card);
  border-top: 2rpx solid var(--line);
  padding: 16rpx 24rpx;
  padding-bottom: calc(16rpx + env(safe-area-inset-bottom));
  flex-shrink: 0;
}
.input-img {
  font-size: 34rpx;
  margin-right: 14rpx;
}
.input {
  flex: 1;
  height: 76rpx;
  background-color: var(--bg);
  border-radius: 999rpx;
  padding: 0 24rpx;
  font-size: 26rpx;
  color: var(--ink);
  box-sizing: border-box;
}
.ph {
  color: var(--ink-4);
  font-size: 25rpx;
}
.send-btn {
  margin-left: 14rpx;
  height: 72rpx;
  padding: 0 28rpx;
  border-radius: 999rpx;
  background-color: #e9ebf2;
  display: flex;
  align-items: center;
  justify-content: center;
}
.send-btn-on {
  background-color: #4c6fff;
}
.send-text {
  font-size: 25rpx;
  font-weight: 700;
  color: var(--ink-4);
}
.send-btn-on .send-text {
  color: #ffffff;
}
.temp-bar {
  display: flex;
  flex-direction: row;
  align-items: center;
  background-color: var(--accent-soft);
  padding: 16rpx 24rpx;
  flex-shrink: 0;
}
.temp-bar-out {
  background-color: #fcebeb;
}
.temp-title {
  font-size: 23rpx;
  font-weight: 700;
  color: #a8621f;
}
.temp-bar-out .temp-title {
  color: #a32d2d;
}
.temp-sub {
  font-size: 19rpx;
  color: #c08a52;
  margin-top: 3rpx;
}
.temp-bar-out .temp-sub {
  color: #c06060;
}
.temp-btn {
  height: 56rpx;
  padding: 0 22rpx;
  border-radius: 999rpx;
  background-color: #ff8a3d;
  display: flex;
  align-items: center;
  margin-left: 16rpx;
  flex-shrink: 0;
}
.temp-bar-out .temp-btn {
  background-color: #f04a4a;
}
.temp-btn-text {
  font-size: 21rpx;
  font-weight: 700;
  color: #ffffff;
}
.friend-bar {
  background-color: var(--mint-soft);
  padding: 12rpx 24rpx;
  flex-shrink: 0;
}
.friend-bar-text {
  font-size: 19rpx;
  color: #17977f;
}
.locked {
  display: flex;
  flex-direction: column;
  align-items: center;
  background-color: var(--card);
  border-top: 2rpx solid var(--line);
  padding: 28rpx 32rpx;
  padding-bottom: calc(28rpx + env(safe-area-inset-bottom));
  flex-shrink: 0;
}
.locked-text {
  font-size: 22rpx;
  color: var(--ink-3);
}
.locked-btn {
  margin-top: 18rpx;
  height: 80rpx;
  padding: 0 60rpx;
  border-radius: 999rpx;
  background-color: #4c6fff;
  display: flex;
  align-items: center;
}
.locked-btn-text {
  font-size: 26rpx;
  font-weight: 700;
  color: #ffffff;
}
</style>
