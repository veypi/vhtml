import { checkValue } from './validate.js'
import vmessage from './vmessage.js'

const THEME_KEY = 'vhtml-ui-theme'
const THEME_VALUES = ['light', 'dark', 'auto']
const THEME_RUNTIME = Symbol.for('vhtml.theme.runtime')
const normalizeTheme = value => THEME_VALUES.includes(value) ? value : 'auto'

// 主题属于 window，而不是某一次模块初始化：clearScoped / import epoch 产生新
// 模块实例后仍复用同一服务与监听集合，避免旧闭包和全局 handler 无界累积。
function createThemeRuntime() {
  const themeMedia = window.matchMedia?.('(prefers-color-scheme: dark)') || null
  const themeListeners = new Set()
  const readTheme = () => normalizeTheme(localStorage.getItem(THEME_KEY))
  const resolveTheme = value => value === 'auto' ? (themeMedia?.matches ? 'dark' : 'light') : value
  let lastTheme = null
  const applyTheme = (changesOnly = false) => {
    const preference = readTheme()
    const resolved = resolveTheme(preference)
    const changed = !lastTheme || lastTheme.preference !== preference || lastTheme.resolved !== resolved
    lastTheme = { preference, resolved }
    document.documentElement.setAttribute('theme', resolved)
    document.documentElement.style.colorScheme = resolved
    // env 重载仍同步 DOM，但状态未变时不惊动存活的旧订阅者；set / storage
    // 等显式 apply 保持原有通知语义。
    if (!changesOnly || changed) {
      for (const listener of themeListeners) listener(lastTheme)
    }
    return lastTheme
  }
  const theme = {
    get: readTheme,
    resolved: () => resolveTheme(readTheme()),
    set(value) {
      const preference = normalizeTheme(value)
      if (readTheme() === preference) return lastTheme
      localStorage.setItem(THEME_KEY, preference)
      return applyTheme()
    },
    cycle() {
      const current = readTheme()
      const next = THEME_VALUES[(THEME_VALUES.indexOf(current) + 1) % THEME_VALUES.length]
      return theme.set(next)
    },
    subscribe(listener) {
      themeListeners.add(listener)
      return () => { themeListeners.delete(listener) }
    }
  }
  let bound = false
  return {
    theme,
    applyTheme,
    bind() {
      if (bound) return
      bound = true
      themeMedia?.addEventListener('change', () => {
        if (readTheme() === 'auto') applyTheme()
      })
      window.addEventListener('storage', event => {
        if (event.key === THEME_KEY) applyTheme()
      })
    }
  }
}

function themeRuntime() {
  if (!window[THEME_RUNTIME]) window[THEME_RUNTIME] = createThemeRuntime()
  return window[THEME_RUNTIME]
}

export default async ($mod, all) => {
  // $message 由官方组件库注册到 manager.globals：
  // 模板 `$message.xxx` 经 $mod root 链回落解析。守卫读 all.globals——
  // 多挂载点/嵌套装载时 env.js 可能执行多次，重复 define 会撞已装描述符；
  // manager.clear() 后 globals 重建，守卫自然放行重定义。
  if (!all.globals.$message) {
    all.define('$message', vmessage)
  }
  // 共享表单校验
  $mod.checkValue = checkValue

  // 主题偏好：light / dark / auto。localStorage 只存偏好，documentElement 上的
  // theme 始终是解析后的 light / dark；auto 跟随系统并跨标签同步。
  // 服务与全局监听按 window 幂等；重复 env 初始化同步 DOM，但状态未变时不重复通知。
  const runtime = themeRuntime()
  all.define('$theme', runtime.theme)
  runtime.applyTheme(true)
  runtime.bind()

  // 组件导航注册表：外壳菜单与首页共用
  const icon = (body) =>
    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`
  $mod.navItems = [
    { name: 'btn', label: () => $mod.$t('menu.btn'), desc: () => $mod.$t('home.desc.btn'), icon: icon('<rect x="4" y="6" width="16" height="12" rx="2"></rect>') },
    { name: 'input', label: () => $mod.$t('menu.input'), desc: () => $mod.$t('home.desc.input'), icon: icon('<rect x="4" y="6" width="16" height="12" rx="2"></rect><line x1="8" y1="10" x2="16" y2="10"></line><line x1="8" y1="14" x2="12" y2="14"></line>') },
    { name: 'form', label: () => $mod.$t('menu.form'), desc: () => $mod.$t('home.desc.form'), icon: icon('<rect x="3" y="3" width="18" height="18" rx="2"></rect><line x1="9" y1="9" x2="15" y2="9"></line><line x1="9" y1="12" x2="15" y2="12"></line><line x1="9" y1="15" x2="12" y2="15"></line>') },
    { name: 'jsonform', label: () => $mod.$t('menu.jsonform'), desc: () => $mod.$t('home.desc.jsonform'), icon: icon('<path d="m8 6-4 6 4 6M16 6l4 6-4 6M14 4l-4 16"></path>') },
    { name: 'card', label: () => $mod.$t('menu.card'), desc: () => $mod.$t('home.desc.card'), icon: icon('<rect x="3" y="4" width="18" height="16" rx="2"></rect><line x1="3" y1="9" x2="21" y2="9"></line>') },
    { name: 'tag', label: () => $mod.$t('menu.tag'), desc: () => $mod.$t('home.desc.tag'), icon: icon('<path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.83z"></path><circle cx="7" cy="7" r="1"></circle>') },
    { name: 'alert', label: () => $mod.$t('menu.alert'), desc: () => $mod.$t('home.desc.alert'), icon: icon('<path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line>') },
    { name: 'message', label: () => $mod.$t('menu.message'), desc: () => $mod.$t('home.desc.message'), icon: icon('<path d="M21 15a4 4 0 0 1-4 4H8l-5 3V5a2 2 0 0 1 2-2h12a4 4 0 0 1 4 4z"></path><line x1="8" y1="9" x2="16" y2="9"></line><line x1="8" y1="13" x2="13" y2="13"></line>') },
    { name: 'spinner', label: () => $mod.$t('menu.spinner'), desc: () => $mod.$t('home.desc.spinner'), icon: icon('<path d="M21 12a9 9 0 1 1-6.22-8.56"></path>') },
    { name: 'empty', label: () => $mod.$t('menu.empty'), desc: () => $mod.$t('home.desc.empty'), icon: icon('<rect x="3" y="6" width="18" height="14" rx="2"></rect><line x1="8" y1="12" x2="16" y2="12" opacity="0.4"></line><line x1="10" y1="16" x2="14" y2="16" opacity="0.4"></line>') },
    { name: 'tooltip', label: () => $mod.$t('menu.tooltip'), desc: () => $mod.$t('home.desc.tooltip'), icon: icon('<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>') },
    { name: 'table', label: () => $mod.$t('menu.table'), desc: () => $mod.$t('home.desc.table'), icon: icon('<rect x="3" y="4" width="18" height="16" rx="2"></rect><line x1="3" y1="10" x2="21" y2="10"></line><line x1="9" y1="4" x2="9" y2="20"></line>') },
    { name: 'pagination', label: () => $mod.$t('menu.pagination'), desc: () => $mod.$t('home.desc.pagination'), icon: icon('<polyline points="9 18 3 12 9 6"></polyline><polyline points="15 18 21 12 15 6"></polyline>') },
    { name: 'badge', label: () => $mod.$t('menu.badge'), desc: () => $mod.$t('home.desc.badge'), icon: icon('<rect x="3" y="8" width="14" height="12" rx="2"></rect><circle cx="17" cy="7" r="4" fill="currentColor" stroke="none"></circle>') },
    { name: 'avatar', label: () => $mod.$t('menu.avatar'), desc: () => $mod.$t('home.desc.avatar'), icon: icon('<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle>') },
    { name: 'popover', label: () => $mod.$t('menu.popover'), desc: () => $mod.$t('home.desc.popover'), icon: icon('<rect x="3" y="3" width="18" height="12" rx="2"></rect><path d="M12 15l-3 4 3-2 3 2-3-4"></path>') },
    { name: 'skeleton', label: () => $mod.$t('menu.skeleton'), desc: () => $mod.$t('home.desc.skeleton'), icon: icon('<rect x="3" y="4" width="18" height="6" rx="2"></rect><line x1="3" y1="14" x2="21" y2="14" opacity="0.5"></line><line x1="3" y1="18" x2="14" y2="18" opacity="0.5"></line>') },
    { name: 'breadcrumb', label: () => $mod.$t('menu.breadcrumb'), desc: () => $mod.$t('home.desc.breadcrumb'), icon: icon('<path d="M4 6h6M4 12h10M4 18h14"></path><polyline points="14 9 17 12 14 15"></polyline>') },
    { name: 'tree', label: () => $mod.$t('menu.tree'), desc: () => $mod.$t('home.desc.tree'), icon: icon('<path d="M12 3v18M8 7h8M8 12h8M8 17h8"/>') },
    { name: 'sidebar', label: () => $mod.$t('menu.sidebar'), desc: () => $mod.$t('home.desc.sidebar'), icon: icon('<rect x="3" y="3" width="18" height="18" rx="2"></rect><line x1="9" y1="3" x2="9" y2="21"></line>') },
    { name: 'tabs', label: () => $mod.$t('menu.tabs'), desc: () => $mod.$t('home.desc.tabs'), icon: icon('<rect x="3" y="3" width="18" height="18" rx="2"></rect><line x1="3" y1="9" x2="21" y2="9"></line>') },
    { name: 'dialog', label: () => $mod.$t('menu.dialog'), desc: () => $mod.$t('home.desc.dialog'), icon: icon('<rect x="5" y="5" width="14" height="14" rx="2"></rect><line x1="5" y1="9" x2="19" y2="9"></line>') },
    { name: 'dropdown', label: () => $mod.$t('menu.dropdown'), desc: () => $mod.$t('home.desc.dropdown'), icon: icon('<polyline points="6 9 12 15 18 9"></polyline>') }
  ]

  // 加载 i18n 翻译文件
  await $mod.fetch('/langs.json').then(e => e.json().then(e => $mod.$i18n.load(e)))
  vmessage.setTranslator($mod.$t)
}
