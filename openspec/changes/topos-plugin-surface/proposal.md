# 插件自己决定它在界面上长什么样

## 为什么

今天 `topos-app` 认得的**每一种卡片、每一个工具名、每一个面板**都写死在 app 里。一个完整的新插件（含事件 + 工具 + 一个面板 + 一条 RPC）要改 **`topos-app` 的 15~22 个文件**，外加 host 2 个与一堆测试。清单见「附录 A」。

而 `topos-app/package.json` 的依赖里**一个 `@topos/plugin-*` 都没有**。所以这不是 import 耦合，是**字符串字面量耦合**——app 靠硬编码事件名、工具名、assignee 名认插件，**编译器一个字都不管**。

三条实测事实决定了这份提案的形状：

**① 通用渲染那一层已经建好了，而且零生产者。**

`packages/topos-app/src/presentation.ts`（240 行）+ `PresentationCard.tsx`（160 行）：闭集 schema、四道上限、不递归、不 `eval`、接线进转录、四个测试文件走真解码器守着。协议那侧也齐：`extension` 事件类型在（次版本 16 就是为它抬的）、`extensionEventType(pluginId, name)` 在。

然后：

- `grep 'display'` 在 `topos-core/src`、`topos-host/src`、所有 `topos-plugin-*/src` 里**零命中**
- `extensionEventType` 全仓**只有它自己的测试引它**

**契约只有消费者，没有生产者。** 这是本仓招牌病的第五次出现（前四次：`orphanJobsOf`、`isUnrestricted`、`SubagentSeam` 定义了从未注册、`approval.test.ts` 把「点头无效」钉成契约）。这一次规模最大：**整整一层渲染契约，建完了，没接线。**

**② core 自己就没解耦。**

`session/types.ts:151-224` 里躺着五个插件的事件接口（`memory.injected` / `work.injected` / `subagent.report` / `member.wakeup` / `compaction.summary`）；`protocol/events.ts` 的 `KNOWN_EVENT_TYPES` **二十条里十二条是具体插件的**；`protocol/` 下 `work.ts` / `work-sync.ts` / `subagent.ts` / `member.ts` **四个整文件是插件协议**。

**插件今天发的事件类型，是 core 替它们声明的。** 所以「app 认得插件」只是症状，病根在「core 认得插件」。

**③ 提案与代码不符。**

`topos-pluggable-core/proposal.md:26` 那张表写着插件能注册「app 组件」。**扩展面上没有这个口子**——`extension/index.ts` 能注册的只有四类：模型可见事件+投影器、运行拦截器、工作项执行体、提示词节。这一条要改。

## 对照调查：deepseek-harness

调查了上游同类产品（`141eb6f`，`release/dsh-0.1.0-rc.8`）。它的界面**完全是插件拼出来的**：**47 个 slot + 30 多个插件包**，连 `root` 底下的 AppFrame 都是插件注册的。

**值得直接拿来的一条**（`ui-tool/src/client/tool/ToolCallTree.tsx:40-43`）：

```tsx
renderSlot('tool.call.toolview', owner, { entryKey: toolName, fallback: <GenericToolCard /> });
```

`kind: 'keyed'`，**key 域就是 wire 上的工具名**，开放域，注册了就接管，没注册落通用卡。文档原话："a typo simply never renders."

**必须分道的一条**：它把插件 JS **直接在页面主 realm 里求值**（第一方走同源 `<script src>`，模型现写的走 `new Function`），**没有 CSP、没有 iframe**。作者自己写在代码里：

> `cordis-client-runner/src/client/guard.ts:12-13`：「This is **API discipline, not a security boundary**: a dynamic package's code is as trusted as the host process that accepted its definition.」

它敢这么做是因为它是 `127.0.0.1:3080` 上的浏览器页面。**我们是 Tauri webview，`window.__TOPOS_TOKEN` 就挂在那里**（`lib.rs:301-309`），那是控制面的全部权限。同样的架构，代价不一样。见 D3。

**几条广为流传但不成立的说法**（逐条核实过，记在这里免得下一个人再照着抄）：

| 说法                   | 事实                                                                                                                                                                                                                               |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 悬浮球以插件注入       | 座位在（`shell.overlay`），**`occupants: []`**。没有 FAB、没有拖拽浮标、没有位置持久化。`ui-cordis` 的 README 声称用了这个座位，**代码里注册的是 `sidebar.footer.action`**                                                         |
| 点文件调出左右分屏预览 | **交给操作系统默认应用打开**（macOS `open` / Windows `Invoke-Item`）。设计笔记把「应用内预览」明列为 out of scope。右栏 `details` 存在，但 **`openDetails` 零调用方**，官方 README 自认 "has no entry point"，e2e 把这个行为固化了 |
| 点击链接加载可插件注入 | markdown 链接是普通 `<a target=_blank>`，无插件机制。可点的**文件 mention** 确实是插件提供的，落点仍是交给 OS                                                                                                                      |
| 主题能带图片           | **零个图片文件**，品牌全是内联 SVG。主题持久化 schema **只有一个字段**（`preference: light/dark/system`）。第三方注册的主题**刷新即丢**、不进设置界面，README 自评「是扩展点，不是产品」                                           |

**结论：主题这一块，本仓现状强于上游**（已有 hero 图 + 四色 + 字体 + 字号 + 目录形态 + watch + 去重 + 对比度闸）。要照抄的不是它的 schema，是它的**挂载方式**。

## 变什么

六条，按依赖排序。**每一条单独做完都有用**，不是一次性大爆炸。

1. **接上已经建好的那层**（L0 通用呈现描述）——让插件发得出 `display`，让 core 的 `extensionEventType` 有生产者。这是唯一一条「零新增机制、纯接线」的，应当最先做。
2. **挂载点做成目录**（slots）——app 声明座位表，插件声明「进哪个座位、放什么」。座位有种类（独占 / 并列 / 按键路由）与作用域。
3. **插件自带清单取代 app 里的表**——工具中文名、色调、图标、assignee 标签、面板与导航条目、RPC 方法，由插件包声明、经控制面送到 app。app 那几张表退化成**兜底**。
4. **把 core 里替插件写的协议搬回插件**——5 个事件接口、12 条 `KNOWN_EVENT_TYPES`、4 个 `protocol/` 文件。
5. **主题做成 `@topos/plugin-app-theme`**——含 schema 扩展（等宽字体、字号档、圆角）与「模型改得动字体字号」。
6. **RPC 面可注册**——`control.ts` 那张 53 条的静态 const 表改成注册表。

**不做**（写在这里免得被当成遗漏）：

- **不做运行时外来 JS 进 webview**。理由与前置条件见 D3。这不是永久否决，是**排在 token 问题之后**。
- **不做全局命令面板**。上游也没有（只有输入框内联的 `/` `@` 触发菜单）。
- **不做悬浮球**。上游那个座位零占用者，是画出来没人坐的位子；本仓要做也应当由一个真实需求带出来，而不是照着一份 README 抄一个空座位。

## 附录 A：今天新增一个插件的必改清单

**转录（每种新事件各一次）**：`transcript-model.ts:15-38` 的 `GuiRowKind` 加一档 → `:330-401` 分派链加一支 → 新建 `transcript-<插件>.ts` 投影器 → `:719-777` `rowHasSurface` 加一支（**否则整行被静默滤掉**）→ `AppTranscript.tsx:341` 或 `:348-385` 加一支 → `transcript-groups.ts` 若要归组再加一个函数 → `:656-660` `knownType()` 若前缀是新的。

**工具标签（每件新工具各一次，两张表必须同改）**：`process-names.ts:8-45` + `agent-identity.ts:165-226`；新图标还要改 `agent-identity.ts:44-79` 与 `AgentIcon.tsx:48`（这两处编译期互咬）；`tool-input.ts:126-153` 若入参里有该当标题的字段；`process-names.ts:53` 若输出不是 markdown。

**面板与导航**：`AppPanes.tsx:124-203` 的 Tabs 数组或 `App.tsx:539-578` 的 route 分支 → `nav.ts:1` + `:4-10` → `AppSidebar.tsx:33-36` + `:38-41` + `:277-282` → `AppTopbar.tsx:20-25` → `live-state.ts:177-200` 加一个按插件命名的字段。

**输入区**：`mention.ts:7` **和** `:26` 的正则（两处）→ `slash-picker.ts:18` + `:58-62` → `SlashPicker.tsx:32-36` + `:18-26` → `ComposerPlus.tsx:13` + `:73-112` → `AppComposer.tsx:197-216` 的 kind 分流 if。

**RPC（每条各一次）**：`control.ts:73-250` 的 `METHODS` → app 侧 `*-commands.ts` + 手写 narrowing → `host-actions.ts:32-62` + `:69-87` → `use-host-actions.ts` → `test/fake-host.ts:62` 之前插分支 → 若干内联桩测试文件。

**能力块开关**：`host-capabilities.ts:112-160` `CAPABILITY_BLOCKS` → `capability-commands.ts:23-32` `LABELS`（不改则显示裸英文 id）。

**没有任何一处是「注册一次就自动生效」的。**

## 附录 B：几处必须一并修正的文档

- `topos-pluggable-core/proposal.md:26`：删掉「app 组件」那一格，或在 D1 落地后改写成真实的注册形态。
- `desktop-theme-tools.ts:1-24` 的文件头：两条「主题工具为什么不做成插件」的理由（沙箱写不进 `<home>`、子进程发不了进程内广播）**写于插件还是子进程的年代**，今天能力块与 core 同进程同信任级，**两条都不成立**。挡着主题插件化的那道墙今天只剩注释。
- `plugin-vision/tasks.md:6.3`：「生成的图在转录里怎么呈现——本轮没做，工具只返回一个路径」——D1 落地后这条有了正解。
