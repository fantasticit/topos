# 插件页滚轮偶发失效

## 根因

内置插件卡片的 `.ant-card-body` 同时设置 `overflow-y: auto` 与
`overscroll-behavior: contain`。鼠标停在无溢出内容的卡片内部，或者长卡片已滚到边界时，
滚轮无法继续驱动插件页。鼠标移到卡片外又能滚动，因此表现为偶发失效。

保留卡片高度上限与内部滚动，只移除这一层的滚动接力限制。配置内容仍优先在卡内滚动，
没有剩余可滚内容时由外层页面继续响应。

## 实现与验证

- [x] 真实 Edge 浏览器复现：鼠标停在无溢出的卡片内，页面滚动位置不变，回归用例失败。
- [x] 移除 `capability-pane.module.css` 的 `overscroll-behavior: contain`。
- [x] 用真实 `ConnectorsPane`、原生滚轮与实际滚动位置验证：短卡、长卡内部滚动、长卡到底后接力，共 3 条通过。
- [x] `capability-pane`、`kernel-plugin-trust`、`mcp-plugin-placement`：46 条通过。
- [x] 应用类型检查、变更文件 ESLint、CSS 检查、Prettier、冻结锁文件安装通过。
- [x] 变异检验：放回 `contain` 后 2 条浏览器用例失败；源码按字节还原并核对 SHA-256。
- [x] 推送门禁将浏览器用例送入 `test:browser`；样式、浏览器配置与 fixture 的改动均登记对应行为测试，完整回归也包含浏览器入口。
- [x] 门禁回归先红后绿；变异移除浏览器分流后 2 条失败，按字节还原并核对 SHA-256。

## 运行浏览器回归

滚动由真实浏览器实现，不能交给 jsdom。常规 `test` 保留原来的 jsdom 用例；新增独立的
`test:browser` 入口，通过 Vitest 调度 Playwright，断言行为而非 CSS 文本。

首次运行先构建应用依赖：`pnpm --filter @topos/app... build`。
安装测试浏览器：`pnpm --filter @topos/app exec playwright install chromium`，随后执行
`pnpm --filter @topos/app test:browser`。Windows 也可使用现有 Edge：

```powershell
$env:TOPOS_BROWSER_CHANNEL = 'msedge'
pnpm --filter @topos/app test:browser
```

测试 Vite 服务不加载宿主插件，不连接用户后台服务；退出时关闭浏览器与服务。
本次未生成新的免安装分发包。
