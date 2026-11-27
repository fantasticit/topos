# R1a 实施回执

2026-11-26。范围：应用壳、首页、设置壳、外观及引导按钮。事前差距与图稿来源见 [事前对照](r1-a-design.md)。未提交、未推送、未新增依赖、未改锁文件。本回执不等同于截图或真机验收。

## 场景与逐页处置

| 场景                | 差距与处置                                                                                                                                                                                          | 状态                             |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| 1、54 首页 / 共用壳 | 标题栏改为透明覆盖，浏览器与 macOS 侧栏延伸全高，撤掉横贯窗口的线；主导航改为胶囊形；任务节头改为“全部任务 ▾”直接筛选，保留新建工作区；用户卡加入名称、真实版本及搜索/设置快捷动作                  | 已实施，待重新截图               |
| 1 首页              | 48px 品牌头像；按源码宽窗28vh、窄窗18vh锚定顶部留白；输入器初始编辑区由112降至80px；建议改为16px图标、38px弱色行；缺模型提示缩成单行动卡，继续使用真实模型配置入口                                  | 已实施，模式胶囊见未完成项       |
| 11 通用与共用设置壳 | “← 设置”大标题、15px语义图标（贡献优先）、36px选中胶囊、搜索胶囊；正文920px上限，分组表面从统一主题语义token派生，移除标题下重复描述                                                                | 已实施，待亮暗与窄窗复核         |
| 12、70 外观主题     | 主题改为真实目录下拉，显示模式独立一行；142×92窗口缩略图含侧栏条、顶部胶囊、三行文字、底部输入条与发送圆点；系统预览裁切两份完整窗口；2px选中外框与3px间隙，8px内圆角；弱色标签、选中加粗、无下划线 | 已实施，待截图复核               |
| 71–78 壁纸列表      | 保留真实媒体目录与所有选择/导入/管理接线；改为自适应密集16:9缩略网格、下方弱色标签，选中轮廓只包缩略图                                                                                              | 已实施列表样式，未新验媒体各状态 |
| 50、53 引导         | 开始使用、直接进入工作、开始工作使用 antd Button，保留原事件和流程                                                                                                                                  | 已实施，待真机键盘路径复核       |

源码尺寸依据：Cindy `SettingsSidebar.tsx`（260px侧栏、24px标题）、`SettingsSidebarNav.tsx`（36px行、15px图标、10px间隙）、`AppearanceSection.tsx`（窗口内部各元素坐标及完整亮暗裁切）、`HomeSuggestionList.tsx`（38px行/16px图标/10px间隙）、`NewMakerDraftRoute.tsx`（28vh/18vh顶部锚定）。源码模式卡实际92×60，本轮按用户明确要求采用142×92并同比放大内部结构。

## 配色根因与接线

- 已枚举平台的配色入口：系统媒体查询只在系统配色解析与跟随系统监听中使用；CSS token 按根节点 `data-scheme`；antd 算法按应用有效 scheme；壁纸遮罩与背景合成按传入的相同 scheme；原生窗口经 `set_window_theme` 同步。
- 已复现的分裂入口：旧 surface 会话的 `previewThemePack` / `clearPreview` 读取创建时 state，可在当前应用已切深色后把根节点重新刷为浅色，而真实 `AppProviders` 仍为深色。两处改为读取现有 `getState()`，运行时调用者通过 latest ref 提供当前状态；不增加第二份主题状态。
- 根节点主题改在 layout effect 阶段同步，避免新 antd 档位与旧根属性被绘制成一帧。`data-theme` 与 `color-scheme` 保持同档。
- 原生桥同时观察有效 scheme 与偏好来源。显式浅/深色只使用有效 scheme；“跟随系统”保留系统继承，Tauri macOS 强制主题会设置应用级 NSAppearance，若将 system 也强制成某档，会反向影响系统媒体查询。现有原生窗口命令与 Sidebar vibrancy 继承链复用，无 Rust/API 变更。
- 以上代码证据确认了可导致分裂的一条根因，不能据此声称用户图片12的所有实机像素异常均已验收。

## 公共接口

无新增协议、持久化字段或外部公共接口。现有主题端口的方法签名不变，仅预览/清理读取当前状态；主题下拉继续调用公开 `appearance.applyTheme`。主题角色新增 `--settings-card-surface`、`--fs-settings-back` 及亮暗缩略图语义角色。设置壳复用贡献图标，新增平台页面语义图标映射与通用 palette 图标映射；不按具体插件身份分支。

## 验证

- `pnpm --filter @topos/app typecheck`：通过。
- `pnpm --filter @topos/app lint`：通过。
- `pnpm --filter @topos/ui typecheck`、`pnpm --filter @topos/ui lint`：通过。共享CSS为静态呈现调整，不新增逐值样式用例。
- `pnpm --filter @topos/plugin-app-theme typecheck`、`pnpm --filter @topos/plugin-app-theme lint`：通过。
- `pnpm --filter @topos/app exec vitest run test/app/composition/effective-appearance.test.tsx test/app/composition/appearance-theme-identity.test.ts test/app/composition/settings-registration.test.tsx test/app/composition/settings-contribution-navigation.test.tsx test/features/preferences/ui/background-media.test.tsx test/shared/theme/background-composition.test.ts`：6文件15用例通过。
- `pnpm --filter @topos/plugin-app-theme exec vitest run test/package/standalone-surface.test.ts test/public-surface.test.ts test/typography.test.ts`：3文件19用例通过。
- 新增6个配色用例读取真实 AppProviders 的 ConfigProvider 上下文，覆盖系统浅/应用深、系统深/应用浅、两档跟随系统、后续系统变化与两个旧会话预览入口；不断言颜色或文案。
- 变异：把两个预览入口的当前状态改回捕获状态，6用例中2条失败；逐字节还原后6条通过。临时日志 `/tmp/r1a-mutation.log`。
- `git diff --check`：通过。未跑全仓测试、构建或桌面打包。
- `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`：PASS，delta，运行 `r20261127034819131-21a6ef`。简报只有相对既定基线的既有受保护路径信息；本片未改control或任何package.json。首次运行期间测试文件仍在改动，被输入指纹门中止，该轮不作通过证据。
- Impeccable设计扫描：仅1条advisory，`layout.module.css` 原有第505行的2px圆角不在旧DESIGN尺度表；该行不在本轮diff中，不扩展修改。新缩略卡尺寸按用户R1要求覆盖R0的92×60约定。

## 未完成、跨组事项与真机验收

1. 一级导航尚未达到仅“新建/自动化/插件/搜索/更多”：其他组拥有的清单仍声明 `navPlacement: primary`。需指挥安排所属组撤去文件、日历、连接器、技能、智能体等入口的一级声明，并由自动化所属组将显示名改为“自动化”；平台继续按既有通用 placement 接线，不按插件 id、名称、图标或 order 特判。技能并入插件页由 R1b 实施。本片未越权改这些文件。
2. 首页模式胶囊没有可直接复用的通用模式选择端口；未增加只有文案、没有行为的假控件。请指挥裁决由哪片提供真实模式选择及贡献接线。
3. 尚未截图；由指挥在1280×800与窄窗重新对照亮暗主页、设置通用、外观，特别核对142×92缩略卡的密度。用户卡浏览器无原生版本能力时不编造版本。
4. 必须在macOS系统浅+应用深、系统深+应用浅、跟随系统并切换系统主题，且打开/关闭外观页后核对正文、侧栏文字、输入器、提示、建议、原生Sidebar材质及窗口外观。另核对减少动态效果/减少透明、Windows实底及窄窗滚动/焦点；网页与单测不代替原生验收。

## R2：共用导航与设置顺序返工（2026-11-26）

本节覆盖 R1 的一级入口跨组待办与首页模式胶囊待裁决项。指挥本轮已授权修改相关发行声明；未引入缺少真实能力的首页模式控件。图稿对照与事前目标见 [R2 事前对照](r1-a-design.md#r2-事前对照2026-11-26)。本轮未提交、未推送、未改锁文件或依赖。

### 完成项与根因

1. **侧栏**：原有通用规则本来就是仅显式 `navPlacement: primary` 进入主导航；根因是发行声明仍把多个入口标为 primary。现在文件、日历、连接器、技能、智能体缺省进入更多，仅计划任务贡献保留 primary（order=20，平台插件入口位置为50），贡献自己的导航标题改为“自动化”。主导航顺序为新建/自动化/插件/搜索/更多；平台代码无插件身份分支。更多由 antd Dropdown + Menu 承载图标、标题、当前选择与点击关闭，替换手绘 Popover 菜单并删除失去消费者的旧样式文件。
2. **插件集合分段**：原实现从所有 primary route 生成分段，将侧栏位置误当成资源成员资格。新增 route 声明 `collectionPlacement: resources`，契约严格限制只用于 route；只有技能目录声明加入。清单解析→宿主目录原样投影→App DTO→WorkspaceRoutes→CollectionShell 全链消费。平台集合固定项“插件”加上已启用的声明成员，目前即“插件 | 技能”。停用或移除贡献后分段撤下。
3. **设置壳**：增加贡献的 `settingsOrder` 与平台注册页的 `order`，同组共同排序，缺省位置排在显式位置之后。顺序现在为偏好（通用、外观、个性化）→模型（来源、模型组、辅助模型）→工具与数据（快捷键、内置工具、权限、存储、已归档、记忆、导入、工作区、自动操作、状态浮窗；语音配置保留在后）→用量与支持→连接与扩展。远程连接、共享任务与扩展设置靠后。外观、记忆的分组/顺序由各自清单拥有，平台不匹配贡献名称或身份。
4. **图标**：工作区使用文件夹、自动操作使用循环箭头、诊断使用听诊器；补齐语义图标 brain、microphone、messages-square、sparkle 的映射，避免这些声明落到通用拼图。通用保留滑杆；实际设置项各用贴切图标。
5. **边界修复**：贡献的新标题触发两处既有平台文本命中。App DESIGN 改写为“按清单控制主导航与更多入口”的机制说明；核心 catalog 的缩进续行测试改为中性多行描述夹具，仍断言完整续行。未修改词表、豁免或边界守卫。原有产品位置测试按新位置作精确断言，未放宽声明完整性与插件边界检查。

### 公共接口与 R1b 接入方法

- `PluginSurfaceDeclaration.collectionPlacement?: 'resources'`：只允许 route；与 navPlacement 独立，不要求 order，不代表侧栏一级。宿主目录与 App DTO 保留该字段。
- `PluginSurfaceDeclaration.settingsOrder?: number`：只允许 pane 设置，非负安全整数；与所属 `settingsGroup` 一起决定插入位置。不允许写在插件详情设置或其他槽。
- `SettingsPageRegistration.order?: number`：平台注册页在所属组内的位置；本机的 support/connections 分组是平台页面分组，不扩展插件 settingsGroup 的闭集。
- `navigation.targets` 增加 `targets.resources`，是不透明的资源集合入口句柄；`navigation.open` 按现有公开契约消费该句柄。没有新增 RPC 能力、权限或存储字段。
- **给 R1b**：插件页已接入资源成员声明。资源贡献页需要显示同一条顶部分段时，复用 `@topos/ui/v6.js` 的 `CollectionShell.segments`：当前项使用贡献自己的 surface id/title；“插件”项使用 `navigation.targets` 返回的 resources 句柄，并经 `navigation.open` 返回。不要 import App 内部 helper，不从侧栏 primary 表推导集合成员。现有客户端可按如下方式打开集合：

```ts
const { targets } = (await client.call('navigation.targets')) as {
  targets: Readonly<Record<string, string>>;
};
const handle = targets.resources;
if (handle !== undefined) {
  await client.call('navigation.open', { handle });
}
```

`CollectionShell` 的属性名为 `segments`（label/value/items/onChange），不是 modes。R1b 可在自己的项上保持当前选择，仅在用户选择“插件”时调用上面的公开入口；缺少句柄时不显示无效动作。

### 验证记录

- 修复前新增契约测试：资源集合成员、设置顺序各1条因未知字段失败；修复后相关契约26例通过，含错误槽位、非法排序值与原有导航限制。
- App：`pnpm --filter @topos/app exec vitest run test/app/composition/navigation-placement.test.tsx test/app/composition/settings-registration.test.tsx test/app/composition/settings-contribution-navigation.test.tsx test/app/composition/plugin-config-navigation.test.tsx test/app/composition/effective-appearance.test.tsx`，5文件14例通过。新测试覆盖真实侧栏菜单跳转/关闭、DTO字段投影、资源成员停用撤下、公开资源返回句柄与同组跨贡献排序；不断言文案或颜色。
- 契约：`pnpm --filter @topos/plugin-contract exec vitest run test/route-nav-placement.test.ts test/settings-pane-surface.test.ts test/plugin-settings-placement.test.ts`，3文件26例通过。已执行该包 build，使依赖 dist 的宿主能读取新增声明。
- 发行与边界：`pnpm --filter @topos/plugin-acceptance exec vitest run test/package/primary-navigation-orders.test.ts test/package/bundled-config-surfaces.test.ts test/package/bundled-manifest-contract.test.ts test/package/platform-plugin-ownership.test.ts test/package/platform-neutral-vocabulary.test.ts test/package/plugin-cross-package-boundary.test.ts`，6文件57例通过。
- 相关 owner 用例：skill 的 `test/package/standalone-surface.test.ts` 3例、memory 的 `test/package/settings-surface-manifest.test.ts` 3例、artifact 的 `test/package-manifest.test.ts` 3例、automation 的 `test/plugin-entry.test.ts test/package/browser-safe-entry.test.ts` 3例、app-theme 的 `test/plugin-entry.test.ts` 1例，均通过。memory 的既有 Vitest 配置重复别名 warning 未扩展修改。
- 中性夹具：`pnpm --filter @topos/core exec vitest run test/composition/catalog.test.ts`，10例通过。以上受影响用例合计120例，不含重复运行。
- 受影响13包的 typecheck/lint 通过：app、plugin-contract、plugin-acceptance、core，以及 connector-github、plugin-app-theme、plugin-artifact、plugin-automation、plugin-calendar、plugin-memory、plugin-skill、plugin-team、plugin-voice-input。只跑上述相关 Vitest，未跑全仓测试。
- 变异1：资源成员判据故意改回 primary，导航接线3例中1例失败；变异2：删除设置排序，另1例失败；均逐字节还原，还原后3例通过。日志 `/tmp/r2a-resources-mutation.log`、`/tmp/r2a-settings-mutation.log`。
- Impeccable 对本轮导航控件与图标的机械扫描返回空列表，无命中。`node ./node_modules/@fantasticit/sumi/dist/bin.js run check` 已 PASS（delta，`r20261127041126961-f45a08`）；只有受保护路径 info，无阻断项。未重新截图；亮暗、窄窗菜单锚定/键盘路径和原生窗口仍由指挥实机复核。

### R2 集合壳接口续补（R1b，用户明确授权）

R1b 已在原有声明式资源分段之外补齐共用 `CollectionShell.headingPresentation`、`headingCount`、`searchPresentation`、`tabActions` 和 `empty.icons`。用法与兼容规则见 [S1 接口补充](s1-interfaces.md#r2-集合页头补充接口r1b2026-11-26)。搜索展开、组合输入、Esc、详情返回焦点由共用件处理；各贡献继续拥有查询、范围、排序及实际数据。

页面去重新增显式 `headingOwner: surface` 的 route + page 声明，链路为清单解析→宿主目录→App DTO→当前路由→WorkspaceHeader。旧路由缺省行为不变，配置子页与离线提示保留；不按贡献 id 或标题判断。实施和主干边界核验结果见 [R1b 回执](r1-b.md)。此前 R1b 所列共用接口阻塞由本次续补替代，不再需要 R1a 另做一套接口。
