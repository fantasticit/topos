# @topos/app

Topos 桌面端的 React 界面宿主，运行在 webview；领域 API 经 sidecar 访问。App 不拥有插件算法，也不直接引入具体官方插件的业务实现。

## 插件接入

官方浏览器入口由 `@topos/builtin-plugins/ui` 聚合，动态插件按授信结果加载自身 UI 产物。
注册、作用域与生命周期以 [@topos/ui-extension](../topos-ui-extension/README.md) 为唯一契约，当前提供十三个插槽。
用户身份、模型配置、授信与诊断恢复等固定入口保留在 App 内。

- [ui-extensions.tsx](src/ui-extensions.tsx)：注册表、模块宿主与框架无关挂载容器。
- [ui-transcript-context.ts](src/ui-transcript-context.ts)：当前转录的工作区、会话身份及公开服务。
- [MarkdownBody.tsx](src/MarkdownBody.tsx)、[MarkdownFence.tsx](src/MarkdownFence.tsx)：Markdown 与按语言注册的围栏渲染。
- [PluginTranscriptLayout.tsx](src/PluginTranscriptLayout.tsx)：活动区域、侧栏开关与通用尺寸管理。

## 声明式界面如何进入回答

插件注册 `markdown.fence` 的语言 key，App 将解析器给出的 `code/language/live` 与可用作用域传给它。
这里没有具体插件名分支、不观察宿主 DOM，也不使用正则切开 Markdown；列表、引用等结构仍归原解析器。
未注册语言继续显示普通代码，原有 Shiki 与 Mermaid 保持接线。围栏 owner 撤销或挂载失败时保留源码。

流式期间不运行 Shiki/Mermaid 的昂贵重绘；定稿后恢复。插件围栏在增量期间复用挂载，定稿切换会清理并重新挂载，状态保留由插件按作用域负责。
完整消费者见 [生成式界面插件](../topos-plugin-genui/README.md)，通用协议裁决见 [设计文档](../../openspec/changes/topos-plugin-genui/design.md)。

## 开发与验证

```bash
# 仓库根目录执行
pnpm --filter @topos/app dev
pnpm --filter @topos/app typecheck
pnpm --filter @topos/app lint
pnpm --filter @topos/app test
```

新增或修改 App 源码时，在 [affected-test-scope.mjs](../../tools/affected-test-scope.mjs) 登记相关行为用例。
围栏接线由 `test/markdown-fence.test.tsx` 守护，实际动态 UI 发行由 `test/plugin-bundle-installation.test.ts` 验证；两者不互相替代。
