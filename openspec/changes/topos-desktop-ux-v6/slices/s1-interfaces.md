# S1a 公共接口

2026-11-26。以下为供 S2–S9 接入的基础接口。S1b 统一汇聚模块与宿主注册，本片不接管具体能力的数据、RPC、持久化或媒体生命周期。平台保持领域无关。

## 1. 主题与字体

应用样式引入 `@/shared/theme/tokens.css`；隔离界面继续使用 `@topos/ui/shared/theme/tokens.css`，不要复制 token 表。旧 token 的 v6 角色见 [s1-token-map.md](s1-token-map.md)。

- `@/shared/theme/appearance.js`：`applyAppearance(root, appearance, scheme?, preference?): void`，保留用户字体/字号/主题覆盖、主题切换清理和首帧接口。
- `@/shared/theme/brand-fonts.js`：`installBrandFonts(): void`，幂等，随 applyAppearance 调用；离线字体加载失败回退系统字体，不影响启动。
- `@topos/ui/shared/theme/theme.js`：`Surface` 增加可选 `solidCard?: string`。内置与自定义主题均提供不透明的稳定表面，antd 浮层消费它；原有 `card` 仍表示内容面，兼容已有调用。

不要把 `--font` 改成品牌专属字体名；字标使用转曲图像，正文通过 token 允许用户覆盖。资源、许可、字体覆盖与 SHA-256 见 [s1-brand-assets.md](s1-brand-assets.md)。

## 2. 设置模块注册（平台页面）

同包导入 `@/app/composition/settings-registry.js`：

```tsx
interface SettingsPageRegistration {
  id: SettingsPane; // 小写字母开头，仅字母、数字与连字符；不能占用隔离页面命名空间
  title: string;
  description: string;
  icon?: ReactNode;
  group: SettingsGroupId;
  keywords?: readonly string[];
  component: ComponentType<SettingsPageContext>;
}
interface SettingsPageContext {
  tab: SettingsPane;
  section: string | undefined;
  visible: boolean; // 隐藏保留页为 false，可用于暂停订阅或进入时刷新
  navigate(tab: SettingsPane, section?: string): void;
  setDirty(dirty: boolean): void;
}
```

分组闭集为 `work-mode | preferences | model | data-security | archived`，沿用现有契约，不另造按具体能力命名的组。

```tsx
import { defineSettingsPages } from '@/app/composition/settings-registry.js';
import { SettingsGroup, SettingsRow, Switch } from '@topos/ui/v6.js';

function OptionsPage({ setDirty }: SettingsPageContext) {
  return (
    <SettingsGroup id="notifications" title="通知">
      <SettingsRow title="任务通知" description="仅在需要处理时提醒。">
        <Switch onChange={() => setDirty(true)} />
      </SettingsRow>
    </SettingsGroup>
  );
}
export const settingsPages = defineSettingsPages([
  {
    id: 'options',
    title: '选项',
    description: '管理本机选项',
    group: 'preferences',
    keywords: ['通知'],
    component: OptionsPage,
  },
]);
```

模块只导出数组，不在 import 时操作全局注册表。`defineSettingsPages(...arrays)` 拒绝重复 id 与非法 id。组合层通过 `SettingsPagesProvider pages={...}` 包裹应用，或给 `AppSettings.pages` 传入数组；后者用于显式覆盖当前宿主装配。

`mergeSettingsPages` 在汇聚前合并统一占位，实页同 id 替换占位：`usage`、`usage-history`、`channels`、`task-island`、`task-import`、`remote`、`shared`、`auto-actions`、`storage`、`about`。统一 `SettingsUnavailable` 不展示样本数据。S1b 汇聚时移除剩余占位，不能把占位认定为能力已完成。

**插件页面仍通过 manifest 的公开 settings surface 声明。** 插件不得导入 app 的注册模块；S1b 根据各 owner 交付的公开贡献接入，保留原 `RetainedSettingsSurfaces`、工作区身份、失活卸载和同组回退。平台页注册是同包模块接缝，不是新的插件协议。

定位入口：

```tsx
dispatch({ type: 'open-settings', pane: 'options', section: 'notifications' });
```

`AppState.settingsSection` 和 `AppSettings.initialSection` 接通 section；`SettingsGroup.id` 写为 `data-settings-section` 并支持聚焦。section 只在当前页查找，不作为路径或跳转 URL。

注册组件应保持稳定身份；运行端口由所属模块的 Provider/公开上下文注入，不要每帧创建新的 component 函数。`visible` 表达当前页是否可见，供模块暂停轮询和进入时刷新。

脏草稿：首次编辑调用 `setDirty(true)`，保存成功调用 `setDirty(false)`。跨页或返回时提示，允许保留草稿离开；访问过的页面保持挂载并以 hidden/inert 退出交互。保留范围是当前窗口，不承诺崩溃恢复或跨工作区持久化。需要作用域隔离的页面由 owner 对草稿键加入其公开作用域身份。组件输入与 API 错误由 owner 管理。

## 3. 设置壳

`@/app/composition/SettingsShell.js` 导出 `SettingsShell`/`SettingsShellProps`。组合层通常直接使用已接线的 `AppSettings`。壳接收 `open/tab/section/nav/pages/onPick/onClose/renderPage/retained` 以及可选 `notice/actions`。

固定搜索覆盖标题、描述和关键词；左导航与内容分别滚动，640px 以下横向导航。返回保存当前栏目滚动位置；新页面立即挂载，旧页面保持输入。底层工作区由 `AppShell.settingsOpen` 设为 inert；原生窗口控件仍由既有标题栏承担。

## 4. 通用集合壳

公开导入 `@topos/ui/v6.js`，也可从 `@topos/ui/shared/ui/CollectionShell.js` 导入。

```tsx
interface CollectionFilter {
  label: string;
  value: string;
  items: readonly { id: string; label: ReactNode; count?: number; disabled?: boolean }[];
  onChange(value: string): void;
}
// CollectionShellProps 的必填字段
// title, query, onQuery, status, children
// 可选：description/segments/tabs/categories/actions/layout/empty/error/detail
```

```tsx
<CollectionShell
  title="资源"
  query={query}
  onQuery={setQuery}
  segments={modeFilter}
  tabs={scopeFilter}
  categories={categoryFilter}
  status={loadState}
  layout="cards"
  actions={actions}
  empty={{ title: '暂无资源', action: createAction }}
  error={{ message: loadError, retry: reload }}
  detail={
    detail === undefined ? undefined : { content: detail, onBack: () => setDetail(undefined) }
  }
>
  {entries.map((entry) => renderEntry(entry))}
</CollectionShell>
```

`status` 为 `ready | loading | empty | error | no-results`，不要把网络失败当空列表。`layout` 为 `cards | rows`。计数和条目由贡献者提供，壳不推断能力或枚举具体插件；筛选、异步取消及数据作用域由 owner 保持。无结果时“清除搜索”只清 query，其他筛选仍由相应控件可见地复位。

`detail` 为 `{ content: ReactNode; onBack(): void }`，内容与返回动作成对提供。进入详情时列表保持挂载但隐藏，详情提供返回按钮。返回恢复列表节点、输入、滚动与原焦点。owner 不应为每次切详情改变壳的 React key，否则会主动丢失保留状态。已有目录组合处 `PluginCatalogPane` 是真实消费者。

## 5. 控件与浮层

统一公开入口 `@topos/ui/v6.js`。这些组件不全局覆盖 antd 内部 DOM。

| 接口                    | 签名/用途                                                                                                                           |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `ActionButton`          | 原 Button props + `emphasis?: primary/secondary/tool/icon`；加载、禁用、danger、shape 保留；图标按钮必须传 aria-label               |
| `ChoiceStrip`           | `label/items/value/onChange/kind?`；kind 为 segment/tabs/filter；支持左右、Home、End 与禁用跳过；tabs 为 roving focus               |
| `TextField`             | 原生 input props + label/error；自动关联标签、错误和 aria-invalid                                                                   |
| `SearchField`           | 原生 input props + label；固定搜索图标与 type=search                                                                                |
| `TextAreaField`         | 原生 textarea props + label/error；错误保留输入                                                                                     |
| `SettingsGroup`         | title/description?/id?/children；组标题在容器外，id 用于 section 定位                                                               |
| `SettingsRow`           | title/description?/htmlFor?/children；左说明右操作，窄窗可换行                                                                      |
| `Switch/Checkbox/Input` | 继续复用 illustrated/controls 的公开组件与用户主题选择                                                                              |
| `RangeField`            | label/value/min/max/step?/onChange/disabled?；滑杆及实时数值，不自行保存                                                            |
| `SelectField`           | 原生 select props + label；options 由 children 提供                                                                                 |
| `AnchoredMenu`          | Dropdown props，固定 click 触发与 autoFocus；继承锚点、菜单键盘行为                                                                 |
| `Tooltip`               | Tooltip props，默认 hover + focus；不得以 tooltip 隐藏唯一关键说明                                                                  |
| `OwnedPopconfirm`       | 复用既有所有者确认机制                                                                                                              |
| `SelectionDialog`       | open/title/onClose/query/onQuery/children/footer?；搜索固定、列表滚动、底部固定                                                     |
| `EditorDialog`          | open/title/onClose/onSubmit/children/submitLabel?/disabled?/danger?；Promise 成功后关闭，失败留输入和重试，提交中禁止关闭和重复动作 |
| `DangerConfirmation`    | open/title/onClose/onConfirm/confirmLabel/children；危险按钮与明确影响范围由调用方提供                                              |

异步表单值由页面拥有，onSubmit 必须 await 真实保存结果；不能在请求发出时先关闭。编辑器已在设置脏草稿确认路径使用。AppOverlay 注册浮层，设置的 Esc 只在没有更上层浮层/菜单时返回；Modal 负责焦点归还，设置返回则归还原工作入口。完整原生键盘与减少透明/动态仍需真机复验。

C25 资源卡片由集合 children 提供，C26 活动行与 C27 工作面页签沿用既有 `ProcessCard`/`ProcessSteps`/`PaneTabs`，不新增第二套运行投影。

## 6. 任务壳与贡献槽

同包导入 `@/app/shell/shell-contributions.js`：

```tsx
interface ShellContributions {
  beforeTasks?: ReactNode;
  afterTasks?: ReactNode;
  footer?: ReactNode;
  titlebar?: ReactNode;
}
<ShellContributionsProvider value={{ beforeTasks: contribution, footer: footerEntry }}>
  <App {...props} />
</ShellContributionsProvider>;
```

`AppSidebar` 消费前三个槽，`AppShell` 消费 titlebar；同一贡献不要在两个槽重复显示。现有 `additionalNav` 按清单与 order 装配动态导航，不新增任何具体插件分支。S2 可扩展任务内容，但不得改变用户→工作区→会话→运行归属。

`SidebarSearch` 原位展开，只检索已加载任务的真实标题与 preview；不声称全文检索。S2 若需完整内容搜索，继续接既有宿主搜索契约。Esc/关闭清 query 并归还触发器焦点，不遮挡工作面。

## 7. 背景合成（S7）

同包导入 `@/shared/theme/background-composition.js`：

```ts
interface BackgroundCompositionInput {
  visibility?: number; // 0–100，缺省 100；无背景时 applyAppearance 传 0
  panelOpacity?: number; // 0–1，夹在 .88–1，缺省 .9
  blur?: number; // 0–20 CSS px
  reduceTransparency?: boolean;
  reduceMotion?: boolean;
  scheme?: 'light' | 'dark';
  platform?: 'macos' | 'windows' | 'linux' | 'browser';
}
resolveBackgroundComposition(input): BackgroundComposition;
applyBackgroundComposition(root: HTMLElement, input): BackgroundComposition;
```

输出为 `visibility/backgroundAlpha/panelOpacity/blur/stableOpacity/solidWindow/playMedia`。亮色背景 alpha 上限 .14、暗色 .16；stableOpacity 恒为 1。减少透明强制内容实底并隐藏背景，减少动态令 playMedia=false；Windows/Linux/browser 不请求原生透窗。输出不创建视频、不自动暂停元素、不持久化设置。

apply 写入 `--surface-veil-opacity`、`--background-visibility`、`--background-blur`、`data-background-motion`、`data-solid-window`；CSS 的实际背景合成层消费可见度与模糊。S7 管理媒体加载、封面、播放/暂停和销毁，消费 playMedia，并在偏好或媒体查询变化后重新调用。现有 applyAppearance 已接入同一入口，不另建背景真相。

系统减少透明的 CSS 媒体查询始终优先。图片来源仍经已有皮肤 hero 与安全处理；这个接口不接收任意 CSS/HTML。

## 8. 验收与交接

受影响测试、构建与检查结果见 [s1.md](s1.md)。当前沙箱禁止本地端口监听，Ego Lite 无法启动，且没有 cargo：没有产品渲染截图、Rust 编译或原生验收证据。S1b 汇聚后必须在真机验证窗口按钮/拖拽、嵌套浮层 Esc、插件缺席/卸载、亮暗/580px、托盘主题切换与字体首帧。接口实现就绪不等于这些设备条件已验收。

## R2 集合页头补充接口（R1b，2026-11-26）

用户本轮授权由 R1b 补齐最小共用接口，原有缺省行为兼容。公共入口仍为 `@topos/ui/v6.js`。

| 接口                                                                       | 含义                                                                                                                                   |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `CollectionShell.headingPresentation?: 'section' \| 'toolbar' \| 'hidden'` | 缺省 section 保留旧布局；toolbar 将唯一标题放到工具行；hidden 保留区域的可访问名称，由分段表达当前位置。                               |
| `headingCount?: number`                                                    | 工具行标题旁的真实条目数量，调用方不得同时在当前页签重复显示同一数量。                                                                 |
| `searchPresentation?: 'field' \| 'expandable'`                             | 缺省保持搜索框；expandable 默认图标，点击展开聚焦，第一次 Esc 清空、第二次收起并归还焦点；组合输入和按键连发不收起。已有查询保持可见。 |
| `tabActions?: ReactNode`                                                   | 页签右侧范围/排序等贡献控件；窄窗允许换行，不改变业务状态 owner。                                                                      |
| `empty.icons?: readonly ReactNode[]`                                       | 空态语义图标排；仍用 `empty.action` 连接真实主操作。无 icons 保留原空态图标。                                                          |

列表与详情依旧保持挂载/滚动/焦点契约。菜单、搜索、范围使用 antd；背景与颜色只消费语义 token。共用实现不枚举贡献身份、路由或领域文案。

整页路由的标题归属通过 `PluginSurfaceDeclaration.headingOwner?: 'surface'` 显式声明，仅 route + page 有效；未声明的旧路由仍由宿主提供标题。字段从清单解析、宿主目录投影、App DTO、当前路由派生接至 `WorkspaceHeader.surfaceOwnsHeading`。声明方负责其唯一页头；宿主只撤去重复标题，断连提示及配置二级页的返回/面包屑仍保留。平台自己的资源集合遵循相同归属。页头工具行保留原生拖动属性，不额外新增原生窗口控件。
