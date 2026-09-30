# PPTX 原生预览设计

## 架构裁决

### D1 · core 不认识 PPTX

`preview.seam` 已经是格式外置的接缝，保持不变。宿主新增的 PPTX 直通提供方只负责：

1. 判断 PPTX 媒体类型或 `.pptx` 文件名；
2. 把原件 locator 作为 `resource` 返回；
3. 标明正确的 PPTX 媒体类型。

该提供方登记在 LibreOffice 提供方之前，因此 PPTX 返回原件；DOC/DOCX/XLS/XLSX/PPT
仍沿用 LibreOffice → PDF。没有任何提供方时仍走既有降级形态。

真实入库链路还有一层容器识别：PPTX 属于 OOXML，本身是 ZIP 容器。收录侧此前没有登记
`.pptx`，因此文件名推断落空后会被 ZIP 魔数登记为 `application/zip`；界面随后按“明确的
二进制类型不由文件名翻案”降级，阅读器根本没有挂载。修复分为同一根因的两道边界：

1. `@topos/plugin-artifact` 从文件名直接登记标准 PPTX MIME，并归为文档；
2. 对已经落库的旧数据，仅当 `application/zip` 与 `.pptx` 同时成立时进入 PPTX 预览，
   并在建立 Blob 时校正为标准 PPTX MIME。普通 ZIP 和其它错配后缀仍然降级。

### D2 · SDK 是固定制品，不是跨仓源码依赖

从 `/Users/custw/Documents/code/nslide` 的当前提交构建 `@nslide/sdk` 与
`@nslide/sdk-react`，用它自己的发布流程生成两个 `.tgz`。制品归档到
`vendor/nslide/`，Topos 的依赖只引用仓内相对路径。设计记录源提交、包版本与 SHA-256，
使制品可追溯、可复验，也避免开发机目录成为构建前提。

- nslide 源提交：`1a97d32221cf081155b97e18f511e154c6f1e686`
- `nslide-sdk-0.1.0.tgz`：`02df1ad8a0ef44ace7dea5ad93cc71d5d8eff7d7e1e52e908cd96041d40ff040`
- `nslide-sdk-react-0.1.0-topos.2.tgz`：`d8fef339e3ac91e45cfbb85de895cc69934fcdc6fd2066120fb1ad6bf589dfd6`
- `nslide-sdk-react-0.1.0-topos.7.tgz`：`6b86e34237f2abd23da0dff297593efbd7a5ba9bebfd9405cd47e3cbe16b190b`

上游 `sdk-react` 制品内部包含 `dist/style.css`，但 `exports` 尚未暴露 CSS 子路径。
`topos.2` 在发布清单中增加 `./style.css` → `./dist/style.css`，应用只通过包的公开入口动态
导入，不跨包读取 `vendor/`。没有复制或手改第三方 CSS。

`topos.7` 在同一源提交上应用仓内 `vendor/nslide/embedded-player-fullscreen.patch`：嵌入模式
继续禁止挂载后自动全屏，但放映层增加由用户手势触发的全屏切换。按钮使用 SDK 既有 SVG
图标、32×32 命中区与动态进入/退出名称。发布构建关闭会泄漏本机绝对路径的 JS sourcemap；
补丁、固定工具版本、重建步骤与制品一起入库，避免二进制 tarball 成为不可审计的下游分叉。

上游 Vite 库构建的缺省 `base` 会把 Worker 固化为 `/assets/...`，消费方构建时因此错误地去
宿主 `public/` 查找文件。下游制品只改变发布构建参数：ESM 与 CommonJS 两次构建均使用
`--base=./`，使 Worker 指向 tarball 内的 `dist/assets/`；SDK 源码没有下游改写。制品测试同时
约束“样式由公开子路径导出”“Worker 引用为相对路径”和“目标文件确实入包”。复现命令与
哈希见 `vendor/nslide/README.md`。

### D3 · 浏览器内只读渲染

界面拿到 base64 原件后建立短生命周期 Blob URL，交给 `createSlidePreview`。组件卸载或
内容替换时同时销毁 SDK 实例、撤销 Blob URL，并用 `AbortController` 取消仍在进行的导入。
SDK 阅读器挂在既有预览正文区内，不提供 Topos 侧的编辑或保存入口。

SDK 是重依赖，PPTX 组件与包均按需动态导入；打开其它格式时不进入首屏 chunk。

### D4 · 状态只有一处判定

预览组件维护三种可见状态：`loading | ready | failed`，并用独立的卸载标志阻止迟到回调写回。
加载时显示稳定骨架；成功后只显示一份内容；失败时显示“发生了什么 · 为什么 · 下一步做
什么”，并保留标题栏的下载原件操作。错误正文不复述第三方异常。

## UX 初稿

### v2 · 无内边距、稳定展开与全屏（2026-09-30，已实现）

用户实测暴露的是同一块预览在两个宿主表面上的三条边界，而不是 PPTX 解析问题：

1. 资料库正文区与对话卡正文区各自再加了一层内边距，SDK 已有的工作面因此被缩进两次；
2. 对话卡用 `grid-template-rows: 0fr → 1fr` 在 240ms 内连续改变富预览高度，任务流的
   `ResizeObserver` 同时逐帧重测并校正滚动位置，形成整页抖动；
3. HTML iframe 没有被委派 Fullscreen 权限，而 nslide 把 `embedded` 模式明确定义为禁用
   全屏，桌面 WebView 已开启的 `fullScreenEnabled` 因此没有调用者。

v2 的裁决是：HTML/PPTX 工作面从标题分隔线起无额外内边距地占满容器；对话区的两种富
预览展开时直接切换到固定视口，不参与高度补间；HTML 只委派 `fullscreen` 权限且继续保留
不透明来源脚本沙箱；PPTX 阅读器保留嵌入布局，但放映层提供由用户手势触发的全屏切换。
退出全屏回到原来的侧栏或对话卡，不另开重复内容。

运动规则：普通文本和图片仍沿用既有 240ms 展开；HTML/PPTX 无展开补间，加载态与就绪态
共用同一尺寸。减少动态效果档与缺省档一致，不额外制造淡入。全屏切换交给浏览器/桌面
系统，不叠加自定义缩放动画。

- 设计源：`assets/pptx-preview-v2.html`
- 亮色：`assets/pptx-preview-v2-light.png`
- 暗色：`assets/pptx-preview-v2-dark.png`

![文档预览稳定性亮色初稿](assets/pptx-preview-v2-light.png)

![文档预览稳定性暗色初稿](assets/pptx-preview-v2-dark.png)

初稿采用既有资料库“表格 + 可拖拽右栏”，不新增页面或模态框。右栏被拖宽到 640px 时，
16:9 页面成为视觉主体；上方仍是文件身份和现有动作。SDK 自己的阅读工具条只承载页码、
上一页、下一页和放映，不重复文件名与下载操作。

实现对照有两项有意偏差：初稿用 310px 表达“固定而非补间”的内嵌视口，真实任务卡采用
420px，以保证 16:9 页面和 SDK 工具栏在既有对话宽度下仍可操作；初稿把全屏动作画在阅读
工具条，最终入口收进“放映 → 从头演示”后的放映 HUD，避免阅读态同时出现两个放映入口。
HUD 按钮使用 SVG 图标、32×32 命中区、可见键盘焦点，并按状态切换“进入全屏”/“退出全屏”
名称。退出后返回同一预览，不创建重复内容。

- 就绪：页面居中，周围为中性工作面；控制条紧贴页面下方。
- 加载：保持与最终页面相同的 16:9 占位，避免布局跳动，并显示导入阶段。
- 失败：同一位置显示三段式说明；标题栏下载仍可用。
- 窄栏：沿用现有预览栏的 300px 最小宽度；SDK 在此边界内自适应，用户仍可拖宽阅读。
- 暗色：复用真实主题 token；演示文稿内容不被主题重新着色。
- 减少动态效果：不使用入场动画；切页交给 SDK 的静态切换。

初稿文件与截图：

- `assets/pptx-preview-v1.html`
- `assets/pptx-preview-v1-light.png`
- `assets/pptx-preview-v1-dark.png`

![PPTX 预览亮色初稿](assets/pptx-preview-v1-light.png)

![PPTX 预览暗色初稿](assets/pptx-preview-v1-dark.png)

实现后用 nslide 的真实 smoke PPTX、真实 SDK 和 Chromium 跑通亮暗两档；两张实现验收图
均在阅读态 canvas 已检出至少两种像素颜色后截取，用于证明亮暗主题下实际幻灯片均已绘制。
全屏入口位于放映 HUD，由后续浏览器步骤验证用户手势触发、动态名称与退出路径。暗色只
改变阅读器工作面与控件，幻灯片画布及其内容保持原样：

![PPTX 预览亮色验收](assets/pptx-preview-qa-light.png)

![PPTX 预览暗色验收](assets/pptx-preview-qa-dark.png)

## 数据流

```text
资料库行
  → library.retrieve
  → preview.seam
  → pptx-direct@1（原件 resource）
  → base64 PPTX
  → Blob URL
  → @nslide/sdk-react（按需加载）
  → 只读阅读视图
```

## 验证

- 宿主：PPTX 直通、提供方顺序、其它 Office 格式回归、无提供方降级。
- 界面：模式识别、SDK 生命周期、成功/失败/卸载、Blob URL 回收、动态导入边界。
- 构建：两份 tarball 哈希、Topos 离线安装、app typecheck/build。
- 视觉：亮暗两档、资料库右栏宽窄状态、减少动态效果。

变异检验记录：

- 把官方 PPTX MIME 映射改回降级模式，模型测试出现 1 条失败（其余 11 条通过），还原后转绿。
- 把直通提供方移到 LibreOffice 之后，宿主接线测试 2/2 失败，还原后转绿。
- 删除 SDK 的 `./style.css` 导出，制品契约测试 1/18 失败；恢复 `topos.2` 导出后 18/18 通过。
- 删除 `.pptx` 的媒体类型登记后，收录侧用例准确失败；删除 ZIP 容器兼容后，预览模式用例
  准确失败。两处还原后，真实 Chromium 以 `application/zip` 导入同一份 PPTX 并画出页面。
- 删除 HTML iframe 的 Fullscreen 委派后，权限用例准确失败；恢复富预览的高度补间后，连续
  30 帧高度波动达到 289.875px；删除 PPTX 零内边距规则后，工作面边界用例准确失败。
- 换回没有嵌入放映全屏按钮的 `topos.2` 制品后，亮暗两条真实 SDK 用例均准确失败；应用
  `embedded-player-fullscreen.patch` 并换用 `topos.7` 后恢复通过。
