const routes = [
  // vhtml 与官方组件介绍
  { path: '/', component: '/page/index.html', name: 'home', layout: 'default', description: 'vhtml - 轻量级响应式前端框架与官方组件' },
  { path: '/components', component: '/page/components.html', name: 'components', layout: 'components', description: 'vhtml 官方组件' },
  { path: '/docs', component: '/page/docs.html', name: 'docs', layout: 'default', description: '文档 - 使用指南与API参考' },
  { path: '/examples', component: '/page/examples.html', name: 'examples', layout: 'default', description: '示例 - 功能演示与代码案例' },
  {
    path: '/c/:name',
    component: (path, params) => `/examples/${params.name}.html`,
    name: 'component-example',
    layout: 'components',
    error_redirect: '/404',
    description: '官方组件示例'
  },

  // 运行时冒烟页
  { path: '/runtime-smoke', component: '/page/runtime_smoke.html', name: 'runtime-smoke', layout: 'default', description: '运行时冒烟验证页' },
  { path: '/runtime-smoke/cache/:name', component: '/page/runtime_cache_probe.html', name: 'runtime-smoke-cache', layout: 'default', cacheKey: 'runtime-smoke-cache', description: '运行时缓存页验证' },

  { path: '/ecosystem', component: '/page/ecosystem.html', name: 'ecosystem', layout: 'default', description: '生态 - 工具与资源' },
  { path: '/about', component: '/page/about.html', name: 'about', layout: 'default', description: '关于 - 版本与开发者信息' },
  { path: '*', component: '/page/404.html', name: '404', layout: 'default', description: '页面未找到' },
]

export default routes
