# 设计：插件配置二级页

> 状态：**初稿／待确认**（用户已裁决方向，具体交互待评审）。日期 2026-10-15。
> 关联既有裁决：`topos-unified-plugin-boundary/design.md` §23.19（navPlacement）、§23.30（embedded 完全信任、
> 页面级 settings 可 embedded）、§23.34（「更多」聚合）、`topos-plugin-model-binding`（模型绑定入口在卡片上）、
> `topos-plugin-page-list-order-refinement`（插件页行末动作轴）。

## 0. 现状调查（实读代码，非推断）

### 0.1 四个 surface

| 屏           | 插件包                                            | surface id       | slot  | layout | execution | lifecycle | navPlacement     |
| ------------ | ------------------------------------------------- | ---------------- | ----- | ------ | --------- | --------- | ---------------- |
| 消息助理     | `@topos/plugin-assistant-channels`                | `assistants`     | route | page   | embedded  | runtime   | 无（进「更多」） |
| MCP 服务     | `@topos/plugin-mcp`                               | `mcp`            | route | page   | embedded  | runtime   | 无               |
| 知识库       | `@topos/plugin-wiki`                              | `wiki`           | route | page   | embedded  | runtime   | 无               |
| Agent 运行时 | `@topos/plugin-external-agent`（`git grep` 确认） | `agent-runtimes` | route | page   | embedded  | runtime   | 无               |

另两个保留的页面：定时任务（`@topos/plugin-automation`，`automation`）、智能体（`@topos/plugin-team`，
`agent-collaboration`），同为 route/page/embedded/runtime，无 navPlacement。
全仓 route 槽只有 8 个，`primary` 的只有「我的文件」（order 0）与「技能」（order 100）。

运行时注册里还有一份 surface 定义（例如 `topos-plugin-mcp/src/browser.ts` 的 `MCP_ROUTE_SURFACE`，
由 `plugin.ts` 注册），但它只带 `id` / `capabilityId` / `title` / `icon`，**不带 slot**，所以迁槽只改清单；
`*_ROUTE_SURFACE` 的名字会过时，实现时顺手改名（纯重命名，id 不变）。

### 0.2 卡片上的「配置」现状

`packages/topos-app/src/features/capabilities/ui/CapabilityPane.tsx`：卡片只有在 `block.models` 非空时才出一个
「配置模型」按钮（只读态为「查看模型配置」），点开 `CapabilityModelDialog`（**弹窗**）。
没有任何通用「配置」按钮，也没有 management surface 被用在卡片上。

`PluginCatalogPane.tsx` 另有「可配置的插件」一组：对声明了 **`slot: 'settings'` 且 `settingsPlacement` 为
`plugin`（或缺省）** 的插件出「打开设置」按钮，点开 `AppModal`（**弹窗**）里的 `PluginSurfaceHost`。
判据在 `plugin-command-placement.ts` 的 `settingsSurfaceOf`。当前随仓插件里没有一个用到它。

### 0.3 路由与侧栏

- 无 URL 路由器：`AppState.route`（`app-state.ts`，字符串）+ reducer，`MAIN_ROUTES = launchpad | transcript | plugins`，
  其余值就是 route 槽 surface 的 id（`WorkspaceRoutes.tsx` 为目录里每个 route surface 挂一个 `PluginSurfaceHost`，
  `active` 取 `state.route === surface.id`）。路由不持久化。
- 侧栏：`use-plugin-nav.tsx` 取 `activeCatalogSurfaces(catalog, 'route')`，`orderedNavSurfaces` 排序；
  `SidebarPluginNavigation` 按 `navPlacement === 'primary'` 分一级与「更多」，**无缺省项时不画「更多」**。
- 工作栏标题 `AppWorkbar`：`ROUTE_TITLES[route] ?? routeTitle`。

### 0.4 可复用的既有声明

- `slot: 'settings'` + `settingsPlacement: 'plugin'`：契约已有，语义就是「该插件自己的设置界面，从插件页进入」。
- `lifecycle: 'management'` **不适用**：它只给 settings 槽、不要求 `activate()`、只拿配置恢复桥
  （unified-plugin-boundary design 第 657 行起）。这四个界面要走插件自己的 catalog 与运行期调用，必须保持 `runtime`。
- 没有 `config.*` 权限这一类声明；本裁决也不引入。

## 1. 裁决

### 裁决 1：协议只复用，不新增字段

四个界面从 `slot: 'route'` 改为：

```json
{
  "slot": "settings",
  "settingsPlacement": "plugin",
  "layout": "page",
  "lifecycle": "runtime",
  "execution": "embedded",
  "entry": "dist/surface-app/embedded.js"
}
```

- 「不进侧栏」不需要任何新字段：侧栏只投影 route 槽（`activeCatalogSurfaces(catalog, 'route')`），
  settings 槽天然不进。
- 「是该插件的配置二级页」由 `settingsPlacement: 'plugin'` 表达，平台把它投影成该插件卡片上的「配置」入口。
  缺省值也等于 `plugin`，但清单里**显式写出**，避免读者误以为缺省是「未放置」。
- 不新增 `navPlacement: 'none' | 'config'`：那会让同一件事（界面归属）出现两个字段，且需抬次版本。
  复用的代价是 settings 槽语义从「弹窗里的设置」扩展为「二级页」，这是 App 投影的改变，不是契约的改变。
- 新增一条**校验**（不是字段）：同一插件至多一个 `settingsPlacement: 'plugin'` 的 settings surface。
  现有 `settingsSurfaceOf` 用 `find`，第二个会被静默忽略，应在契约层拒收。这是收紧，随常规修订落，不抬协议版本；
  随仓清单里没有违反者（实现时用全量清单测试证明）。
- `external-agent` 已有一个 `settingsPlacement: 'pane'` 的「Agent 对话」settings surface，与新增的 `plugin` 放置
  互不冲突（放置不同、各管各的入口）。

### 裁决 2：二级页形态

- **入口**：插件页（侧栏「插件」）→ 卡片行末「配置」。
- **下钻**：仍在插件页的正文区内，**不弹窗**。正文由「列表」切换为「二级页」，侧栏「插件」保持选中。
- **返回**：三条等价路径——
  1. 工作栏左侧「‹ 插件」按钮；
  2. 面包屑「插件 / 消息助理」中的「插件」可点；
  3. 再次点击侧栏「插件」。
     **Esc 不返回**：二级页里是插件自己的表单，Esc 经常属于输入框或其内部弹层，抢它会丢编辑。
- **标题栏**：沿用 `AppWorkbar` 的唯一标题实现（不另画 `<h1>`）；二级页时工作栏 leading 为返回按钮，
  标题位为面包屑，当前段加粗。窄窗口只留返回图标，面包屑当前段保留。
- **焦点**：下钻后焦点移到二级页容器；返回后焦点回到触发它的那张卡片的「配置」按钮（与现有
  `CapabilityModelDialog` 的 `afterClose` 回焦行为一致）。
- **路由形态**：App 没有 URL 路由器，所以不发明 URL。状态为
  `AppState.pluginConfig?: { pluginId: string }`，`route` 仍是 `'plugins'`；
  新增 action `open-plugin-config` / `close-plugin-config`，`{type:'route'}` 切走时清空该字段。
  **深链**即这个状态可被程序直达：宿主给插件界面与命令面板的 navigation targets 里按目录通用生成
  `platform-route:plugin-config:<pluginId>`（只为声明了配置页或模型槽的插件生成），经 `navigation.open(handle)`
  直达。路由不持久化，重启回到列表，与现有所有页面一致。
- **每个二级页的内容**：`[平台「模型」一节（仅当该插件声明了模型槽）] + [插件自己的 settings surface（仅当声明了）]`。
  两者至少有一个才会出现「配置」按钮。

### 裁决 3：卡片上只留一个「配置」按钮

| 卡片的插件   | 有模型槽 | 有 plugin-settings surface | 「配置」打开的二级页       |
| ------------ | -------- | -------------------------- | -------------------------- |
| 图像生成     | 是       | 否                         | 只有「模型」一节           |
| MCP 服务     | 否       | 是                         | 只有插件内容               |
| 假设两者都有 | 是       | 是                         | 「模型」在上，插件内容在下 |
| 工作项       | 否       | 否                         | 无按钮                     |

- 按钮文案统一为「配置」；不再出现「配置模型」「查看模型配置」「打开设置」三种说法。
  只读态（`onSetModel` 未提供）仍进入同一二级页，其中的选择器禁用。
- `CapabilityModelDialog` 的弹窗外壳删除，里面的选择器提取为二级页的「模型」一节。
- 「可配置的插件」一组与「内置插件」一组不得为同一插件各出一张卡（design §4.1 同一份内容同一时刻只出现一次）：
  能力表认识的插件，配置入口只在其「内置插件」卡片上；「可配置的插件」只收能力表不认识的插件。
  `configurableCatalogPlugins` 现在对「能力表认识且带设置页」的插件会两组都出，需改为只出能力表不认识的。
- 状态：卡片「已启用，但尚未……」的提示行保留；提示行不另设入口，入口只有「配置」按钮。
  插件未启用时「配置」禁用，并给出原因「启用该插件后才能配置」（runtime 生命周期要求 active，
  与现有 `DisabledRouteState` 的判据一致）。

### 裁决 4：旧路由直接删除

- 删除四条 route 声明，不做重定向。理由：路由不持久化；`nav.ts` 既有裁决「已撤下的领域页不再作为兼容路由保留」；
  重定向意味着平台要认识 `mcp` 这类 id，违反裁决 6。
- 首屏预涂提示（`first-paint.ts` 的本地缓存）里可能残留这四条旧入口：`bootstrapped` 一到即被目录真相替换
  （既有机制），实现时加用例证明不会残留。
- 未知 route id 的兜底：`WorkspaceRoutes` 对既不是平台路由、也不在目录、也不是「已禁用插件」的 route，
  应回落到 `launchpad`。现状是渲染空白，借此收口。

### 裁决 5：embedded 与 isolated 一视同仁

二级页容器直接复用 `PluginSurfaceHost`（它已按 `execution` 分流 embedded / isolated），
两种模式给同一个容器、同一个 `layout: 'page'` 尺寸契约、同一个 `onDismiss` 回调（回答「没有可收的浮层」，Esc 不返回列表，见裁决 8）、
同一套 appearance 与 topic 桥。随仓的四个 owner 为 embedded；用例必须覆盖一条 isolated 的合成清单，
证明二级页不依赖 embedded（沿用 §23.30「embedded 与 isolated 一视同仁」的验收写法）。

### 裁决 6：平台不出现插件特判，判据只看声明

- 入口生成只看：`slot === 'settings' && settingsPlacement ∈ {plugin, 缺省}` 与能力块的 `models`。
- 不出现 `assistants` / `mcp` / `wiki` / `agent-runtimes` 或对应包名的任何分支；面包屑、返回文案全部来自
  `plugin.capability.title`。
- 实现时加一条源码扫描用例：`packages/topos-app/src` 不含这四个 surface id 与包名（测试固件除外）。

### 裁决 7：「更多」去留

结论：**不再需要「更多」这个浮层，但不改 `SidebarPluginNavigation` 的代码。**

- 四项移出后，「更多」只剩「定时任务」「智能体」两项。按 `control/rules/ux-design-principles.md` §1.2，浮层/折叠
  解决的是「多」，代价是把可见性拿走；两项日常页面藏在一次点击之后，没有任何收益。
- 做法不是给平台加「少于 N 项就平铺」这类阈值（阈值是新的平台特判），而是走既有的唯一通道：
  `@topos/plugin-automation` 与 `@topos/plugin-team` 在各自清单为这两个 surface 声明
  `navPlacement: 'primary'` + `order`（**智能体 200、定时任务 300**，见裁决 8；已有 0 与 100，发行门禁
  `primary-navigation-orders.test.ts` 要求全局唯一）。这正是 §23.34 v2 对「我的文件」的同一做法。
- 于是缺省 route surface 为零，既有规则「没有缺省页面时不显示『更多』」自动生效。
  `SidebarPluginNavigation` 保留为未来第三方/新增插件的通用溢出机制，**本 change 不动它**，
  从而与并行的 `fix/sidebar-more-menu`（箭头与溢出样式）零文件冲突。
- 侧栏结果（用户 2026-10-15 裁决，见裁决 8）：新建任务 / 我的文件 / 插件 / 技能 / 智能体 / 定时任务，共六行；变更前是五行加一个六项浮层。

### 裁决 8：用户 2026-10-15 对初稿的三条裁决

1. **Esc 不返回**：二级页里按 Esc 不回到插件列表，维持裁决 2。
2. **无可配置项的插件**照常占一行，不显示「配置」按钮，维持裁决 3。
3. **侧栏一级入口顺序**：新建任务 · 我的文件 · 插件 · 技能 · 智能体 · 定时任务（初稿是「插件」在最后、定时任务在智能体前）。
   - 既有机制：「新建任务」是平台固定首行；插件声明 `navPlacement: 'primary'` 的入口按 `order` 升序（文件 0、技能 100）；
     平台自有的「插件」（`PRIMARY_NAV`）此前无条件排在所有插件一级入口之后。
   - 做法：平台自有一级入口也拥有一个 `order`（`nav.ts` 的 `PRIMARY_NAV_ORDER`，「插件」为 50），与插件声明的
     `order` **处于同一数轴**，侧栏与命令面板「前往」组按这根数轴合并排序，不写任何插件特判。
     于是 文件 0 < 插件 50 < 技能 100 < 智能体 200 < 定时任务 300。
   - `primary-navigation-orders` 门禁要求插件之间 order 唯一；50 这个平台位置由 `nav.ts` 持有，插件声明不得占用（用例守）。

### 裁决 9：「内置插件」排序改为「需要配置 → 可以配置 → 无配置项」（用户 2026-10-15）

**取代** `topos-plugin-page-list-order-refinement`（S-APP-37，#238）的四档排序。用户原话：需要配置、可以配置的插件放在最上面。

- 一级键，只看声明与状态：
  1. **需要配置**：已启用但尚未完成配置，卡片上有待配置提示（`needsConfig` 有值）；
  2. **可以配置**：有「配置」入口（有配置条目且宿主接了 `onOpenConfig`）；
  3. **无配置项**。
- 二级键沿用旧规则：可开关在前、固定启用在后；同档保持宿主清单原序。
- 不写插件特判；实现是纯函数 `features/capabilities/model/capability-order.ts`，用例覆盖「一级 × 二级」组合。
- 与旧四档的差别：旧规则里固定启用的待配置项排在所有可开关普通项之后；新规则下它仍在「需要配置」一档、只排在同档可开关项之后，
  整体先于一切「可以配置」与「无配置项」。

### 缺陷记录：行末「配置」按钮读成纯文字（用户 2026-10-15 桌面端实测）

- 现象：亮色下「配置」只见图标与文字，没有边框、没有底色，像文字链接。
- 排查：Chromium 与 Playwright WebKit 渲染插件页，按钮都是 `type="button"`、antd 标准默认按钮，`border-top-width` 均为 1px——静态渲染下没有缺陷，
  代码（`PluginConfigButton`、`row-action.module.css`）也没有改 type 或清边框。
- 根因（与 `fix/sidebar-jitter` 同一个）：宿主与每个 embedded 插件包各带一份 antd cssinjs，同一主题生成的样式节点按哈希共用 head 里的同一个 `<style>`；
  插件卸载时无条件删掉它们，宿主正在用的 `--ant-btn-*` 变量随之消失，`border: var(...)` 在计算期失效，按钮退成无边框、透明底。
  复现：先挂载再卸载一个 embedded 包，宿主默认按钮的计算样式由 `1px solid / #fff` 变为 `0px none / transparent`（WebKit，修前）；
  套上 `fix/sidebar-jitter` 的 `tools/vite-embedded-surface.mjs` 后保持 `1px solid / #fff`。用户先进过「技能」「智能体」等 embedded 页面再回到「插件」页，正是这条路径。
- 处理：不在按钮上叠加样式补边框（那只会掩盖问题），修复归 `fix/sidebar-jitter`（d9d475846）。本 change 只做排序（裁决 9）。

## 2. UX 初稿（S-APP-38，v1，2026-10-15，状态：初稿／待确认）

设计源（可编辑）：`assets/plugin-config-subpage-v1.html`；确定性渲染：`assets/render-plugin-config-subpage.mjs`
（`PLAYWRIGHT_MODULE=<playwright-core 目录> node render-plugin-config-subpage.mjs`）。
使用现有主题 token 语义，不另建主题。文案按 `control/rules/user-facing-copy.md` 审过：不吐内部标识，不用口语。
下图为设计稿，**不是实现截图**。

### 2.1 插件列表页：卡片带「配置」

![S-APP-38-A 插件列表（亮）](assets/ux-plugin-config-subpage-v1-plugin-list-light.png)

![S-APP-38-A 插件列表（暗）](assets/ux-plugin-config-subpage-v1-plugin-list-dark.png)

行末动作轴沿用 S-APP-37：开关在前、「配置」在后；固定启用项没有配置则无按钮。
行序按裁决 9：需要配置 → 可以配置 → 无配置项（图中消息助理、图像生成在最前）；「配置」按钮丢边框的缺陷与根因见下方缺陷记录。

### 2.2 二级配置页：消息助理与 MCP 服务

![S-APP-38-B 消息助理配置（亮）](assets/ux-plugin-config-subpage-v1-sub-assistants-light.png)

![S-APP-38-B 消息助理配置（暗）](assets/ux-plugin-config-subpage-v1-sub-assistants-dark.png)

![S-APP-38-C MCP 服务配置（亮）](assets/ux-plugin-config-subpage-v1-sub-mcp-light.png)

![S-APP-38-C MCP 服务配置（暗）](assets/ux-plugin-config-subpage-v1-sub-mcp-dark.png)

只有模型槽、没有插件配置页的插件（图像生成）：

![S-APP-38-D 仅模型一节（亮）](assets/ux-plugin-config-subpage-v1-sub-model-only-light.png)

### 2.3 窄窗口（390px）

![S-APP-38-E 窄窗口列表（亮）](assets/ux-plugin-config-subpage-v1-narrow-list-light.png)

![S-APP-38-F 窄窗口二级页（亮）](assets/ux-plugin-config-subpage-v1-narrow-sub-light.png)

![S-APP-38-F 窄窗口二级页（暗）](assets/ux-plugin-config-subpage-v1-narrow-sub-dark.png)

窄窗口：返回按钮只留图标（保留可访问名称「返回插件列表」）；动作区折到正文下方，DOM 顺序与焦点顺序一致。

### 2.4 侧栏变化前后

![S-APP-38-G 侧栏对照（亮）](assets/ux-plugin-config-subpage-v1-sidebar-before-after-light.png)

![S-APP-38-G 侧栏对照（暗）](assets/ux-plugin-config-subpage-v1-sidebar-before-after-dark.png)

### 2.5 交互约定

| 项         | 约定                                                                                                                          |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------- |
| 入口       | 插件页卡片「配置」；程序入口 `platform-route:plugin-config:<pluginId>`                                                        |
| 主流程     | 点「配置」→ 正文切为二级页 → 在插件内容里完成配置 → 返回列表                                                                  |
| 取消／返回 | 「‹ 插件」、面包屑「插件」、侧栏「插件」；Esc 不返回（见裁决 2）                                                              |
| 加载       | 二级页显示与现有插件页相同的加载占位；超时走既有 `SURFACE_LOAD_TIMEOUT_MS` 失败态                                             |
| 失败       | 插件界面加载失败：二级页内出现失败说明与「重试」，返回路径不受影响                                                            |
| 禁用       | 插件未启用：「配置」禁用，说明「启用该插件后才能配置」                                                                        |
| 只读       | 无模型写权限：「模型」一节选择器禁用，说明原因                                                                                |
| 权限范围   | 不变；embedded / isolated 各自既有信任模型不变（§23.30）                                                                      |
| 破坏性操作 | 本 change 不新增；插件内部的删除确认仍由插件自己负责                                                                          |
| 动效       | 列表 ↔ 二级页切换：淡入 + 8px 位移，160ms 内；`prefers-reduced-motion` 取消位移与淡入，直接切换。三帧：列表 / 过渡中 / 二级页 |
| 状态判据   | 「是否可配置」只看一处：有无 `models` 或 plugin-settings surface；不靠颜色区分                                                |

### 2.6 验收映射

| 屏幕 | 行为场景（见 `specs/plugin-config-subpage/spec.md`） | 主题／窗口            |
| ---- | ---------------------------------------------------- | --------------------- |
| A    | 卡片只在可配置时出「配置」；同一插件不出两张卡       | 亮／暗                |
| B、C | 下钻不弹窗、返回三条路径、标题栏单一实现             | 亮／暗                |
| D    | 仅模型槽的插件进入只含「模型」一节的二级页           | 亮                    |
| E、F | 窄窗口返回按钮与动作区折行                           | 亮／暗，390px，长标题 |
| G    | 「更多」随缺省页面清零而消失                         | 亮／暗                |

键盘：「配置」按钮可聚焦；下钻后焦点入二级页，返回后回到触发按钮。

## 3. 与并行修复的关系

见 `tasks.md`「冲突清单」。核心原则：本 change 的 App 切片排在两条修复合入之后，或在 rebase 时以修复分支为准处理样式。

## 4. 口子（明知不做）

1. 外部深链（系统级 URL / 命令行直达二级页）不做；只做 App 内 `navigation.open` 与命令面板。
2. 路由不持久化，重启回列表。
3. `lifecycle: 'management'` 的配置界面（不要求 activate）如何出现在二级页：本 change 的四个界面都是 runtime，
   management 型 surface 仍可经同一 `settingsPlacement: 'plugin'` 进入，但其「插件未启用也可配置」的行为没有用例，不在本 change 内承诺。
4. 第三方（非 bundled）插件不可用：App 目录本就只接受 bundled，未改变。
