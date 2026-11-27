# Q3 界面实现 B 回执

最新状态见末尾「指挥解除阻塞后的实施回执」。以下保留上一轮阻塞记录。

本轮未实施产品界面，未修改产品代码、gallery、依赖或锁文件，未提交。已首先完成 boundary confirm，随后查询 Sumi task/context。依据用户硬规则“遇到阻塞（缺接口、需要裁决）就把问题写进汇报并结束”，停止在接口核对阶段，不把已通过的 gallery 当作真实接线。

## 已核对的设计证据

已逐张查看第二轮 `device/gal2/q3-27-{light,dark}.png` 至 `q3-35-{light,dark}.png`，共 18 张。对应 Q3-09 连接、Q3-05 私聊、Q3-04 群聊、Q3-08 导入、Q3-03 主对话、Q3-06 记忆、Q3-02 资料、Q3-01 伙伴列表、Q3-07 例行任务。初稿保持原样；不再改动其审阅状态或复制其样例到产品。

## 主阻塞：缺少可注册的生产侧栏集合契约

规格 `specs/q3-companions/spec.md`「单一 owner 与依赖方向」明确：不能仅靠普通导航按钮宣称满足 Cindy 侧栏；新增集合 slot 的具体公共类型待 Q1/壳 owner 对齐；新原语须有至少两个真实消费者，不能为本组特设。

当前证据：

- `packages/topos-plugin-contract/src/types.ts` 的 `PluginSurfaceSlot` 没有侧栏集合槽；`navPlacement: 'primary'` 只提供普通路由入口，`collectionPlacement: 'resources'` 只提供资源集合分段，均不是伙伴头像、摘要、未读与群聊混排的完整侧栏集合段。
- `packages/topos-app/src/app/shell/shell-contributions.tsx` 的 `beforeTasks` 是壳内部 ReactNode 插槽；生产调用点 `TaskWorkspaceServices.tsx` 只是读取并原样转发已有 contributions，没有从插件公开声明生成集合；未找到生产侧栏插件装配器。gallery 中的注入不能成为插件公开协议。
- 已核对本插件 `plugin.ts`、公开 surface 声明及现有嵌入式 surface 范式。插件无法通过现有注册器把集合内容挂到初稿所示位置；导入平台内部路径或在平台点名插件会越界，因此没有采用这两条路径。

需要指挥协调 Q1/应用壳 owner 提供公开集合贡献与生产装配，或明确把这项通用原语的实施交给本组，并指定第二个真实消费者。至少需冻结：集合声明/数据提供入口、工作区作用域及切换失效、项目导航到自有 surface 的方式、摘要/未读更新和缺依赖状态。此处只列所需能力，不自行宣称已冻结接口名称或数据类型。

## 次要能力缺口与可接受降级

`packages/topos-plugin-companions/src/plugin.ts` 仍以 `createCompanionControl()` 无参装配；`resources.ts` 的 memory/automations/skills/imports 适配器未注入。`companions.resources` 默认分别报告不可用；`companions.import` 默认抛出能力不可用；`companions.connection` 明确仅本机且同步、远程均未连接。

这些缺口可以在界面中据真实回包降级，不需要伪造记录或实现其他组能力。它们不是本轮停止的主因，但 G16 编辑和 G17 导入不能按 gallery 有数据样例宣称可操作。当前运行守卫在共享记忆配置启用时仍拒绝独立伙伴推理，需在真实对话验收中明确验证，不得静默绕过。

## 各界面入口状态

| 场景               | 设计要求的真实入口                         | 本轮状态                          |
| ------------------ | ------------------------------------------ | --------------------------------- |
| Q3-01 伙伴列表     | 应用侧栏「伙伴」分区及其管理入口           | 侧栏公开贡献契约缺失，未接线      |
| Q3-02 资料与能力   | 侧栏选中伙伴 → 主对话页头设置              | 未实施                            |
| Q3-03 主对话与话题 | 侧栏选中伙伴 → 主对话；消息悬浮菜单 → 话题 | 未实施                            |
| Q3-04 群聊         | 伙伴分区添加菜单 → 新建群聊；群聊行 → 对话 | 未实施                            |
| Q3-05 监督私聊     | 消息转交入口 → 选择接收伙伴 → 单次确认     | 未实施                            |
| Q3-06 记忆         | 伙伴资料 → 记忆                            | 未实施；资源接口当前不可用        |
| Q3-07 例行任务     | 伙伴资料 → 例行任务                        | 未实施；资源接口当前不可用        |
| Q3-08 本机导入     | 伙伴分区添加菜单 → 从本机导入              | 未实施；导入适配器当前不可用      |
| Q3-09 连接         | 伙伴资料 → 连接                            | 未实施；能力回包已支持本机/未连接 |

## 验证与待复验

仅新增本回执，无行为变化，未运行产品测试、typecheck/lint 或变异检验；没有组件接线，不能用能力层既有测试代替本轮验收。`git diff --check` 退出 0；`sumi run check` 返回 `PASS check#r20261127072748482-43b3dc`，`tier=delta`，边界已确认。5 条 info 为既有保护路径提示；当前 `git status --short` 只有本回执新增，没有修改那些路径。

接口补齐后再实施生产 surface 与真实调用：定向行为/组件用例、受影响包 typecheck/lint；核心逻辑若有变化再做变异。需真机复验侧栏分区、真实创建/发送/停止/恢复、工作区切换隔离、模型未连接和记忆隔离拒绝、≤900px、亮暗、键盘焦点及减少动态效果。没有监听端口或启动真实宿主。

## 指挥解除阻塞后的实施回执（2026-11-27）

上文是上一轮阻塞记录；本节为最新状态。已按裁决新增通用侧栏分区贡献和真实伙伴 surface，未提交。Q3-01–Q3-05 及 Q3-09 已有产品入口；Q3-06–Q3-08 为真实能力缺席的降级界面，资源编辑与导入仍未完成。未复制 gallery 样例到产品，未改守卫。

### 产品入口与能力接线

- 侧栏「伙伴」标题 → 全部伙伴；分区加号 → 新建伙伴；操作菜单 → 群聊、私聊、本机导入；条目 → 主对话/群聊。只有插件处于活动状态时才有分区，停用或未安装时消失。
- 资料入口为列表「资料」或主对话齿轮，内部页签为资料与能力/记忆/例行任务/连接；不另造全局设置导航。
- `companions.list/create/ensure-main/update/set-status` 接身份、名称、模型、暂停/恢复和归档；角色选项通过本插件控制方法经声明的 peers 调定义 owner，保存独立快照。没有正文或授权修改端口，相关内容只读。
- `conversations.list/get/send/read/react/ensure-thread/stop/recover` 接真实对话、分页、引用、已读、回应、话题、执行状态、停止和恢复。输入失败保留草稿，重试沿用幂等键；执行状态未知时由后台对账，不盲重发。需要输入时跳到实际会话处理请求。
- `conversations.create` 接两至六位活动伙伴的群聊；私聊及消息转交用 `handoff.accept` 和单个接收者，必须逐次确认。回应成员用实际选择器替代未接入的文本 @ 补全。
- `companions.resources/import-availability/connection` 接资源和连接状态；记忆、调度、技能/授权与第三方导入适配器仍未装配，不显示样例内容或假成功。同步和远程连接保持未连接。
- 主题由公共 `SurfaceConfigProvider` 承接，控件为 antd + 公共 v6 原语；说明条使用中性 token，≤900px 重排、话题替换主面。生产入口 `dist/surface-app/embedded.js`，由已有发行清单包含的插件安装与运行装配，无平台插件特判。

### 公共接口：供 Q1 与其他所有者消费

导入路径：`@topos/plugin-contract`。

```ts
interface PluginSidebarSectionDeclaration {
  readonly method: string;
  readonly order: number;
}
interface PluginSidebarItem {
  readonly key: string;
  readonly title: string;
  readonly summary?: string;
  readonly unread?: number;
  readonly initials?: readonly string[];
  readonly input: Readonly<Record<string, unknown>>;
}
interface PluginSidebarSectionData {
  readonly items: readonly PluginSidebarItem[];
  readonly actions: readonly {
    readonly key: string;
    readonly title: string;
    readonly input: Readonly<Record<string, unknown>>;
  }[];
}
```

- 在已有 runtime / route surface 的 manifest 声明 `sidebarSection: { method, order }`；该控制方法必须由本插件注册并声明到 controls。不要导入平台壳内部组件。
- 平台调用 `plugin.call({ pluginId, method, params: { workspaceId } })`，方法返回 `PluginSidebarSectionData`；身份来自宿主上下文。标题来自该路由声明，点击标题以空 input 打开默认列表页。首个 action 作为加号快捷入口，其余动作也在操作菜单内。
- 条目和动作的 `input` 只交回同一 surface，在插件挂载后用既有公开客户端 `client.call('surface.panel')` 读取 `{ input }`。输入按当前窗口、工作区和所属路由隔离；切回旧工作区保留该工作区的路由输入，不把新工作区输入传给隐藏保留的旧页面。
- `parseSidebarSection(value): PluginSidebarSectionData | null`、`sidebarDeclarationOf(value): PluginSidebarSectionDeclaration | null` 为公开校验器。条目上限 100、动作上限 10，单项 input 上限沿用 4096 字节小 JSON 对象；拒绝重复身份、无效计数、越界字符串或载荷。
- 平台只渲染名称、摘要、计数、名称头像和动作；不解释 input 的业务含义。平台测试使用中性所有者夹具，覆盖未安装/停用、选择、工作区隔离和迟到结果。Q1 可声明自己的控制方法消费同一契约，无需新增平台槽或依赖本插件。

本插件新增控制：`companions.sidebar({workspaceId?})` 返回上述分区投影；`companions.definitions({workspaceId?})` 返回 `{available,items:[{id,name}]}`；`companions.import-availability({workspaceId?})` 返回 `{available}`。`conversations.get` 增加只读 `viewerId`，区分当前用户与历史已不可用的伙伴，不把未知身份误画为用户。现有核心执行与存储归属不变。

### 验证记录

- `@topos/plugin-contract`：定向 `test/sidebar-section.test.ts test/settings-pane-surface.test.ts test/manifest.test.ts`，50 条通过；包级 typecheck/lint 通过。
- `@topos/app`：`test/app/composition/sidebar-sections.test.tsx`，3 条通过；此前同轮相关公共弹层用例 2 条也通过。包级 typecheck/lint 通过。
- `@topos/plugin-companions`：`test/sidebar.test.ts test/control.test.ts test/plugin.test.ts test/surface/conversation.test.tsx`，19 条通过；新增 `test/surface/port.test.ts` 验证不可用模型不进入选择器，先红 1 条、修正后通过 1 条（共 20 条定向用例）；包级 typecheck/lint 通过。组件用例调用实际控制处理器和文档存储，覆盖失败保留输入、同键重试与成功入库、确认前禁止私聊、确认后只生成一个接收方步骤。激活用例对照 manifest 验证 surface 注册入口、分区声明和挂载导出。
- 新侧栏方法先红：新增入口未实现时，定向 `test/sidebar.test.ts` 1 条失败；实现并接到 manifest 后通过。
- 变异：临时关闭重复条目身份检查，`test/sidebar-section.test.ts` 1 失败 / 2 通过；已逐字节还原，SHA-256 `6c7e3df5a45c3c073c1f3a9806a8008ce03f29b3918efd5cb526d2b09ea45db3`。还原后同文件 3 条通过；随后重新构建契约产物，避免变异污染输出。
- 仅跑相关边界用例：`platform-neutral-vocabulary.test.ts`、`plugin-cross-package-boundary.test.ts` 共 28 条通过；没有运行全仓或全量联调。
- 构建初次因已有依赖包缺失 dist 失败；运行 `@topos/plugin-companions^...` 的依赖构建（筛选范围 8 个项目）后，契约及插件的 TypeScript + Vite 构建退出 0，自包含界面产物约 2.37 MB。保留 antd 的 use-client 指令告警，不为此夹带构建重构。
- 组件环境首次因 jsdom 缺少 ResizeObserver 失败，补充测试环境桩后可运行；仍有 TextArea 自动测高的 NaN 告警，不以该环境验证尺寸、颜色或视觉还原。生产使用真实浏览器测量。
- `impeccable detect --json` 返回 `[]`，仅表示机械检测未报告问题。产品源代码静态核对未引用 gallery。首轮 `sumi run check`：`PASS check#r20261127091709529-1f2882`，`tier=delta`；产物存在且含 `mountPluginSurface` 导出。模型可用性适配收口后最终检查为 `PASS check#r20261127091942911-eed4fc`，`tier=delta`。5 条 info 均为既有保护路径提示，未修改这些路径；最终界面产物 2,378,326 字节，挂载导出存在。

### 依赖、未完成项和真机复验

按新裁决仅声明仓库已有版本的 React/ReactDOM、antd、图标、公共 UI/API 与既有测试/构建包；未安装新外部包。工作区开始时 `pnpm-lock.yaml` 已由指挥安装产生 15 行差异，本轮未修改或还原该文件，指挥统一整理依赖与锁文件。

未完成：独立记忆、例行任务编辑、技能授权变更、角色正文变更及本机第三方导入，缺少各 owner 的已冻结可消费接口或写端口；当前明确只读/未连接，不实现其他组能力。共享记忆启用时已有隔离守卫仍阻止推理，界面按实际错误原因说明，绝不绕过。

真机：指挥重建发行 catalog 后，验证真实侧栏与九场景亮暗/≤900px截图、初始空工作区、定义加载/创建/重启恢复、两伙伴每轮顺序、监督单次转交、模型缺失、共享记忆隔离拒绝、授权请求跳转、停止/恢复、已读与话题焦点、插件停用移除、工作区切换保留与隔离。当前没有监听端口或调用真实模型，不能把组件存储测试当作真实推理或原生视觉验收。
