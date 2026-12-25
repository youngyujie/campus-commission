<template>
  <view class="cc-page" :class="{ 'has-side': isDesktop }" @touchstart="onTouchStart" @touchmove="onTouchMove" @touchcancel="onTouchCancel">
    <!-- 下拉刷新完成提示 -->
    <view v-if="refreshTip" class="refresh-tip">
      <text class="refresh-tip-ico">✓</text>
      <text class="refresh-tip-text">{{ refreshTip }}</text>
    </view>

    <!-- 离线提示条：断网常驻浅黄，恢复后转绿 1.5s 再消失 -->
    <view v-if="offline || netRestored" class="net-bar" :class="offline ? 'net-off' : 'net-on'">
      <text class="net-dot"></text>
      <text class="net-text">{{ offline ? '当前离线，改动会在联网后自动同步' : '已恢复连接，数据已同步' }}</text>
    </view>

    <!-- 吸顶导航：滚动时 背景色 / 阴影 / 高度 平滑过渡（280ms ease-out） -->
    <view class="topbar" :class="{ 'topbar-scrolled': scrolled }">
      <text class="topbar-title">委托大厅</text>
      <view v-if="isDesktop" class="topbar-links" id="topbarLinks">
        <!-- 滑动指示条：跟随滚动/点击在标签间平移 -->
        <view class="topbar-ind" :style="indStyle"></view>
        <text
          v-for="c in categories"
          :key="c.key"
          class="topbar-link"
          :class="{ 'on': activeCat === c.key }"
          @tap="scrollToCat(c.key)"
        >{{ c.name }}</text>
      </view>
      <view class="topbar-right">
        <view v-if="isDesktop" class="credit-chip" @tap="goMine">
          <text class="credit-label">信誉</text>
          <text class="credit-num">{{ me ? me.credit : '--' }}</text>
        </view>
        <view class="topbar-avatar" @tap="goMine">
          <Avatar :value="me ? me.avatar : '🙂'" :size="56" bg="#eef1ff" />
        </view>
        <view v-if="isDesktop" class="topbar-publish" @tap="goPublish">
          <text class="topbar-publish-text">＋ 发布</text>
        </view>
      </view>
    </view>

    <!-- Hero：问候 + 标题 + 搜索 + 快捷意图 -->
    <view class="hero-wrap">
      <view :style="{ height: statusBarHeight + 'px' }"></view>
      <view class="hero">
        <text class="hero-kicker">{{ greeting }}，{{ me ? me.nickname || me.name : '同学' }}</text>
        <text class="hero-title">今天需要帮忙做点什么？</text>
        <view class="ai-search" @tap="goSearch">
          <text class="search-icon">🔍</text>
          <text class="ai-placeholder">搜索委托：标题、地点、要求…</text>
        </view>
      </view>
    </view>

    <!-- 我的数据：4 张统计卡 -->
    <view class="stats-wrap">
      <view class="stats-grid">
        <view class="stat-card">
          <text class="stat-num">{{ statAnim.published }}</text>
          <text class="stat-label">我发布的</text>
        </view>
        <view class="stat-card">
          <text class="stat-num">{{ statAnim.taken }}</text>
          <text class="stat-label">我接取的</text>
        </view>
        <view class="stat-card">
          <text class="stat-num">{{ statAnim.done }}</text>
          <text class="stat-label">我完成的</text>
        </view>
        <view class="stat-card">
          <text class="stat-num" :class="{ 'stat-num-dim': !my.avgStars }">{{ my.avgStars ? statAnim.avgStars : '暂无' }}</text>
          <text class="stat-label">我的评分</text>
        </view>
      </view>
    </view>

    <!-- 公告 -->
    <view v-if="announcement" class="notice" @tap="goRules">
      <text class="notice-tag">公告</text>
      <text class="notice-text ellipsis">{{ announcement.title }}</text>
      <text class="notice-arrow">›</text>
    </view>

    <!-- 分类分区：滚动时联动顶栏指示条 -->
    <view class="list">
      <view class="list-main">
        <!-- 骨架屏：首次进入且还没有数据时占位，避免白屏一闪 -->
        <view v-if="loading && !totalTasks" class="sk-list">
          <view v-for="n in 3" :key="'sk' + n" class="sk-card">
            <view class="sk-line sk-w55"></view>
            <view class="sk-line sk-w35"></view>
            <view class="sk-foot">
              <view class="sk-line sk-w20 sk-h36"></view>
              <view class="sk-pill"></view>
            </view>
          </view>
        </view>
      <view v-for="sec in sections" :key="sec.key" class="cat-section">
        <view class="section-head">
          <CatIcon class="sec-ico" :cat="sec.key" :size="34" />
          <text class="section-title">{{ sec.name }}</text>
          <text class="section-count">{{ sec.tasks.length }} 条</text>
        </view>

        <!-- 桌面端：扁平行（悬停上浮） -->
        <view v-if="isDesktop" class="rows">
          <view v-for="t in sec.tasks" :key="t.id" class="row" :class="{ 'just-pub': justPublished === t.id, 'row-fav': favOn[t.id] }" @tap="openTask(t)" @longpress="openSheet(t)">
            <view class="row-ico"><CatIcon :cat="t.cat.key" :size="34" /></view>
            <view class="row-main">
              <text class="row-title">{{ t.title }}</text>
              <view class="row-meta">
                <text class="row-status" :style="{ color: statusColor(t) }">{{ statusText(t) }}</text>
                <text class="row-sep">·</text>
                <text class="row-meta-text">{{ t.place }}</text>
                <text class="row-sep">·</text>
                <text class="row-meta-text">{{ t.deadlineLabel }}</text>
              </view>
            </view>
            <text class="row-price">{{ t.budgetLabel }}</text>
            <!-- 悬停快捷操作：渐进式呈现，平时隐藏不扰视线 -->
            <view class="row-quick" @tap.stop="">
              <text class="rq-btn" :class="{ 'rq-on': favOn[t.id] }" @tap.stop="toggleFav(t)">{{ favOn[t.id] ? '★' : '☆' }}</text>
              <text class="rq-btn" @tap.stop="copyTaskNo(t)">复制</text>
              <text class="rq-btn rq-more" @tap.stop="openSheet(t)">更多</text>
            </view>
          </view>
        </view>

        <!-- 手机端：卡片（点按上浮） -->
        <view v-else class="cards">
          <view v-for="t in sec.tasks" :key="t.id" class="mcard" :class="{ 'just-pub': justPublished === t.id, 'row-fav': favOn[t.id] }" @tap="openTask(t)" @longpress="openSheet(t)">
            <view class="mcard-head">
              <text class="mcard-title">{{ t.title }}</text>
              <text v-if="favOn[t.id]" class="mcard-fav">★</text>
              <text class="mcard-status" :style="{ color: statusColor(t) }">{{ statusText(t) }}</text>
            </view>
            <view class="mcard-meta">
              <text>{{ t.place }}</text>
              <text class="mcard-dot">·</text>
              <text>{{ t.deadlineLabel }}</text>
            </view>
            <view class="mcard-foot">
              <text class="mcard-price">{{ t.budgetLabel }}</text>
              <view class="mcard-cta"><text class="mcard-cta-text">查看</text></view>
            </view>
          </view>
        </view>

        <view v-if="!sec.tasks.length" class="section-empty">这个分类暂时没有委托</view>
      </view>

      <EmptyState
        v-if="!totalTasks"
        emoji="🔍"
        title="没有找到相关委托"
        desc="换个关键词试试，也可以自己发一条"
        action-text="去发布委托"
        @action="goPublish"
      />
      </view>

      <!-- 桌面端右侧信息栏：≥1280px 才出现，把右侧留白变成信息 -->
      <view v-if="isDesktop" class="list-aside">
        <view v-if="announcement" class="aside-card">
          <view class="aside-head">
            <text class="aside-title">平台公告</text>
            <text class="aside-more" @tap="goRules">全部 ›</text>
          </view>
          <text class="aside-ann-title">{{ announcement.title }}</text>
          <text class="aside-ann-body">{{ announcement.body }}</text>
        </view>

        <view class="aside-card">
          <view class="aside-head">
            <text class="aside-title">分类速览</text>
            <text class="aside-more">{{ totalTasks }} 条在挂</text>
          </view>
          <view v-for="sec in sections" :key="'a' + sec.key" class="aside-cat" @tap="scrollToCat(sec.key)">
            <CatIcon class="aside-cat-ico" :cat="sec.key" :size="28" />
            <text class="aside-cat-name">{{ sec.name }}</text>
            <text class="aside-cat-count">{{ sec.tasks.length }}</text>
          </view>
        </view>

        <view class="aside-card">
          <view class="aside-head">
            <text class="aside-title">快捷入口</text>
          </view>
          <view class="aside-link" @tap="goPublish">
            <text class="aside-link-text">发布委托</text>
            <text class="aside-link-arrow">›</text>
          </view>
          <view class="aside-link" @tap="goPage('/pages/orders/orders')">
            <text class="aside-link-text">我的订单</text>
            <text class="aside-link-arrow">›</text>
          </view>
          <view class="aside-link" @tap="goPage('/pages/wallet/wallet')">
            <text class="aside-link-text">我的钱包</text>
            <text class="aside-link-arrow">›</text>
          </view>
        </view>
      </view>
    </view>

    <!-- 长按快捷菜单：底部弹出，触摸遮罩或选项后收起 -->
    <view v-if="sheetTask" class="ms-mask" @tap="closeSheet">
      <view class="ms-sheet" @tap.stop="">
        <view class="ms-head">
          <text class="ms-title">{{ sheetTask.title }}</text>
          <text class="ms-sub">{{ sheetTask.budgetLabel }} · {{ sheetTask.place }}</text>
        </view>
        <view class="ms-item" @tap="sheetFav">
          <text class="ms-ico">{{ favOn[sheetTask.id] ? '★' : '☆' }}</text>
          <text class="ms-txt">{{ favOn[sheetTask.id] ? '取消收藏' : '收藏这条委托' }}</text>
        </view>
        <view class="ms-item" @tap="sheetCopy">
          <text class="ms-ico">⧉</text>
          <text class="ms-txt">复制委托编号</text>
        </view>
        <view class="ms-item" @tap="sheetOpen">
          <text class="ms-ico">›</text>
          <text class="ms-txt">查看详情</text>
        </view>
        <view class="ms-cancel" @tap="closeSheet">取消</view>
      </view>
    </view>

    <!-- 成功轻庆祝：乐观更新成功时的短暂勾号弹跳 -->
    <view v-if="celebrating" class="celebrate"><text class="celebrate-ico">✓</text></view>

    <SideNav v-if="isDesktop" active="hall" :unread="unread" />
    <TabBar v-else active="hall" :unread="unread" />
  </view>
</template>

<script>
import TabBar from '../../components/TabBar.vue'
import SideNav from '../../components/SideNav.vue'
import EmptyState from '../../components/EmptyState.vue'
import CatIcon from '../../components/CatIcon.vue'
import Avatar from '../../components/Avatar.vue'
import { isDesktopNow } from '../../utils/device.js'
import { pullState } from '../../utils/sync.js'
import {
  listTasks,
  listCategories,
  listAnnouncements,
  currentUser,
  guardLogin,
  myStats,
  unreadCount,
  dataTick,
  isFavoriteTask,
  toggleFavoriteTask
} from '../../utils/store.js'
import { toastSuccess, toastError, toastInfo, haptic, copyText } from '../../utils/feedback.js'

export default {
  components: { TabBar, SideNav, EmptyState, Avatar, CatIcon },
  data() {
    return {
      statusBarHeight: 0,
      loading: false,
      offline: false,
      netRestored: false,
      refreshedAt: 0,
      refreshTip: '',
      justPublished: '',
      isDesktop: false,
      scrolled: false,
      categories: [],
      keyword: '',
      building: 'all',
      sort: 'smart',
      unread: 0,
      // 滚动联动
      activeCat: '',
      indStyle: 'width:0;transform:translateX(0)',
      tabRects: [],
      sectionTops: [],
      topbarH: 56,
      scrollTop: 0,
      vh: 0,
      pageH: 0,
      intents: [
        '今晚 8 点前把奶茶送到 3 号楼',
        '帮我从东门取两个快递',
        '找人帮忙剪个 2 分钟短片'
      ],
      // 微交互：统计数字滚动 + 长按快捷菜单 + 乐观收藏
      statAnim: { published: 0, taken: 0, done: 0, avgStars: 0 },
      sheetTask: null,
      favOn: {},
      celebrating: false
    }
  },
  computed: {
    me() {
      dataTick.value
      const u = currentUser()
      return u ? { ...u } : null
    },
    avatarChar() {
      const m = this.me
      if (!m) return '我'
      const n = m.nickname || m.name || '我'
      return String(n).slice(0, 1)
    },
    greeting() {
      const h = new Date().getHours()
      if (h < 6) return '夜深了'
      if (h < 12) return '早上好'
      if (h < 14) return '中午好'
      if (h < 19) return '下午好'
      return '晚上好'
    },
    // 按分类分组：大厅只展示「待接单 + 未过期」的可接取订单
    sections() {
      dataTick.value
      const all = listTasks({
        building: this.building,
        keyword: this.keyword,
        sort: this.sort,
        status: 'pending'
      }).filter((t) => !t.expired)
      return this.categories.map((c) => {
        const tasks = all.filter((t) => t.category === c.key)
        return { key: c.key, name: c.name, emoji: c.emoji, tasks }
      })
    },
    totalTasks() {
      return this.sections.reduce((n, s) => n + s.tasks.length, 0)
    },
    my() {
      dataTick.value
      return myStats()
    },
    announcement() {
      dataTick.value
      const list = listAnnouncements()
      return list.length ? list[0] : null
    }
  },
  watch: {
    keyword() {
      this.$nextTick(() => setTimeout(() => this.measure(), 80))
    }
  },
  onLoad() {
    try {
      const info = uni.getSystemInfoSync()
      this.statusBarHeight = info.statusBarHeight || 0
    } catch (e) {
      this.statusBarHeight = 0
    }
    this.isDesktop = isDesktopNow()
    if (!guardLogin()) return
    this.categories = listCategories()
    this.refreshUnread()
  },
  onReady() {
    this.$nextTick(() => {
      this.measure()
      setTimeout(() => this.measure(), 160)
    })
    if (typeof window !== 'undefined') {
      this._onResize = () => this.measure()
      window.addEventListener('resize', this._onResize)
    }
  },
  onShow() {
    if (!guardLogin()) return
    this.categories = listCategories()
    this.refreshUnread()
    this.checkNetwork()
    try { this.refreshedAt = Number(uni.getStorageSync('cc_refreshed_at')) || 0 } catch (e) {}
    // 刚发布的单：高亮 1.8s 后淡出
    try {
      const jp = uni.getStorageSync('cc_just_published')
      if (jp) {
        this.justPublished = jp
        uni.removeStorageSync('cc_just_published')
        clearTimeout(this._pubTimer)
        this._pubTimer = setTimeout(() => { this.justPublished = '' }, 1800)
      }
    } catch (e) {}
    // 还没有任何数据时先给骨架屏，数据到位或超时后收起
    if (!this.totalTasks) {
      this.loading = true
      clearTimeout(this._skTimer)
      this._skTimer = setTimeout(() => {
        this.loading = false
      }, 600)
    }
    this.$nextTick(() => setTimeout(() => this.measure(), 120))
    this.syncFavState()
    this.rollStats()
  },
  // 下拉刷新：无论成功失败都要 stopPullDownRefresh，否则会一直转圈
  async onPullDownRefresh() {
    try {
      // 最多等 3 秒，防止后端卡住导致一直转圈
      await Promise.race([pullState(), new Promise((resolve) => setTimeout(resolve, 3000))])
    } catch (e) {
      // 后端不可用时忽略，仍用本地数据刷新
    }
    try {
      const before = this.totalTasks
      this.categories = listCategories()
      this.refreshUnread()
      this.$nextTick(() => setTimeout(() => this.measure(), 60))
      const now = Date.now()
      this.refreshedAt = now
      try { uni.setStorageSync('cc_refreshed_at', now) } catch (e) {}
      this.refreshTip = this.totalTasks === before ? '已是最新' : '已更新 · 刚刚'
      clearTimeout(this._refreshTipTimer)
      this._refreshTipTimer = setTimeout(() => { this.refreshTip = '' }, 1800)
    } finally {
      uni.stopPullDownRefresh()
    }
  },
  onUnload() {
    if (typeof window !== 'undefined') {
      if (this._onResize) window.removeEventListener('resize', this._onResize)
      if (this._netBind) {
        window.removeEventListener('online', this._netBind.on)
        window.removeEventListener('offline', this._netBind.off)
      }
    }
    clearTimeout(this._skTimer)
    clearTimeout(this._pubTimer)
    clearTimeout(this._netTimer)
    clearTimeout(this._refreshTipTimer)
  },
  onPageScroll(e) {
    this.scrolled = (e && e.scrollTop ? e.scrollTop : 0) > 8
    this.scrollTop = (e && e.scrollTop) || 0
    this.updateActiveByScroll()
  },
  methods: {
    refreshUnread() {
      this.unread = unreadCount()
    },
    // 滑动时手指移动超过阈值，就不把手抬起时的 click 当成点击，避免误打开页面
    onTouchStart(e) {
      const t = e.touches && e.touches[0]
      this._touchX = t ? t.clientX : 0
      this._touchY = t ? t.clientY : 0
      this._moved = false
    },
    onTouchMove(e) {
      const t = e.touches && e.touches[0]
      if (!t) return
      if (Math.abs(t.clientY - this._touchY) > 10 || Math.abs(t.clientX - this._touchX) > 10) {
        this._moved = true
      }
    },
    onTouchCancel() {
      // 手势被系统打断（来电、切换应用等），本次不算点击
      this._moved = true
    },
    /* 离线提示：同步状态 + 浏览器在线事件 */
    checkNetwork() {
      // #ifdef H5
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        this.offline = true
      }
      if (typeof window !== 'undefined' && !this._netBound) {
        this._netBind = {
          on: () => { this.setOnline(true) },
          off: () => { this.setOnline(false) }
        }
        window.addEventListener('online', this._netBind.on)
        window.addEventListener('offline', this._netBind.off)
        this._netBound = true
      }
      // #endif
    },
    setNetwork(off) {
      if (off) {
        clearTimeout(this._netTimer)
        this.netRestored = false
        this.offline = true
      } else if (this.offline) {
        this.offline = false
        this.netRestored = true
        clearTimeout(this._netTimer)
        this._netTimer = setTimeout(() => { this.netRestored = false }, 1500)
      }
    },
    setOnline(online) { this.setNetwork(!online) },
    isTap() {
      return !this._moved
    },
    /* ===== 微交互：统计数字滚动 ===== */
    rollStats() {
      const m = this.my
      const target = {
        published: m.publishedCount || 0,
        taken: m.takenCount || 0,
        done: m.doneCount || 0,
        avgStars: m.avgStars || 0
      }
      const from = { published: 0, taken: 0, done: 0, avgStars: 0 }
      const dur = 620
      const t0 = Date.now()
      clearInterval(this._rollTimer)
      this._rollTimer = setInterval(() => {
        const p = Math.min(1, (Date.now() - t0) / dur)
        const ease = 1 - Math.pow(1 - p, 3)
        const cur = {}
        Object.keys(target).forEach((k) => {
          cur[k] = k === 'avgStars'
            ? Math.round(target[k] * ease * 10) / 10
            : Math.round(target[k] * ease)
        })
        this.statAnim = cur
        if (p >= 1) clearInterval(this._rollTimer)
      }, 32)
    },
    /* ===== 微交互：收藏态同步 + 乐观更新 ===== */
    syncFavState() {
      const map = {}
      this.sections.forEach((s) => s.tasks.forEach((t) => {
        map[t.id] = isFavoriteTask(t.id)
      }))
      this.favOn = map
    },
    toggleFav(t) {
      if (!this.isTap()) return
      const before = !!this.favOn[t.id]
      // 乐观更新：先改 UI，再落库，失败回滚
      this.$set(this.favOn, t.id, !before)
      let res
      try {
        res = toggleFavoriteTask(t.id)
      } catch (e) {
        res = { ok: false }
      }
      if (!res || !res.ok) {
        this.$set(this.favOn, t.id, before)
        toastError('收藏失败，请重试')
        return
      }
      haptic(res.on ? 'success' : 'light')
      toastSuccess(res.on ? '已收藏这条委托' : '已取消收藏')
      this.celebrate()
    },
    copyTaskNo(t) {
      if (!this.isTap()) return
      haptic('light')
      copyText(t.id, '委托编号')
    },
    celebrate() {
      this.celebrating = true
      clearTimeout(this._celTimer)
      this._celTimer = setTimeout(() => { this.celebrating = false }, 700)
    },
    /* ===== 微交互：长按快捷菜单 ===== */
    openSheet(t) {
      this.sheetTask = t
      haptic('medium')
    },
    closeSheet() {
      this.sheetTask = null
    },
    sheetFav() {
      if (!this.sheetTask) return
      const t = this.sheetTask
      this.toggleFav(t)
      this.closeSheet()
    },
    sheetCopy() {
      if (!this.sheetTask) return
      const t = this.sheetTask
      this.copyTaskNo(t)
      this.closeSheet()
    },
    sheetOpen() {
      if (!this.sheetTask) return
      const t = this.sheetTask
      this.closeSheet()
      this.openTask(t)
    },
    goSearch() {
      if (!this.isTap()) return
      uni.navigateTo({ url: '/pages/search/search' })
    },
    /* 测量标签与分区位置（H5） */
    measure() {
      if (typeof document === 'undefined') return
      const linksEl = document.getElementById('topbarLinks')
      if (!linksEl) return
      const tabEls = linksEl.querySelectorAll('.topbar-link')
      if (!tabEls.length) return
      const linksRect = linksEl.getBoundingClientRect()
      const rects = []
      for (let i = 0; i < tabEls.length; i++) {
        const r = tabEls[i].getBoundingClientRect()
        rects.push({ left: r.left - linksRect.left, width: r.width })
      }
      this.tabRects = rects
      const topbarEl = document.querySelector('.topbar')
      if (topbarEl) this.topbarH = topbarEl.getBoundingClientRect().height
      const secEls = document.querySelectorAll('.cat-section')
      const sy = this.scrollTop || (typeof window !== 'undefined' ? window.scrollY : 0) || 0
      const tops = []
      for (let i = 0; i < secEls.length; i++) {
        tops.push(secEls[i].getBoundingClientRect().top + sy)
      }
      this.sectionTops = tops
      if (typeof window !== 'undefined') {
        this.vh = window.innerHeight || 0
        this.pageH = document.documentElement ? document.documentElement.scrollHeight : 0
      }
      if (!this.activeCat && this.categories.length) this.activeCat = this.categories[0].key
      this.updateIndicator()
      this.updateActiveByScroll()
    },
    /* 指示条平移到当前标签 */
    updateIndicator() {
      const i = this.categories.findIndex((c) => c.key === this.activeCat)
      const r = this.tabRects[i]
      if (!r) return
      this.indStyle = 'width:' + r.width + 'px;transform:translateX(' + r.left + 'px);'
    },
    /* 滚动到哪个分区，激活对应标签 */
    updateActiveByScroll() {
      if (!this.sectionTops.length || !this.categories.length) return
      const last = this.categories.length - 1
      let idx = 0
      // 已经滚到底部：直接选中最后一个分类（短页面也能高亮最后一项）
      if (this.vh && this.pageH && this.scrollTop + this.vh >= this.pageH - 8) {
        idx = last
      } else {
        const line = this.scrollTop + this.topbarH + 24
        for (let i = 0; i < this.sectionTops.length; i++) {
          if (this.sectionTops[i] <= line) idx = i
        }
      }
      const key = this.categories[idx] && this.categories[idx].key
      if (key && key !== this.activeCat) {
        this.activeCat = key
        this.updateIndicator()
      }
    },
    /* 点击标签：平滑滚动到对应分区 */
    scrollToCat(key) {
      if (!this.isTap()) return
      this.activeCat = key
      this.updateIndicator()
      const i = this.categories.findIndex((c) => c.key === key)
      const top = this.sectionTops[i]
      if (top != null) {
        uni.pageScrollTo({ scrollTop: Math.max(0, top - this.topbarH - 8), duration: 280 })
      }
    },
    goPublish() {
      if (!this.isTap()) return
      uni.navigateTo({ url: '/pages/publish/publish' })
    },
    goPublishWith(text) {
      if (!this.isTap()) return
      const t = String(text || '').trim()
      if (!t) {
        uni.showToast({ title: '先说一句你想让人帮什么', icon: 'none' })
        return
      }
      uni.navigateTo({ url: '/pages/publish/publish?text=' + encodeURIComponent(t) })
    },
    useIntent(t) {
      this.goPublishWith(t)
    },
    goMine() {
      if (!this.isTap()) return
      uni.reLaunch({ url: '/pages/mine/mine' })
    },
    goPage(url) {
      if (!this.isTap()) return
      uni.navigateTo({ url })
    },
    goRules() {
      if (!this.isTap()) return
      uni.navigateTo({ url: '/pages/rules/rules' })
    },
    openTask(t) {
      if (!this.isTap()) return
      uni.navigateTo({ url: '/pages/detail/detail?id=' + t.id })
    },
    statusText(t) {
      if (t.expired) return '已流单'
      const map = {
        pending: '待接单',
        assigned: '已接单',
        working: '进行中',
        submitted: '待验收',
        done: '已完成',
        cancelled: '已取消'
      }
      return map[t.status] || '待接单'
    },
    statusColor(t) {
      if (t.expired) return '#DC2626'
      const map = {
        pending: '#2563EB',
        assigned: '#D97706',
        working: '#D97706',
        submitted: '#7C3AED',
        done: '#059669',
        cancelled: '#94A3B8'
      }
      return map[t.status] || '#64748B'
    }
  }
}
</script>

<style scoped>
/* 下拉刷新完成提示 */
.refresh-tip {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: center;
  height: 52rpx;
  background-color: var(--primary-soft);
  border-bottom: 2rpx solid #dde4ff;
  font-size: 22rpx;
  color: #4c6fff;
  font-weight: 600;
}
.refresh-tip-ico {
  width: 26rpx;
  height: 26rpx;
  border-radius: 999rpx;
  background-color: #4c6fff;
  color: #fff;
  font-size: 18rpx;
  text-align: center;
  line-height: 26rpx;
  margin-right: 10rpx;
}

/* ============ 离线提示条 / 网络恢复 ============ */
.net-bar {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: center;
  height: 56rpx;
  font-size: 23rpx;
  font-weight: 600;
  letter-spacing: 0.2rpx;
  transition: background-color 300ms ease, color 300ms ease;
}
.net-off {
  background-color: #fff5db;
  color: #946200;
  border-bottom: 2rpx solid #ffe4a3;
}
.net-on {
  background-color: #e6faf2;
  color: #12845f;
  border-bottom: 2rpx solid #b9ecd8;
}
.net-dot {
  width: 14rpx;
  height: 14rpx;
  border-radius: 999rpx;
  margin-right: 12rpx;
  background-color: currentColor;
  opacity: 0.75;
}
.net-on .net-dot {
  animation: net-pulse 900ms ease 2;
}
@keyframes net-pulse {
  0%, 100% { transform: scale(1); opacity: 0.75; }
  50% { transform: scale(1.5); opacity: 0.35; }
}
/* 刚发布的单：主色描边淡出 */
.just-pub {
  border-color: #4c6fff !important;
  box-shadow: 0 0 0 4rpx rgba(76, 111, 255, 0.16), 0 8rpx 24rpx rgba(76, 111, 255, 0.14) !important;
  animation: just-pub-fade 1800ms ease forwards;
}
@keyframes just-pub-fade {
  0%, 55% { border-color: #4c6fff; box-shadow: 0 0 0 4rpx rgba(76, 111, 255, 0.16), 0 8rpx 24rpx rgba(76, 111, 255, 0.14); }
  100% { border-color: rgba(76, 111, 255, 0); box-shadow: 0 0 0 4rpx rgba(76, 111, 255, 0), 0 8rpx 24rpx rgba(76, 111, 255, 0); }
}

/* ============ 吸顶导航（滚动过渡 280ms ease-out） ============ */
.topbar {
  position: sticky;
  top: 0;
  z-index: 80;
  display: flex;
  flex-direction: row;
  align-items: center;
  height: 112rpx;
  padding: 0 32rpx;
  box-sizing: border-box;
  background-color: rgba(245, 247, 251, 0);
  border-bottom: 2rpx solid transparent;
  transition: height 280ms cubic-bezier(0, 0, 0.58, 1),
    background-color 280ms cubic-bezier(0, 0, 0.58, 1),
    box-shadow 280ms cubic-bezier(0, 0, 0.58, 1),
    border-color 280ms cubic-bezier(0, 0, 0.58, 1);
}
.topbar-scrolled {
  height: 96rpx;
  background-color: rgba(255, 255, 255, 0.94);
  box-shadow: 0 8rpx 24rpx rgba(20, 22, 31, 0.06);
  border-bottom-color: var(--line);
}
.topbar-title {
  font-size: 34rpx;
  font-weight: 800;
  color: var(--ink);
  letter-spacing: -0.3rpx;
  white-space: nowrap;
}
.topbar-links {
  position: relative;
  display: flex;
  flex-direction: row;
  align-items: center;
  margin-left: 40rpx;
}
/* 滑动指示条 */
.topbar-ind {
  position: absolute;
  left: 0;
  bottom: 2rpx;
  height: 6rpx;
  border-radius: 3rpx;
  background-color: #4c6fff;
  box-shadow: 0 2rpx 6rpx rgba(76, 111, 255, 0.4);
  transition: transform 280ms cubic-bezier(0, 0, 0.58, 1),
    width 280ms cubic-bezier(0, 0, 0.58, 1);
  pointer-events: none;
}
.topbar-link {
  position: relative;
  font-size: 26rpx;
  color: var(--ink-3);
  margin-right: 40rpx;
  padding: 8rpx 0;
  transition: color 280ms cubic-bezier(0, 0, 0.58, 1);
}
.topbar-link.on {
  color: var(--ink);
  font-weight: 700;
}
.topbar-right {
  margin-left: auto;
  display: flex;
  flex-direction: row;
  align-items: center;
}
.credit-chip {
  display: flex;
  flex-direction: row;
  align-items: center;
  height: 48rpx;
  padding: 0 16rpx;
  border-radius: 12rpx;
  background-color: var(--card);
  border: 2rpx solid var(--line);
  margin-right: 16rpx;
}
.credit-label {
  font-size: 22rpx;
  color: var(--ink-3);
  margin-right: 6rpx;
}
.credit-num {
  font-size: 26rpx;
  font-weight: 700;
  color: #2563eb;
}
.topbar-avatar {
  width: 56rpx;
  height: 56rpx;
  border-radius: 50%;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-right: 16rpx;
  box-shadow: 0 4rpx 10rpx rgba(15, 23, 42, 0.12);
}
.topbar-avatar-text {
  font-size: 24rpx;
  font-weight: 700;
  color: #4c6fff;
}
.ai-placeholder {
  flex: 1;
  font-size: 26rpx;
  color: var(--ink-4);
}
.topbar-publish {
  height: 60rpx;
  padding: 0 24rpx;
  border-radius: 999rpx;
  background-image: linear-gradient(135deg, #5b7cff, #3355e8);
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 6rpx 16rpx rgba(76, 111, 255, 0.3);
}
.topbar-publish:active {
  transform: scale(0.96);
}
.topbar-publish-text {
  font-size: 24rpx;
  font-weight: 700;
  color: #ffffff;
}

/* ============ Hero ============ */
.hero-wrap {
  padding: 0 32rpx;
}
.hero {
  padding: 22rpx 8rpx 8rpx;
  box-sizing: border-box;
}
.hero-kicker {
  display: block;
  font-size: 26rpx;
  color: var(--ink-3);
}
.hero-title {
  display: block;
  font-size: 44rpx;
  font-weight: 800;
  color: var(--ink);
  margin-top: 8rpx;
  letter-spacing: -0.5rpx;
}
.ai-search {
  display: flex;
  flex-direction: row;
  align-items: center;
  height: 88rpx;
  margin-top: 22rpx;
  padding: 0 12rpx 0 18rpx;
  background-color: var(--card);
  border: 2rpx solid var(--line);
  border-radius: 20rpx;
  box-sizing: border-box;
}
.search-icon {
  font-size: 15px;
  margin-right: 8px;
}
.ai-input {
  flex: 1;
  font-size: 28rpx;
  color: var(--ink);
}
.ai-ph {
  color: var(--ink-4);
  font-size: 26rpx;
}
.ai-clear {
  font-size: 24rpx;
  color: var(--ink-4);
  padding: 0 10rpx;
}
.intent-row {
  display: flex;
  flex-direction: row;
  flex-wrap: wrap;
  margin-top: 14rpx;
}
.intent {
  height: 52rpx;
  line-height: 52rpx;
  padding: 0 18rpx;
  margin-right: 12rpx;
  margin-bottom: 10rpx;
  border-radius: 16rpx;
  background-color: var(--card);
  border: 2rpx solid var(--line);
  font-size: 24rpx;
  color: var(--ink-3);
}

/* ============ 统计卡 ============ */
.stats-wrap {
  padding: 0 32rpx;
  margin-top: 20rpx;
}
.stats-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 16rpx;
}
.stat-card {
  background-color: var(--card);
  border: 2rpx solid var(--line);
  border-radius: 20rpx;
  padding: 22rpx 20rpx;
  box-sizing: border-box;
  box-shadow: 0 8rpx 22rpx rgba(15, 23, 42, 0.05);
}
.stat-num {
  display: block;
  font-size: 40rpx;
  font-weight: 800;
  color: var(--ink);
  line-height: 1.1;
}
.stat-num-dim {
  font-size: 28rpx;
  color: var(--ink-4);
}
.stat-label {
  display: block;
  font-size: 22rpx;
  color: var(--ink-3);
  margin-top: 6rpx;
}

/* ============ 公告 ============ */
.notice {
  display: flex;
  flex-direction: row;
  align-items: center;
  margin: 20rpx 32rpx 0;
  padding: 18rpx 22rpx;
  background-color: var(--accent-soft);
  border-radius: 18rpx;
}
.notice-tag {
  font-size: 19rpx;
  color: #ffffff;
  background-color: #ff8a3d;
  padding: 4rpx 12rpx;
  border-radius: 999rpx;
  margin-right: 14rpx;
  flex-shrink: 0;
}
.notice-text {
  flex: 1;
  font-size: 23rpx;
  color: #a8621f;
}
.notice-arrow {
  font-size: 28rpx;
  color: #d9a06a;
  margin-left: 8rpx;
}

/* ============ 分类分区 ============ */
.list {
  padding: 0 32rpx 220rpx;
}
.cat-section {
  margin-top: 26rpx;
}
.section-head {
  display: flex;
  flex-direction: row;
  align-items: center;
  margin-bottom: 10rpx;
}
.sec-ico {
  color: #4c6fff;
  margin-right: 10rpx;
}
.section-title {
  font-size: 30rpx;
  font-weight: 800;
  color: var(--ink);
}
.section-count {
  margin-left: auto;
  font-size: 22rpx;
  color: var(--ink-4);
}
.section-empty {
  font-size: 23rpx;
  color: var(--ink-4);
  padding: 16rpx 8rpx;
}

/* 桌面端委托卡：每行两个 */
.rows {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  column-gap: 24rpx;
  row-gap: 24rpx;
}
.row {
  position: relative;
  display: flex;
  flex-direction: row;
  align-items: center;
  background-color: var(--card);
  border: 2rpx solid rgba(226, 232, 240, 0.9);
  border-radius: 20rpx;
  padding: 22rpx 24rpx;
  box-sizing: border-box;
  cursor: pointer;
  box-shadow: 0 8rpx 22rpx rgba(15, 23, 42, 0.05);
  transition: transform 280ms cubic-bezier(0, 0, 0.58, 1),
    box-shadow 280ms cubic-bezier(0, 0, 0.58, 1),
    border-color 220ms ease;
}
@media (hover: hover) {
  .row:hover {
    transform: translateY(-4rpx) scale(1.008);
    border-color: #93C5FD;
    box-shadow: 0 16rpx 34rpx rgba(37, 99, 235, 0.15);
  }
  .row:hover .row-quick {
    opacity: 1;
    transform: translateX(0);
    pointer-events: auto;
  }
  .row:hover .row-price {
    opacity: 0;
  }
}
.row-price {
  transition: opacity 180ms ease;
}
/* 桌面端点击也走按下反馈；触屏设备按下同样生效 */
.row:active {
  transform: translateY(2rpx) scale(0.988);
  background-color: #f7f9fc;
  box-shadow: 0 2rpx 8rpx rgba(15, 23, 42, 0.05);
}
.row-fav {
  border-color: #FBBF24;
}
/* 悬停渐进式浮现的快捷操作 */
.row-quick {
  position: absolute;
  right: 20rpx;
  top: 50%;
  transform: translate(8rpx, -50%);
  opacity: 0;
  pointer-events: none;
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 8rpx;
  padding: 6rpx 8rpx 6rpx 20rpx;
  border-radius: 999rpx;
  background-color: var(--card);
  box-shadow: -16rpx 0 20rpx 8rpx var(--card);
  transition: opacity 220ms ease, transform 220ms ease;
}
.rq-btn {
  height: 44rpx;
  line-height: 44rpx;
  padding: 0 16rpx;
  border-radius: 999rpx;
  background-color: var(--bg);
  border: 2rpx solid var(--line);
  font-size: 22rpx;
  color: var(--ink-3);
  white-space: nowrap;
}
.rq-btn:hover {
  background-color: var(--primary-soft);
  border-color: #93C5FD;
  color: #2563EB;
}
.rq-btn.rq-on {
  color: #F59E0B;
  border-color: #FDE68A;
  background-color: #FFFBEB;
}
.rq-more {
  background-color: #4C6FFF;
  border-color: #4C6FFF;
  color: #fff;
}
.rq-more:hover {
  background-color: #3B5BEF;
  color: #fff;
}
.row-ico {
  width: 64rpx;
  height: 64rpx;
  border-radius: 18rpx;
  background-color: var(--primary-soft);
  color: #4c6fff;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 30rpx;
  margin-right: 18rpx;
  flex: none;
}
.row-main {
  flex: 1;
  min-width: 0;
}
.row-title {
  display: block;
  font-size: 28rpx;
  font-weight: 600;
  color: var(--ink);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.row-meta {
  display: flex;
  flex-direction: row;
  align-items: center;
  margin-top: 6rpx;
}
.row-status {
  font-size: 22rpx;
  font-weight: 700;
}
.row-sep {
  font-size: 22rpx;
  color: #cbd5e1;
  margin: 0 10rpx;
}
.row-meta-text {
  font-size: 22rpx;
  color: var(--ink-3);
}
.row-price {
  margin-left: 16rpx;
  font-size: 34rpx;
  font-weight: 800;
  color: var(--ink);
  letter-spacing: -0.5rpx;
  font-variant-numeric: tabular-nums;
  flex: none;
}

/* 手机端卡片（点按上浮 + 边缘立体化） */
.cards {
  display: flex;
  flex-direction: column;
}
.mcard {
  background-color: var(--card);
  border: 2rpx solid rgba(226, 232, 240, 0.9);
  border-radius: 24rpx;
  padding: 24rpx 26rpx;
  margin-bottom: 24rpx;
  box-sizing: border-box;
  cursor: pointer;
  box-shadow: 0 10rpx 26rpx rgba(15, 23, 42, 0.055);
  transition: transform 220ms cubic-bezier(0, 0, 0.58, 1),
    box-shadow 220ms cubic-bezier(0, 0, 0.58, 1);
}
/* 手机端按下：轻微下压（模拟实体按键） */
.mcard:active {
  transform: translateY(4rpx) scale(0.976);
  box-shadow: 0 2rpx 8rpx rgba(15, 23, 42, 0.06);
}
.mcard-fav {
  font-size: 26rpx;
  color: #F59E0B;
  margin-right: 10rpx;
  flex: none;
}
.mcard-head {
  display: flex;
  flex-direction: row;
  align-items: center;
}
.mcard-title {
  flex: 1;
  min-width: 0;
  font-size: 30rpx;
  font-weight: 650;
  color: var(--ink);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.mcard-status {
  font-size: 22rpx;
  font-weight: 700;
  margin-left: 12rpx;
  flex: none;
}
.mcard-meta {
  display: flex;
  flex-direction: row;
  align-items: center;
  margin-top: 12rpx;
  font-size: 23rpx;
  color: var(--ink-3);
}
.mcard-dot {
  margin: 0 10rpx;
  color: #cbd5e1;
}
.mcard-foot {
  display: flex;
  flex-direction: row;
  align-items: center;
  margin-top: 18rpx;
  padding-top: 16rpx;
  border-top: 2rpx solid var(--bg);
}
.mcard-price {
  font-size: 38rpx;
  font-weight: 800;
  color: var(--ink);
  letter-spacing: -0.5rpx;
  font-variant-numeric: tabular-nums;
}
.mcard-cta {
  margin-left: auto;
  height: 56rpx;
  padding: 0 26rpx;
  border-radius: 999rpx;
  background-color: var(--primary-soft);
  display: flex;
  align-items: center;
  justify-content: center;
}
.mcard-cta-text {
  font-size: 24rpx;
  font-weight: 700;
  color: #4c6fff;
}

/* ============ 骨架屏 ============ */
.sk-card {
  background-color: var(--card);
  border: 2rpx solid rgba(226, 232, 240, 0.9);
  border-radius: 24rpx;
  padding: 24rpx 26rpx;
  margin-bottom: 24rpx;
}
.sk-line,
.sk-pill {
  background: linear-gradient(90deg, #eef1f6 25%, #f7f9fd 37%, #eef1f6 63%);
  background-size: 400% 100%;
  animation: sk-shimmer 1.3s ease infinite;
}
.sk-line {
  height: 26rpx;
  border-radius: 8rpx;
  margin-bottom: 14rpx;
}
.sk-w55 { width: 55%; }
.sk-w35 { width: 35%; }
.sk-w20 { width: 20%; }
.sk-h36 { height: 36rpx; margin-bottom: 0; }
.sk-foot {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  margin-top: 18rpx;
  padding-top: 16rpx;
  border-top: 2rpx solid var(--bg);
}
.sk-pill {
  width: 104rpx;
  height: 56rpx;
  border-radius: 999rpx;
}
@keyframes sk-shimmer {
  0% { background-position: 100% 50%; }
  100% { background-position: 0 50%; }
}

/* ============ 桌面端右侧信息栏 ============ */
.list-main {
  min-width: 0;
}
.list-aside {
  display: none;
}
.aside-card {
  background-color: var(--card);
  border: 2rpx solid #e6ebf5;
  border-radius: 20rpx;
  padding: 22rpx 24rpx;
  margin-bottom: 20rpx;
}
.aside-head {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 14rpx;
}
.aside-title {
  font-size: 26rpx;
  font-weight: 700;
  color: var(--ink);
}
.aside-more {
  font-size: 22rpx;
  color: #4c6fff;
}
.aside-ann-title {
  display: block;
  font-size: 24rpx;
  font-weight: 600;
  color: #1f2937;
  line-height: 1.55;
}
.aside-ann-body {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  overflow: hidden;
  font-size: 22rpx;
  color: var(--ink-3);
  line-height: 1.65;
  margin-top: 8rpx;
}
.aside-cat,
.aside-link {
  display: flex;
  flex-direction: row;
  align-items: center;
  padding: 14rpx 4rpx;
  border-radius: 12rpx;
}
.aside-cat:active,
.aside-link:active {
  background-color: #f5f7fc;
}
.aside-cat + .aside-cat,
.aside-link + .aside-link {
  border-top: 2rpx solid var(--bg);
}
.aside-cat-ico {
  color: #4c6fff;
  margin-right: 12rpx;
}
.aside-cat-name {
  font-size: 24rpx;
  color: var(--ink-2);
}
.aside-cat-count {
  margin-left: auto;
  font-size: 22rpx;
  color: var(--ink-3);
  background-color: var(--bg);
  border-radius: 999rpx;
  padding: 2rpx 14rpx;
}
.aside-link-text {
  font-size: 24rpx;
  color: var(--ink-2);
}
.aside-link-arrow {
  margin-left: auto;
  font-size: 26rpx;
  color: var(--ink-4);
}
@media screen and (min-width: 1280px) {
  .list {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 280px;
    column-gap: 24px;
    align-items: start;
  }
  .list-aside {
    display: block;
    position: sticky;
    top: 88px;
  }
}

/* 窄屏：统计卡两列 */
@media screen and (max-width: 899px) {
  /* 统计卡压成单行数据条：首屏省出约 110px，任务列表能直接露出两张卡 */
  .stats-wrap {
    margin-top: 16rpx;
  }
  .stats-grid {
    grid-template-columns: repeat(4, 1fr);
    gap: 0;
    padding: 14rpx 0;
    background-color: var(--card);
    border: 2rpx solid var(--line);
    border-radius: 20rpx;
    box-shadow: 0 8rpx 22rpx rgba(15, 23, 42, 0.05);
  }
  .stat-card {
    padding: 0 6rpx;
    border: none;
    border-radius: 0;
    background-color: transparent;
    box-shadow: none;
    text-align: center;
  }
  .stat-card + .stat-card {
    border-left: 2rpx solid #eef2f7;
  }
  .stat-num {
    font-size: 30rpx;
    font-weight: 700;
    line-height: 1.2;
  }
  .stat-num-dim {
    font-size: 22rpx;
  }
  .stat-label {
    margin-top: 2rpx;
    font-size: 19rpx;
    color: var(--ink-3);
  }
  .hero-title {
    font-size: 38rpx;
  }
}

/* ============ 长按快捷菜单 ============ */
.ms-mask {
  position: fixed;
  left: 0;
  top: 0;
  right: 0;
  bottom: 0;
  z-index: 900;
  background-color: rgba(15, 23, 42, 0.45);
  display: flex;
  align-items: flex-end;
  justify-content: center;
}
.ms-sheet {
  width: 100%;
  max-width: 720rpx;
  background-color: var(--card);
  border-radius: 32rpx 32rpx 0 0;
  padding: 28rpx 28rpx 40rpx;
  box-sizing: border-box;
  animation: msUp 240ms cubic-bezier(0.22, 1, 0.36, 1);
}
@keyframes msUp {
  from { transform: translateY(100%); }
  to { transform: translateY(0); }
}
.ms-head {
  padding: 8rpx 12rpx 24rpx;
  border-bottom: 2rpx solid var(--line);
  margin-bottom: 12rpx;
}
.ms-title {
  display: block;
  font-size: 30rpx;
  font-weight: 700;
  color: var(--ink);
}
.ms-sub {
  display: block;
  font-size: 22rpx;
  color: var(--ink-3);
  margin-top: 8rpx;
}
.ms-item {
  display: flex;
  flex-direction: row;
  align-items: center;
  height: 96rpx;
  padding: 0 12rpx;
  border-radius: 16rpx;
}
.ms-item:active {
  background-color: var(--bg);
}
.ms-ico {
  width: 56rpx;
  font-size: 32rpx;
  color: var(--ink-3);
  text-align: center;
}
.ms-txt {
  font-size: 28rpx;
  color: var(--ink);
}
.ms-cancel {
  margin-top: 16rpx;
  height: 88rpx;
  line-height: 88rpx;
  text-align: center;
  border-radius: 18rpx;
  background-color: var(--bg);
  font-size: 28rpx;
  color: var(--ink-3);
}

/* ============ 成功轻庆祝 ============ */
.celebrate {
  position: fixed;
  left: 50%;
  top: 50%;
  z-index: 950;
  width: 128rpx;
  height: 128rpx;
  margin-left: -64rpx;
  margin-top: -64rpx;
  border-radius: 50%;
  background-color: rgba(16, 185, 129, 0.94);
  display: flex;
  align-items: center;
  justify-content: center;
  animation: celPop 700ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
  pointer-events: none;
}
.celebrate-ico {
  font-size: 64rpx;
  color: #fff;
  font-weight: 800;
}
@keyframes celPop {
  0% { transform: scale(0.4); opacity: 0; }
  35% { transform: scale(1.12); opacity: 1; }
  70% { transform: scale(1); opacity: 1; }
  100% { transform: scale(1.2); opacity: 0; }
}
</style>
