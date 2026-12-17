/**
 * 深色模式工具
 * - 偏好存 localStorage，key = cc_theme（'dark' | 'light'）
 * - 在 <html> 上切 .cc-dark，样式覆盖集中在 App.vue
 * - H5 / 小程序双端：小程序无 document，用降级（仅记录偏好，UI 端提示）
 */
const KEY = 'cc_theme'

function isH5() {
  return typeof document !== 'undefined' && typeof window !== 'undefined'
}

export function getTheme() {
  try {
    // #ifdef H5
    if (isH5() && window.localStorage) {
      return window.localStorage.getItem(KEY) === 'dark' ? 'dark' : 'light'
    }
    // #endif
    // #ifndef H5
    if (typeof uni !== 'undefined' && uni.getStorageSync) {
      return uni.getStorageSync(KEY) === 'dark' ? 'dark' : 'light'
    }
    // #endif
  } catch (e) {}
  return 'light'
}

export function isDark() {
  return getTheme() === 'dark'
}

/** 应用主题到 DOM。返回当前主题 */
export function applyTheme(theme) {
  const t = theme === 'dark' ? 'dark' : 'light'
  try {
    // #ifdef H5
    if (isH5()) {
      const root = document.documentElement
      if (t === 'dark') {
        root.classList.add('cc-dark')
        root.setAttribute('data-theme', 'dark')
        root.style.colorScheme = 'dark'
      } else {
        root.classList.remove('cc-dark')
        root.removeAttribute('data-theme')
        root.style.colorScheme = 'light'
      }
      try { window.localStorage.setItem(KEY, t) } catch (e) {}
    }
    // #endif
    // #ifndef H5
    if (typeof uni !== 'undefined' && uni.setStorageSync) {
      uni.setStorageSync(KEY, t)
    }
    // #endif
  } catch (e) {}
  return t
}

/** 切换并持久化，返回切换后的主题 */
export function toggleTheme() {
  const next = isDark() ? 'light' : 'dark'
  return applyTheme(next)
}

/** App 启动时调用，恢复上次偏好 */
export function initTheme() {
  return applyTheme(getTheme())
}
