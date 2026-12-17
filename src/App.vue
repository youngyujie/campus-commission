<script>
import { init } from './utils/store.js'
import { bootstrapOnce } from './utils/sync.js'
import { initTheme } from './utils/theme.js'

export default {
  onLaunch() {
    // 首次启动写入演示数据（本地缓存，保证首屏立刻有内容）
    init()
    // 恢复用户的主题偏好（深色 / 浅色）
    initTheme()
    // 再尝试连后端：连上就切到共享模式，连不上就纯本地
    bootstrapOnce()
  },
  onShow() {},
  onHide() {}
}
</script>

<style>
html,
body,
page,
#app {
  color-scheme: light;
  background-color: var(--bg);
}

/* ============================================================
   校园委托 · 设计令牌（校园活力）
   ============================================================ */
page,
.cc-page {
  --primary: #4c6fff;
  --primary-deep: #3355e8;
  --primary-soft: #eef1ff;
  --accent: #ff8a3d;
  --accent-soft: #fff2e8;
  --mint: #21c7a8;
  --mint-soft: #e6faf6;
  --purple: #7c5cff;
  --purple-soft: #f2eeff;
  --pink: #ff6b9a;
  --pink-soft: #ffedf3;

  --bg: #f5f7fb;
  --card: #ffffff;
  --ink: #14161f;
  --ink-2: #4a4f63;
  --ink-3: #6b7280;
  --ink-4: #b6bac9;
  --line: #edeff6;

  --r-sm: 12rpx;
  --r-md: 20rpx;
  --r-lg: 28rpx;
  --r-xl: 36rpx;
  --r-pill: 999rpx;

  --sh-card: 0 8rpx 28rpx rgba(76, 111, 255, 0.07);
  --sh-float: 0 12rpx 32rpx rgba(76, 111, 255, 0.3);
  --sh-press: 0 4rpx 14rpx rgba(76, 111, 255, 0.18);

  /* 间距：8rpx 一档（= 4px），页面里不再写 13rpx / 18rpx 这种随手值 */
  --sp-1: 8rpx;
  --sp-2: 16rpx;
  --sp-3: 24rpx;
  --sp-4: 32rpx;
  --sp-5: 40rpx;
  --sp-6: 48rpx;
  --sp-8: 64rpx;

  /* 字阶：6 档封顶，标题/正文/辅助/微小各归其位 */
  --fs-xs: 22rpx;
  --fs-sm: 24rpx;
  --fs-base: 28rpx;
  --fs-md: 30rpx;
  --fs-lg: 36rpx;
  --fs-xl: 44rpx;

  /* 动效：时长三档 + 两条标准缓动 */
  --dur-fast: 100ms;
  --dur-base: 180ms;
  --dur-slow: 280ms;
  --ease-out: cubic-bezier(0, 0, 0.58, 1);
  --ease-emph: cubic-bezier(0.22, 1, 0.36, 1);

  /* 按压反馈：全站统一用这四个值 */
  --press-scale: 0.98;
  --press-dim: 0.96;
  --hover-lift: -4rpx;
  --disabled-op: 0.45;

  /* 中性阴影三级：替代带主色的投影，避免卡片发蓝光 */
  --sh-1: 0 2rpx 4rpx rgba(15, 23, 42, 0.05);
  --sh-2: 0 16rpx 48rpx -24rpx rgba(15, 23, 42, 0.16);
  --sh-3: 0 32rpx 72rpx -24rpx rgba(15, 23, 42, 0.2);
}

page {
  background-color: var(--bg);
  font-family: -apple-system, BlinkMacSystemFont, 'Helvetica Neue', 'PingFang SC',
    'Microsoft YaHei', sans-serif;
  color: var(--ink);
  font-size: var(--fs-base, 28rpx);
  line-height: 1.5;
  -webkit-font-smoothing: antialiased;
  /* 移动端点击不再闪一层系统蓝 */
  -webkit-tap-highlight-color: transparent;
}

.cc-page {
  min-height: 100vh;
  box-sizing: border-box;
  background-color: var(--bg);
  color: var(--ink);
  font-size: 28rpx;
  line-height: 1.5;
}

/* ---------- 布局 ---------- */
.row {
  display: flex;
  flex-direction: row;
  align-items: center;
}
.col {
  display: flex;
  flex-direction: column;
}
.between {
  justify-content: space-between;
}
.center {
  justify-content: center;
  align-items: center;
}
.wrap {
  flex-wrap: wrap;
}
.flex1 {
  flex: 1;
  min-width: 0;
}
/* 小程序 flex gap 支持不一致，统一用 margin 控制间距 */
.mr-8 {
  margin-right: var(--sp-1);
}
.mr-12 {
  margin-right: 12rpx;
}
.mr-16 {
  margin-right: var(--sp-2);
}
.mr-20 {
  margin-right: 20rpx;
}
.mt-8 {
  margin-top: var(--sp-1);
}
.mt-12 {
  margin-top: 12rpx;
}
.mt-16 {
  margin-top: var(--sp-2);
}
.mt-24 {
  margin-top: var(--sp-3);
}
.mt-32 {
  margin-top: var(--sp-4);
}
.ml-auto {
  margin-left: auto;
}

/* ---------- 文字 ---------- */
.t-title {
  font-size: var(--fs-lg);
  font-weight: 700;
  letter-spacing: -0.5rpx;
  color: var(--ink);
}
.t-sub {
  font-size: var(--fs-md);
  font-weight: 600;
  color: var(--ink);
}
.t-body {
  font-size: var(--fs-base);
  color: var(--ink-2);
}
.t-muted {
  font-size: var(--fs-sm);
  color: var(--ink-3);
}
.t-tiny {
  font-size: var(--fs-xs);
  color: var(--ink-4);
}
.t-num {
  font-variant-numeric: tabular-nums;
}
.ellipsis {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.clamp-2 {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}

/* ---------- 卡片 ---------- */
.card {
  background-color: var(--card);
  border-radius: var(--r-lg);
  box-shadow: var(--sh-card);
  padding: 28rpx;
  box-sizing: border-box;
}
.card-flat {
  background-color: var(--card);
  border-radius: var(--r-lg);
  border: 2rpx solid var(--line);
  padding: 28rpx;
  box-sizing: border-box;
}

/* ---------- 按钮 ---------- */
.btn {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 92rpx;
  padding: 0 40rpx;
  border-radius: var(--r-pill);
  font-size: 30rpx;
  font-weight: 600;
  box-sizing: border-box;
  transition: transform var(--dur-fast) var(--ease-out), filter var(--dur-fast) var(--ease-out);
}
.btn:active {
  transform: scale(var(--press-scale));
  filter: brightness(var(--press-dim));
}
.btn-primary {
  background-color: var(--primary);
  color: #ffffff;
  box-shadow: var(--sh-float);
}
.btn-accent {
  background-color: var(--accent);
  color: #ffffff;
  box-shadow: 0 12rpx 32rpx rgba(255, 138, 61, 0.3);
}
.btn-ghost {
  background-color: var(--card);
  color: var(--ink-2);
  border: 2rpx solid var(--line);
}
.btn-soft {
  background-color: var(--primary-soft);
  color: var(--primary);
}
.btn-disabled {
  background-color: #e9ebf2;
  color: var(--ink-4);
  box-shadow: none;
}
.btn-block {
  width: 100%;
}

/* ---------- 标签 ---------- */
.pill {
  display: inline-flex;
  align-items: center;
  height: 44rpx;
  padding: 0 18rpx;
  border-radius: var(--r-pill);
  font-size: 22rpx;
  font-weight: 600;
}

/* ============================================================
   全站按压反馈
   只挑「点下去有动作」的类，避开 .row / .card 这类布局通用类
   （大厅桌面端的 .row 在 hall.vue 里另有 scoped 规则）
   ============================================================ */
.btn,
.mini-btn,
.mini-soft,
.fr-btn,
.fr-btn-ghost,
.bb-btn,
.empty-btn,
.reset-btn,
.crop-btn,
.u-manage-btn,
.submit,
.switch-link,
.m-switch-link,
.menu-item,
.info-row,
.quick-chip,
.chip,
.tab,
.mcard,
.local-item,
.local-head,
.person,
.ucard,
.tpl,
.att-add,
.att-del,
.topbar-link,
.sn-item {
  transition: transform var(--dur-fast) var(--ease-out), filter var(--dur-fast) var(--ease-out),
    background-color var(--dur-fast) var(--ease-out);
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
}

.btn:active,
.mini-btn:active,
.mini-soft:active,
.fr-btn:active,
.fr-btn-ghost:active,
.bb-btn:active,
.empty-btn:active,
.reset-btn:active,
.crop-btn:active,
.u-manage-btn:active,
.submit:active,
.switch-link:active,
.m-switch-link:active,
.menu-item:active,
.info-row:active,
.quick-chip:active,
.chip:active,
.tab:active,
.local-head:active,
.tpl:active,
.att-add:active,
.att-del:active,
.topbar-link:active,
.sn-item:active {
  transform: scale(var(--press-scale));
  filter: brightness(var(--press-dim));
}

/* 整张卡片：按下只轻微下沉，不整体缩放，避免内容跟着抖 */
.mcard:active,
.ucard:active,
.person:active,
.local-item:active {
  transform: translateY(2rpx) scale(0.992);
  filter: brightness(0.97);
}

/* 禁用态不响应按压 */
.btn-disabled:active,
.locked-btn:active {
  transform: none;
  filter: none;
}

/* ---------- 动效 ---------- */
@keyframes cc-fade-up {
  from {
    opacity: 0;
    transform: translateY(16rpx);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
.fade-up {
  animation: cc-fade-up 0.32s cubic-bezier(0.16, 1, 0.3, 1) both;
}
@keyframes cc-pop {
  0% {
    opacity: 0;
    transform: scale(0.94);
  }
  100% {
    opacity: 1;
    transform: scale(1);
  }
}
.pop {
  animation: cc-pop 0.24s cubic-bezier(0.16, 1, 0.3, 1) both;
}

/* ============================================================
   桌面端（≥900px）：左侧导航 + 内容限宽，不再被拉满
   ============================================================ */
@media screen and (min-width: 900px) {
  .cc-page.has-side {
    padding-left: var(--cc-side-w, 232px);
    transition: padding-left 280ms cubic-bezier(0, 0, 0.58, 1);
  }

  /* 内容铺满侧栏右侧，只留 28px 呼吸位，不再左右各空 100px+ */
  .cc-page.has-side .hero-wrap,
  .cc-page.has-side .stats-wrap,
  .cc-page.has-side .filter-wrap,
  .cc-page.has-side .list,
  .cc-page.has-side .tabs,
  .cc-page.has-side .body {
    box-sizing: border-box;
    padding-left: 28px;
    padding-right: 28px;
    /* 内容列封顶 1160px 并居中：宽屏下不再一路拉到右边缘 */
    max-width: 1160px;
    margin-left: auto;
    margin-right: auto;
  }
  .cc-page.has-side .notice {
    max-width: 1104px;
    margin-left: auto;
    margin-right: auto;
  }
  .cc-page.has-side .actionbar-inner {
    max-width: none;
  }

  /* 任务卡双列网格：大厅 / 订单 / 我的 共用 */
  .task-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(360px, 1fr));
    column-gap: 28rpx;
    align-items: start;
  }

  /* 底部操作栏跟着侧边栏让位 */
  .cc-page.has-side .actionbar {
    left: var(--cc-side-w, 232px);
    transition: left 280ms cubic-bezier(0, 0, 0.58, 1);
  }
  .cc-page.has-side .bottom-space {
    height: 120px;
  }

  /* 二级页面（详情 / 聊天室 / 他人主页 / 后台）同样限宽 */
  .cc-page:not(.has-side) .body,
  .cc-page:not(.has-side) .list {
    max-width: 860px;
    margin-left: auto;
    margin-right: auto;
    box-sizing: border-box;
  }
  .cc-page:not(.has-side) .actionbar {
    left: 0;
  }
  .cc-page:not(.has-side) .actionbar-inner {
    max-width: 860px;
    margin: 0 auto;
  }
}

/* ============================================================
   深色模式 · 主题覆盖
   通过 <html class="cc-dark"> 切换；令牌在变量层整体换值，
   页面里残留的少量硬编码色用下面的映射兜底。
   ============================================================ */
html.cc-dark,
html.cc-dark body,
html.cc-dark #app {
  background-color: #0d1017 !important;
  color-scheme: dark;
}

html.cc-dark page,
html.cc-dark .cc-page {
  --primary: #7c9bff;
  --primary-deep: #5b7bff;
  --primary-soft: rgba(124, 155, 255, 0.16);
  --accent: #ffab6b;
  --accent-soft: rgba(255, 171, 107, 0.15);
  --mint: #3fd9b8;
  --mint-soft: rgba(63, 217, 184, 0.14);
  --purple: #a78bff;
  --purple-soft: rgba(167, 139, 255, 0.16);
  --pink: #ff8fb6;
  --pink-soft: rgba(255, 143, 182, 0.14);

  --bg: #0d1017;
  --card: #171b26;
  --ink: #eef1f8;
  --ink-2: #c2c8d8;
  --ink-3: #9aa2b6;
  --ink-4: #6f7789;
  --line: #262b3a;

  --sh-card: 0 8rpx 28rpx rgba(0, 0, 0, 0.28);
  --sh-float: 0 12rpx 32rpx rgba(0, 0, 0, 0.45);
  --sh-press: 0 4rpx 14rpx rgba(0, 0, 0, 0.35);
  --sh-1: 0 2rpx 4rpx rgba(0, 0, 0, 0.3);
  --sh-2: 0 16rpx 48rpx -24rpx rgba(0, 0, 0, 0.5);
  --sh-3: 0 32rpx 72rpx -24rpx rgba(0, 0, 0, 0.6);
}

/* page 元素自身背景（uni-app 的 page 节点） */
html.cc-dark page {
  background-color: #0d1017 !important;
  color: var(--ink) !important;
}

/* 兜底：令牌化没覆盖到的内联/残留浅色背景（保留彩色按钮） */
html.cc-dark .cc-page .card,
html.cc-dark .cc-page .mcard,
html.cc-dark .cc-page .ucard,
html.cc-dark .cc-page .person,
html.cc-dark .cc-page .row,
html.cc-dark .cc-page .stat-card,
html.cc-dark .cc-page .info-row,
html.cc-dark .cc-page .menu-item,
html.cc-dark .cc-page .hist-item,
html.cc-dark .cc-page .cat,
html.cc-dark .cc-page .tpl,
html.cc-dark .cc-page .bd,
html.cc-dark .cc-page .quick,
html.cc-dark .cc-page .chip,
html.cc-dark .cc-page .tag {
  background-color: var(--card) !important;
}

/* 深色下的通用文字色（白字按钮排除） */
html.cc-dark .cc-page .t-title,
html.cc-dark .cc-page .section-title,
html.cc-dark .cc-page .card-title,
html.cc-dark .cc-page .label,
html.cc-dark .cc-page .stat-num,
html.cc-dark .cc-page .dep-num,
html.cc-dark .cc-page .p-name {
  color: var(--ink) !important;
}
html.cc-dark .cc-page .t-sub,
html.cc-dark .cc-page .t-body,
html.cc-dark .cc-page .hint,
html.cc-dark .cc-page .t-tiny,
html.cc-dark .cc-page .stat-label,
html.cc-dark .cc-page .info-label,
html.cc-dark .cc-page .card-desc,
html.cc-dark .cc-page .p-sub {
  color: var(--ink-3) !important;
}

/* 输入框 / 文本域在深色下可读 */
html.cc-dark input,
html.cc-dark textarea,
html.cc-dark .uni-input-input,
html.cc-dark .uni-textarea-textarea {
  color: var(--ink) !important;
}
html.cc-dark input::placeholder,
html.cc-dark textarea::placeholder,
html.cc-dark .uni-textarea-placeholder {
  color: var(--ink-4) !important;
}

/* 分隔线 / 边框统一压暗 */
html.cc-dark .cc-page .divider,
html.cc-dark .cc-page .line,
html.cc-dark .cc-page .border-b {
  border-color: var(--line) !important;
}

/* 顶部导航滚动后为深色毛玻璃底 */
html.cc-dark .cc-page .topbar {
  background-color: rgba(23, 27, 38, 0.94) !important;
  border-bottom-color: var(--line) !important;
}

/* ---------- 登录页（不在 .cc-page 内，单独处理） ---------- */
html.cc-dark .auth {
  background-color: #0d1017 !important;
}
/* 背景插画：反相 + 转色相，浅蓝校园剪影变夜景 */
html.cc-dark .auth .bg {
  filter: invert(0.88) hue-rotate(180deg) brightness(0.62) saturate(0.85) !important;
}
html.cc-dark .auth .veil {
  background-image: linear-gradient(to bottom, rgba(13,16,23,0), rgba(13,16,23,0.72)) !important;
}
html.cc-dark .auth .card {
  background-color: #171b26 !important;
  background-image: linear-gradient(180deg, #1b2030 0%, #141822 100%) !important;
  border-color: #2b3140 !important;
  box-shadow:
    0 2px 0 rgba(255,255,255,0.04) inset,
    0 -2px 0 rgba(0,0,0,0.5) inset,
    0 0 0 1px rgba(255,255,255,0.04),
    0 0 26px rgba(0,0,0,0.5),
    0 10px 22px -4px rgba(0,0,0,0.6),
    0 30px 60px -14px rgba(0,0,0,0.7) !important;
}
html.cc-dark .auth .card-title,
html.cc-dark .auth .side-title { color: #eef1f8 !important; }
html.cc-dark .auth .card-sub,
html.cc-dark .auth .slogan,
html.cc-dark .auth .brand-name,
html.cc-dark .auth .switch-hint,
html.cc-dark .auth .agree-text { color: #9aa2b6 !important; }
html.cc-dark .auth .brand-mark {
  background: linear-gradient(135deg, #7c9bff 0%, #5b7bff 100%) !important;
}
html.cc-dark .auth .brand-mark-text { color: #fff !important; }
html.cc-dark .auth .field-input {
  background-color: #0f1320 !important;
  color: #eef1f8 !important;
  border-color: #2b3140 !important;
}
html.cc-dark .auth .ph { color: #6f7789 !important; }
html.cc-dark .auth .submit {
  background: linear-gradient(90deg, #7c9bff 0%, #5b7bff 100%) !important;
}
html.cc-dark .auth .keygate-card,
html.cc-dark .auth .side {
  background-color: rgba(23, 27, 38, 0.85) !important;
}

/* ---------- 登录页 · 手机端（.auth > .m，与桌面 .d-wrap 不同套） ---------- */
html.cc-dark .auth .m {
  background-image: linear-gradient(180deg, #121828 0%, #0d1017 100%) !important;
}
html.cc-dark .auth .m .m-art {
  filter: invert(0.88) hue-rotate(180deg) brightness(0.6) saturate(0.85) !important;
}
html.cc-dark .auth .m .m-card {
  background-color: #171b26 !important;
  background-image: linear-gradient(180deg, #1b2030 0%, #141822 100%) !important;
  border-color: #2b3140 !important;
  box-shadow: 0 18px 50px -12px rgba(0,0,0,0.7) !important;
}
html.cc-dark .auth .m .m-title { color: #eef1f8 !important; }
html.cc-dark .auth .m .m-sub,
html.cc-dark .auth .m .m-hint,
html.cc-dark .auth .m .m-agree-text { color: #9aa2b6 !important; }
html.cc-dark .auth .m .m-field {
  background-color: #0f1320 !important;
  border-color: #2b3140 !important;
}
html.cc-dark .auth .m .m-input { color: #eef1f8 !important; }
html.cc-dark .auth .m .m-ph { color: #6f7789 !important; }
html.cc-dark .auth .m .m-submit {
  background: linear-gradient(90deg, #7c9bff 0%, #5b7bff 100%) !important;
}
html.cc-dark .auth .m .m-mode-link,
html.cc-dark .auth .m .m-link { color: #7c9bff !important; }
html.cc-dark .auth .m .m-agree-check { border-color: #4a5570 !important; }
html.cc-dark .auth .m .m-demo-item {
  background-color: rgba(23, 27, 38, 0.9) !important;
  color: #c2c8d8 !important;
  border-color: #2b3140 !important;
}
</style>
