# 前端主题适配规范（亮色 / 暗色）

> 本文件是主题适配的原则。**唯一的颜色定义入口必须集中在一处**，本仓即 `packages/topos-app/src/shared/theme/`（token 入口为其中的 `tokens.css`）。

## 0. 一句话

> **禁止向组件（`.tsx` / `.css` / `.less`）写入未经主题判断的颜色字面量。** 亮色硬编码会让暗色模式出现「白板嵌在暗壳里」，反之亦然。颜色只能来自集中的主题定义（设计系统 token 或语义化 CSS 变量）。

## 1. 何时必须适配

任何会被用户看到的 UI，都必须在亮色和暗色两种模式下都正确呈现：

| 类别                                           | 是否必须                          |
| ---------------------------------------------- | --------------------------------- |
| 业务页面（路由、视图、Modal、Drawer、Popover） | ✅ 必须                           |
| 通用组件（按钮、表单、卡片、列表、空态）       | ✅ 必须                           |
| 自定义画布 / 渲染层（Canvas / WebGL）          | ✅ 必须                           |
| 错误页 / 加载占位 / 空状态                     | ✅ 必须                           |
| 仅开发期可见的 debug overlay                   | ⚠️ 推荐，至少不能与背景同色看不见 |
| 纯逻辑 / hook / service                        | ❌ 不涉及                         |

> 若某个子应用明确只跑单一主题，可在该子应用范围内豁免，但需显式声明，不能默认。

## 2. 三种适配方式（按优先级，能用上一级就不用下一级）

前提：项目应有**一处集中的主题机制**——一张语义化 token 表（亮 / 暗各一套），切换主题时把这些 token 同步给组件库、并写入 `:root` 的 CSS 变量。下面三种方式都是消费这份集中定义，而不是各写各的。

### 方式 A · 组件库的主题 Provider（默认，零代码）

只用组件库自带组件（如 Ant Design 的 `Button` / `Modal` / `Input` / `Table` …）时，**不需要写任何颜色代码**——把亮 / 暗 token 灌进组件库的主题 Provider（如 `ConfigProvider`），组件会自动响应主题切换。

```tsx
// ✅ 正确：组件库组件自动跟随主题
<Modal open={open} title="新建">
  <Button type="primary">确认</Button>
</Modal>

// ❌ 错误：给组件库组件强行套硬编码色，等于绕过 Provider
<Modal styles={{ content: { background: '#ffffff' } }} />
```

### 方式 B · 语义化 CSS 变量（自定义样式首选）

非组件库的自定义 `.css` / `.less`，**必须**用集中暴露的语义化 CSS 变量。切主题时由主题机制重写 `:root` 上的变量，组件无需订阅。

变量按**语义**命名（而非具体色值），推荐这套语义层级（具体变量名以项目约定为准，但务必语义对齐）：

| 语义                                | 用途                        |
| ----------------------------------- | --------------------------- |
| 容器背景                            | 卡片 / Modal 内部主体背景   |
| 布局背景                            | 外层页面 / 侧栏背景         |
| 浮层背景                            | Popover / Dropdown 面板     |
| 弱填充 / 极弱填充                   | hover 底、占位块、缩略图底  |
| 主边框 / 次边框                     | 输入框 / 卡片主边框、分隔线 |
| 主文字 / 次文字 / 弱文字 / disabled | 文字四级灰阶                |
| 主色 / 主色弱底 / 主色弱底 hover    | 链接、选中态、active 项底   |

```css
/* ✅ 正确 */
.card {
  background: var(--color-bg);
  border: 1px solid var(--color-border-secondary);
  color: var(--color-text);
}
.card:hover {
  background: var(--color-fill-tertiary);
}

/* ❌ 错误：暗色模式下亮瞎眼 / 黑底黑字 / 边框看不见 */
.card {
  background: #ffffff;
  border: 1px solid #e7e9ee;
  color: #1f2329;
}
```

> 缺语义变量怎么办？**在集中的主题机制里追加映射（接到设计系统 token）**，绝不在 `.css` 里写 fallback 硬编码。

### 方式 C · 运行时 `isDark` 三元（仅在不可避免时）

只有当 ① 颜色需随**运行时业务状态**联动，且 ② CSS 变量无法表达（如要把字面量传给 Canvas drawImage、或非 React 第三方库的 config object）时，才允许用主题 hook 暴露的 `isDark` 写三元。

```tsx
// ✅ 合理：要把字面量传给渲染引擎 / 第三方库 config
const { isDark } = useTheme();
renderEngine.setConfig({ backgroundColor: isDark ? darkBg : lightBg });

// ❌ 不合理：普通 div 用三元 + inline style，应走方式 B（CSS 变量）
return <div style={{ background: isDark ? darkBg : lightBg }} />;
```

## 3. 决策树

```
你在写什么？
├── 组件库组件（Button / Modal / Input / …）
│   └── ✅ 方式 A — 什么都不做，主题 Provider 已搞定
├── 自定义 .tsx + .css 组件
│   ├── 颜色与运行时业务状态无关 → ✅ 方式 B（CSS 变量；缺变量先扩主题机制）
│   └── 颜色随业务状态变 / 要传给非 React 库 → ✅ 方式 C（isDark 三元）
└── 后端 / 服务层 / 不可见 UI
    └── ❌ 不涉及主题
```

## 4. 把硬编码迁到 token：按语义对齐，不按色值靠近

迁移旧硬编码时，问的不是「哪个 token 色值最接近」，而是「这块在界面里**是什么语义角色**」——容器背景、分隔线、次要文字、主色弱底……然后映射到对应语义变量 / token。色值会随主题变，语义不变。

## 4.1 同一工作纸只绘制一次

页面、对话区及其并排工作区如果属于同一个连续工作面，背景只能由它们最近的共同祖先绘制一次。子列、滚动区、标签正文和侧栏外壳必须保持透明；需要独立层次的卡片、输入框、选中态和浮层才使用各自的语义表面。

- ❌ 子列复制祖先的布局背景或 `--workspace-surface`。普通主题下看似同色，图片主题下会截断壁纸，半透明主题下会让浓度重复相乘。
- ✅ 外壳使用 `transparent`；确实属于内容表面的局部区域使用统一内容层 token，并保证该 token 在图片主题下解析为透明。
- ✅ 改动工作区背景层级时，必须在真浏览器中打开对应区域，分别检查默认主题和图片主题的计算样式；图片主题下外壳不得出现第二层不透明背景。
- ✅ 动态加入的标签也属于这次检查范围。至少覆盖其内容根节点以及加载、失败、空态等整面状态层；不能只验证公共外壳。新增或修改动态标签时，真浏览器回归必须实际挂载该标签并读取计算背景。

浮层默认不适用这条规则。Popover、Dropdown、Modal 和命令面板覆盖在正文之上，必须使用实色浮层 token，避免背景文字透入。输入坞在图片主题下有一项明确的例外：局部半透明衬底配合背景模糊，让壁纸可辨且压低下方正文细节；普通主题及系统要求提高对比度、降低透明度时恢复实底。裁决与验收见 `openspec/changes/topos-composer-wallpaper-material/`。

## 5. 强制规则

1. ❌ **禁止**在组件样式里新增不在集中主题定义中的颜色字面量（hex / rgb / rgba / hsl）。
2. ❌ **禁止**给组件库组件用 `style` / `styles` 覆盖 Provider 已配置的 token。
3. ❌ **禁止**在普通组件里用 `isDark ? a : b` 写 inline style——这种场景走 CSS 变量。
4. ❌ **禁止**在集中主题定义之外另搞一套主题色板。
5. ✅ **必须**：需要的语义在现有变量集合里没有时，去集中主题机制里追加映射，而不是在样式文件里写 fallback。
6. ✅ **必须**：改样式的 PR 在 review 时跑过第 6 节的 grep 黑名单。
7. ❌ **禁止**给 antd `Button` 写 `border: 0`。antd 6 在 hover 时用 `border:` shorthand 把 `--ant-btn-border-width` 加回来，盒模型会抖 1px。覆盖只改 `background` / `color`，边框宽度留给 `packages/topos-app/src/shared/theme/antd-button.css`。

## 6. 验收 grep 黑名单（改样式的 PR 必跑）

```bash
# 6.1 新增/修改的 .tsx / .css / .less 不应出现颜色字面量（排除集中主题定义目录）
git diff <base>..HEAD -- '*.tsx' '*.css' '*.less' ':!packages/topos-app/src/shared/theme/' \
  | grep -E '^\+' \
  | grep -E '#[0-9a-fA-F]{3,8}\b'
# 期望：0 行命中

# 6.2 普通组件不应 import 主题 hook 后 inline style 拼颜色
git diff <base>..HEAD -- '*.tsx' \
  | grep -E '^\+' \
  | grep -E 'isDark\s*\?\s*[\x27"]#'
# 期望：仅在 Canvas / 渲染层 / 顶层 Layout 等白名单文件命中，其余 0
```

> 把 `<base>` 换成对比基线（如 `main`）。类型检查 + 单测全绿 ≠ 主题适配生效，这两条 grep 是独立的验收门槛。

## 7. 反模式（务必避开）

最常见的事故：组件库部分（Modal 容器 / Input / Button）已被 Provider 正确切到暗色，但中间的**自定义 div 仍硬编码亮色**，视觉上像「贴错图层」——白板嵌在暗壳里，hover 底、卡片边框、文字主色全部与暗色不匹配。根因都是「方式 B 该用 CSS 变量却写了 inline 硬编码」。

每次新增带样式的组件，把这句当 checklist：**写每一个颜色前先问——这个 hex 对应哪个语义 token？**

## 8. 与其它规范的关系

- 本规范是 `coding-standards.md` 在「前端样式」领域的子规范；文件命名 / 测试位置仍按 `coding-standards.md`。
- 主题适配属于「重构」型工作，退役旧硬编码同样要遵守 `tdd-workflow.md` 的 Wire 阶段（接入 + 退役旧路径）。
