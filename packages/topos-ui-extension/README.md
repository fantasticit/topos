# @topos/ui-extension

插件与 App 之间的浏览器安全契约：注册插槽、挂载与卸载、只读输入、可选服务和历史呈现。插件不依赖 App 的私有组件、状态树或任意 RPC bridge。

## 公开入口

| 入口                                 | 职责                                                            |
| ------------------------------------ | --------------------------------------------------------------- |
| `@topos/ui-extension`                | 框架无关的注册表、模块、挂载、服务、摘要与呈现协议              |
| `@topos/ui-extension/react`          | 可选 `createUiReactRoot`，管理 React 根重挂及异步释放           |
| `@topos/ui-extension/antd`           | 可选 `createUiAntdRoot`，在独立根内订阅外观并建立主题 Provider  |
| `@topos/ui-extension/shared-runtime` | 可选公共库共享协议，提供安装、ABI/版本/导出校验；自身不导入框架 |

使用可选适配器时，插件仍须声明相应 peer 依赖，并安装用于编译与校验的精确版本。官方构建将
React/ReactDOM/Antd 引用转换为公共共享协议调用，不把框架实现重复打进动态 bundle。
共享的是公共模块导出，不是 App 私有状态或 Context；独立根仍须显式建立主题 Provider。

## 十三个注册入口

| slot                  | 用途                         |
| --------------------- | ---------------------------- |
| `markdown.fence`      | 按语言注册 Markdown 围栏渲染 |
| `transcript.row`      | 插件事件投影与会话行         |
| `transcript.tool`     | 工具详情                     |
| `transcript.turnTail` | 每轮尾部内容                 |
| `transcript.aside`    | 活动区域或侧面板             |
| `panes.tab`           | 管理页签                     |
| `panes.action`        | 面板动作                     |
| `panes.route`         | 插件独立页面                 |
| `nav.item`            | 导航入口                     |
| `composer.plus`       | 输入区加号菜单与命令         |
| `composer.action`     | 输入区工具栏或选区动作       |
| `mention.source`      | 引用来源、查询与打开         |
| `settings.section`    | 插件设置节                   |

类型以 [src/types.ts](src/types.ts) 为准；不是每个插件都要实现全部插槽。宿主的用户、模型、信任与诊断恢复入口保留固定实现。

### Markdown 围栏

`markdown.fence` 是 keyed 插槽；`key` 为非空小写语言标识，同一语言不能由两个 owner 同时注册。
`mount` 收到 `UiMarkdownFenceInput`：`{code, language, live, workspaceId?, sessionId?}`。
正文由 Markdown 解析器提供，保留末尾换行；不要再次拆分 Markdown 或监听宿主 DOM。
需要向会话提交的界面声明 `scope: 'session'`，不能假定每个 Markdown 表面都有会话。

App 使用 Streamdown 的原生 renderer 接口，仅接管已注册的语言，保留列表嵌套、普通代码高亮和 Mermaid。
`live` 表示正文仍在生成，不等同于 JSON 已完整；此时不要接受有外部效果的操作。
增量更新复用挂载实例；从流式切换为定稿时 Streamdown 会重新挂载，需保留的本地状态由插件按作用域维护。
未注册、owner 禁用或撤销时恢复原生代码块；`mount`/`update` 抛错后清理并显示源码。
输入数据不合法时，插件也必须在自己的容器中提供可读降级。

## 挂载、服务与清理

UI 模块导出 `owner` 和 `activateUi(registrar)`，通过 registrar 注册。owner 与包名一致；贡献 id 使用 `${owner}:${localId}`，独立路由 key 使用 `plugin:${owner}:${localId}`。冲突应被报告，不能覆盖别人的贡献。

挂载形态为 `mount(container, input, context)`，返回 `{update(input), dispose()}`。只操作分配的容器，更新复用 UI 根；清理 DOM、订阅、监听器和异步回写。中途可能失败的资源及时登记到 `context.onDispose`。

- `root`、`session-maybe`、`session` 是 UI 输入作用域，不是后台服务的 process/workspace/session/run 生命周期。
- 服务见 [src/services.ts](src/services.ts)：使用前检查可选端口是否存在；缺少工作区或会话时不能伪造标识。
- 写操作走当前 owner 的 `services.control.call`，跨插件只读目录走 `services.catalog.query`。
- Ant Design 根使用 `createUiAntdRoot(container, context.services.appearance)`，显式同步亮/暗主题、字号与表面材质。
- `connect`、配置订阅、样式与所有插槽随模块撤销；模块缺席或失败时保留 L0 原始内容或通用呈现。

模块契约见 [src/module.ts](src/module.ts)，呈现数据契约见 [src/presentation-types.ts](src/presentation-types.ts)。

## 插件自带图标

`presentation.icons` 按 `<owner>:<localId>` 声明 `{paths: readonly string[]}`，工具、执行者和事件呈现的 `icon` 引用完整键。例如：

```ts
import type { PluginPresentationManifest } from '@topos/ui-extension';

const icon = `${owner}:clock`;
const presentation = {
  icons: { [icon]: { paths: ['M 12 4 L 12 12 L 18 12'] } },
  tools: { clock_read: { label: '读取时间', tone: 'cyan', icon, output: 'plain' } },
} satisfies PluginPresentationManifest;
```

图标固定 24×24 视框、`currentColor` 描边，随宿主主题变化；不接受 SVG/XML、外链、样式或函数。每批最多 64 枚、每枚 32 段，单段 4096 字符、每枚总长 16384，数值有限且绝对值不超过 1000000。几何格式、owner、悬空引用与冲突在注册时校验，图标与其余呈现原子登记并随 owner 撤销。App 的已挂载图标订阅注册表，撤销后立即降级。

旧字符串 token 继续兼容，未知 token 只回退图标，不丢失合法 tone。宿主可用 `hostIconKeys` 与 `onIconWarning` 观察兼容降级；App 将其保留为非阻断警告。可选 `services.feedback.warning` 与 `error` 分离，缺少警告出口不能冒充加载失败。

## 独立发行与验证

`toposKernel.registers.ui` 指向包内唯一 ESM 入口，可由模块 `styles` 声明同包 CSS。动态资源 URL
不保证源码相对 import 语义；官方构建使用 [build-plugin-ui.mjs](../../tools/build-plugin-ui.mjs)
内联插件实现和非共享依赖，生成 `dist/ui/bundle.js` 与样式，并拒绝悬空的外部模块/资源依赖。
静态官方模块走 `./ui` ESM，由 App 正常合并构建，不逐份下载动态 bundle。

### 公共框架共享契约

宿主在动态模块求值前通过 `installSharedUiRuntime` 发布只读公共导出。当前 ABI 为 `1`，
共享表位于同 realm 的 `Symbol.for('topos.ui.shared-runtime.v1')`，仅支持：

- `react`、`react/jsx-runtime`、`react/jsx-dev-runtime`；
- `react-dom`、`react-dom/client`；
- `antd`。

构建器从实际依赖解析结果生成精确版本要求；插件使用的每个公开导出经 `requireSharedUiModule`
校验，不接受仅主版本兼容的猜测。没有宿主共享表、ABI 不同、版本不同或缺导出时，当前动态插件
加载失败并报告原因，其他插件继续；不静默内联另一套框架。内部子路径、同一插件依赖树要求
多个版本、产物中仍含框架实现或外部 import 都会导致构建失败。

旧的自包含 bundle 不调用该协议，继续通过原有 `owner`/`activateUi`、样式与撤销机制加载。
独立项目应使用上述构建器或实现等价流程；新的共享 bundle 不能在未提供该协议的旧宿主中运行，
须升级宿主或使用与目标宿主匹配的发行物。共享公共库不会使独立 React 根自动继承 App 的 Provider；
仍使用 `createUiAntdRoot` 和外观服务管理主题、订阅与释放。

UI 与 App 同 realm；owner-bound 服务和卸载机制不是恶意代码沙箱。授信仍针对实际包内容摘要。

```bash
# 仓库根执行
pnpm --filter @topos/ui-extension typecheck
pnpm --filter @topos/ui-extension lint
pnpm --filter @topos/ui-extension test:coverage
```

实际开发还须验证完整 App 接线、空作用域、迟到结果、禁用和重装、卸载清理、亮/暗及玻璃主题。
可执行最小示例见 [create-topos-plugin 模板](../topos-plugin-skill/assets/skills/create-topos-plugin/assets/template)。
