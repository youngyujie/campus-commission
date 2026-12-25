// 统一反馈出口：成功 / 失败 / 普通三种提示 + 轻触感 + 带延迟的 loading
// 页面里不再直接写 uni.showToast({ icon: 'none' })，避免成功失败长得一样
//
// 用法：
//   toastSuccess('已接单，押金 ¥50 已冻结')
//   toastError('连不上服务器，请检查网络')
//   toastInfo('已复制')
//   haptic('light')
//   await withLoading(() => pay(...))

const DURATION = { success: 1200, error: 2500, info: 1500 }

// #ifdef H5
const ICONS = {
  success:
    '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#4ade80" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg>',
  error:
    '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#f87171" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 8v5"/><path d="M12 16.5v.01"/></svg>',
  info: ''
}

let toastEl = null
let toastTimer = null

function ensureStyle() {
  if (document.getElementById('cc-toast-style')) return
  const s = document.createElement('style')
  s.id = 'cc-toast-style'
  s.textContent =
    '.cc-toast{position:fixed;left:50%;top:76px;transform:translate(-50%,-8px);z-index:99999;' +
    'display:flex;align-items:center;gap:8px;max-width:78vw;padding:10px 16px;border-radius:12px;' +
    'background:rgba(17,24,39,.92);color:#fff;font-size:13px;line-height:1.45;' +
    'box-shadow:0 10px 30px rgba(15,23,42,.28);opacity:0;pointer-events:none;' +
    'transition:opacity .18s ease,transform .18s ease;font-family:inherit}' +
    '.cc-toast.show{opacity:1;transform:translate(-50%,0)}' +
    '.cc-toast-ico{display:flex;align-items:center;flex:none}' +
    '.cc-toast-text{white-space:normal;word-break:break-word}'
  document.head.appendChild(s)
}

function domToast(kind, msg) {
  ensureStyle()
  if (!toastEl) {
    toastEl = document.createElement('div')
    toastEl.className = 'cc-toast'
    toastEl.innerHTML = '<span class="cc-toast-ico"></span><span class="cc-toast-text"></span>'
    document.body.appendChild(toastEl)
  }
  const ico = toastEl.querySelector('.cc-toast-ico')
  const txt = toastEl.querySelector('.cc-toast-text')
  ico.innerHTML = ICONS[kind] || ''
  ico.style.display = kind === 'info' ? 'none' : 'flex'
  txt.textContent = msg
  // 重新触发过渡
  toastEl.classList.remove('show')
  void toastEl.offsetWidth
  toastEl.classList.add('show')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => {
    toastEl.classList.remove('show')
  }, DURATION[kind] || DURATION.info)
}
// #endif

function show(kind, msg, opts) {
  const title = String(msg === undefined || msg === null ? '' : msg)
  if (!title) return
  const duration = (opts && opts.duration) || DURATION[kind] || DURATION.info
  // #ifdef H5
  domToast(kind, title)
  return
  // #endif
  // #ifndef H5
  uni.showToast({ title, icon: kind === 'success' ? 'success' : 'none', duration })
  // #endif
}

export function toastSuccess(msg, opts) {
  show('success', msg, opts)
}

export function toastError(msg, opts) {
  show('error', msg, opts)
}

export function toastInfo(msg, opts) {
  show('info', msg, opts)
}

// 触觉分层：不同语义用不同震动节奏，闭眼也能分辨结果
//   light 轻点 / medium 长按触发 / heavy 重要操作
//   success 短促两下上扬 / error 长震两下 / warning 中等三下
const VIBRATE_PATTERN = {
  light: 8,
  medium: 20,
  heavy: 35,
  success: [12, 36, 22],
  error: [45, 30, 45],
  warning: [24, 26, 24]
}

export function haptic(type) {
  // #ifdef H5
  try {
    if (typeof navigator !== 'undefined' && navigator.vibrate) {
      navigator.vibrate(VIBRATE_PATTERN[type] || VIBRATE_PATTERN.light)
    }
  } catch (e) {
    /* 忽略 */
  }
  // #endif
  // #ifndef H5
  try {
    if (type === 'error' || type === 'heavy') {
      uni.vibrateLong && uni.vibrateLong()
    } else if (uni.vibrateShort) {
      uni.vibrateShort({ type: 'light' })
    }
  } catch (e) {
    /* 忽略 */
  }
  // #endif
}

// 给异步操作套一层「延迟出现 + 最短展示」的 loading：
// 300ms 内完成的操作用户根本看不到转圈，避免闪一下；慢操作出现后至少留 400ms
export async function withLoading(task, opts) {
  const delay = (opts && opts.delay) || 300
  const min = (opts && opts.min) || 400
  const title = (opts && opts.title) || '处理中'
  let shown = false
  const t1 = setTimeout(() => {
    shown = true
    uni.showLoading({ title, mask: true })
  }, delay)
  const t0 = Date.now()
  try {
    return await task()
  } finally {
    clearTimeout(t1)
    if (shown) {
      const left = min - (Date.now() - t0)
      if (left > 0) await new Promise((r) => setTimeout(r, left))
      uni.hideLoading()
    }
  }
}

// 复制文本到剪贴板并给成功提示（学号 / 订单号 / 手机号等长按复制用）
export function copyText(text, label) {
  const t = String(text === undefined || text === null ? '' : text)
  if (!t) return
  // #ifdef H5
  const done = () => toastSuccess(`已复制${label ? label : ''}：${t}`)
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(t).then(done).catch(() => fallbackCopy(t, done))
  } else {
    fallbackCopy(t, done)
  }
  // #endif
  // #ifndef H5
  uni.setClipboardData({
    data: t,
    success: () => toastSuccess(`已复制${label ? label : ''}`)
  })
  // #endif
}

// #ifdef H5
function fallbackCopy(text, done) {
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    document.execCommand('copy')
    document.body.removeChild(ta)
    done()
  } catch (e) {
    toastInfo('复制失败，请手动复制')
  }
}
// #endif
