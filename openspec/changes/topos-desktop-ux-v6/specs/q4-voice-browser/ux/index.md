# Q4 gallery UX 初稿索引

版本：2026-11-27，事前初稿，待指挥审阅。原 10 张独立 HTML 已删除，本轮不改变产品页面、插件清单或真实能力行为。G35 通话不做；G44 官方服务固定未连接。

## 启动与状态

在仓库根目录执行：

```sh
pnpm --filter @topos/app dev
```

使用应用的常规 Vite 开发服（默认端口 `5173`），不再提供专用配置或插件 HTML 入口。初稿只使用自己的本地桥接夹具，不调用开发服的宿主、API、设备或真实存储。由应用内入口静态发现各 owner 模块，统一交给通用 `gallery/surface-draft-preview.html`，后者挂真实 `App`，通过嵌入式界面会话将正文放进设置、输入区浮层或任务右侧页签。平台代码没有任何 Q4 领域清单。

所有入口默认 `state=main`，有确定性的本地数据，页内标注“设计预览 · 本地样例”；样例不来自 Cindy 或原型，不进入产品包。提供 `state=empty|loading|error|disconnected` 和 `scheme=light|dark`。右下角浮动小面板可切换场景、状态和主题，不占应用布局；切状态重置为该状态的确定性夹具，切主题刷新同一路由。各页的输入、开关、添加、删除、确认、取消、页签和抽屉均只改组件内存；不请求麦克风、不捕获屏幕、不启动浏览器、不调用模型、不收发渠道消息。真实壳的 Web Storage 在此夹具中替换为内存，避免读取或改写审阅者的偏好。

## 全部入口与对照

以下地址均为完整默认主态；在末尾加 `&scheme=dark` 查看暗色，加 `&state=empty` 查看空态。

| 编号 / 初稿        | Gallery 入口                                                                                    | 功能                | 实际位置                        | Cindy 参照                                                                                                                                                              |
| ------------------ | ----------------------------------------------------------------------------------------------- | ------------------- | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q4-V1 语音设置     | [打开](/gallery/surface-draft-preview.html?entry=topos-plugin-voice-input&view=settings)        | G41；场景 24        | 设置 → 语音输入                 | settings-general-dark.png；VoiceInputSection.tsx                                                                                                                        |
| Q4-V2 听写与回填   | [打开](/gallery/surface-draft-preview.html?entry=topos-plugin-voice-input&view=dictation)       | G41/G42             | 任务输入框工具条 → 语音输入浮层 | 无专项图；VoiceInputSection.tsx、voice-input/composerShortcut.ts、ShortcutHoldPhaseController.ts                                                                        |
| Q4-V3 词典与历史   | [打开](/gallery/surface-draft-preview.html?entry=topos-plugin-voice-input&view=library)         | G42                 | 设置 → 语音输入 → 管理          | 无专项图；VoiceInputSection.tsx、VoiceInputDataStore.ts；词典/历史互斥页签                                                                                              |
| Q4-V4 浏览器设置   | [打开](/gallery/surface-draft-preview.html?entry=topos-plugin-browser-operation&view=settings)  | G54 浏览器子集      | 设置 → 浏览器操作               | 无专项图；ComputerUseSection.tsx、BrowserBackendSubsection.tsx、BrowserRealProfileSubsection.tsx                                                                        |
| Q4-V5 浏览器工作面 | [打开](/gallery/surface-draft-preview.html?entry=topos-plugin-browser-operation&view=task)      | G09/G54             | 当前任务右侧 → 浏览器操作页签   | 无专项图；web-browser/BrowserChrome.tsx（40px 工具条、28px 地址栏）、BrowserTabBody.tsx                                                                                 |
| Q4-V6 消息渠道     | [打开](/gallery/surface-draft-preview.html?entry=topos-plugin-assistant-channels&view=settings) | G43/G44；场景 141   | 设置 → 消息渠道                 | settings-im-bot-dark.png；TelegramBotSection.tsx、HookConnectionsSection.tsx                                                                                            |
| Q4-V7 渠道连接配置 | [打开](/gallery/surface-draft-preview.html?entry=topos-plugin-assistant-channels&view=detail)   | G43/G45             | 设置 → 消息渠道 → 配置          | settings-im-bot-dark.png 为目录参照；TelegramBehaviorSettings.tsx、ImDefaultSettingsSection.tsx、TelegramRemoteDevices.tsx                                              |
| Q4-V8 捕获与交接   | [打开](/gallery/surface-draft-preview.html?entry=topos-plugin-local-input&view=capture)         | G51                 | 当前任务右侧 → 截图与交接页签   | 无专项图；RegionScreenshotOverlay.tsx、input-handoff/types.ts、service.ts；快捷键图证明入口。**已移除**（2026-12-02，所属插件整包删除，gallery 入口随包消失）           |
| Q4-V9 快捷键与设备 | [打开](/gallery/surface-draft-preview.html?entry=topos-plugin-local-input&view=devices)         | G52/G42；场景 25/96 | 设置 → 快捷键与设备 → 配件抽屉  | settings-shortcuts-dark.png；KeyboardShortcutsSection.tsx、input-devices/registry.ts、previewLease.ts。**已移除**（2026-12-02，所属插件整包删除，gallery 入口随包消失） |
| Q4-V10 参考图编辑  | [打开](/gallery/surface-draft-preview.html?entry=topos-plugin-image-generation&view=edit)       | G67                 | 当前任务右侧 → 图片编辑页签     | 无专项图；ChatImageView.tsx、mediaCapabilities.ts、providerMediaRuntime.ts；沿用已对齐工作面                                                                            |

Cindy 源码根为 `/tmp/topos-cindy-ux-reference/apps/desktop/src/renderer/`；设置源码在 `components/settings/`，浏览器在 `features/right-sidebar/plugins/`，截屏在 `features/region-screenshot/`。截图根为 `<reference-root>`。无专项图的界面以对应源码和已对齐产品壳为依据，不宣称专项像素对齐。

本轮看图核对 Cindy 的 `settings-im-bot-dark.png`、`settings-shortcuts-dark.png` 和原型 024/141 的亮暗图。采用 R0/R1 中性主题与真实 antd 配置，不复用旧森林绿。导航、标题和容器来自产品；插件正文复用 `SettingsGroup`、`SettingsRow` 等产品组件，不复制设置壳。截图和参考图的 SVG 为本地文档素材，颜色属于内容，不是第二套组件主题。

## 审阅路径

- V1 → 管理 → V3；V3 切到转写历史，可删除、清空或关闭，危险动作需要确认。V2 默认在当前任务输入器上方展开，插入草稿后仍不发送。
- V4 手选程序和独立配置说明；V5 默认右栏显示本地页面和待审批动作，批准、停止、手动接管均只改变预览状态。没有嵌入外部页面。
- V6 保持官方/自配的分组；官方始终未连接。V7 从目录内联进入，含凭据替换、来源名单、新任务默认、群参与、引用。未声明的回应能力禁用，无远端假按钮。
- V8 默认给出待审阅截图，可矩形标注、撤销、查看钉图尺寸，另一个页签显示确认目标后的文本插入；钉图对话框不代表原生窗口已实现。
- V9 默认快捷键列表，修改时打开捕获组合键的对话框；配件在抽屉内显示本地映射样例，未连接态不展示假设备。
- V10 默认参考图、修改要求和独立模型；外发确认后才允许展示编辑结果样例，结果可加入预览草稿，保留原图。未连接态不能生成。

## 第一轮返工与验证（2026-11-27）

- 已逐张查看指挥提供的 `gal/q4-36`～`q4-45` 的 20 张亮暗图，并读取 `report.tsv`。原稿均为空白，不能据此宣称密度/颜色通过。
- 根因已由失败回归复现：旧桥对 `task-island.preferences.get` 返回 undefined，真实组件保存后读取 `.enabled` 崩溃。现补齐真实形状的默认偏好、状态快照、隐私可见态、背景与快捷键响应；未声明请求明确拒绝，不再返回伪成功 undefined。只修初稿数据源，没有放宽真实宿主协议。
- 入口采用 app HTML + `import.meta.glob` 静态导入 owner 模块，后续界面会话复用同一个已构建模块的 `import.meta.url`。五个模块均在 Vite 构建图中，开发服会由 app HTML 注入 React preamble；不再使用 `/@fs/` 直接打开 HTML 或额外 gallery 配置。
- 浮动审阅面板移至右下角，可临时收起；`html/body/#root` 和真实应用壳保持视口高度。内容底部留出面板操作安全空间，输入区浮层不重复留白。默认不对关闭按钮显示键盘焦点；初始焦点转到 owner 的首个可用控件，Tab 后恢复焦点反馈。快捷键编辑器初始聚焦组合键输入。
- 场景图标由 owner 元数据声明；公共图标映射补充通用地球、键盘、相机和图片符号。正文使用中文任务与工作区名称，品牌为梅莉。
- 相关回归包含真实壳缺省偏好与隐私状态，以及 10 个 owner 场景 × 亮暗的挂载、交互节点存在和销毁自查。它们不等同于浏览器像素、真实设备或完整键盘验收。
- 已使用常规 `vite.config.ts` 针对此应用内 HTML 做 production build；输出在 `/tmp/q4-gallery-review-build`，不更改产品构建产物。无缺导出或 React preamble 错误，五个 owner 均有可导入的入口导出；现存大 chunk 警告不属于本轮性能改造范围。
- 完整 typecheck/lint、构建、回归命令和 Sumi 回执见 [切片回执](../../../slices/q4-voice-browser.md) 的第一轮返工附录。
- 沙箱仍无法监听端口，因此没有新的浏览器渲染截图。指挥需从上表 10 个新入口重截 1280×800 亮暗，并核对 640/430px、右栏窄列、浮层/抽屉及键盘焦点；不能将 DOM 自查称作视觉审阅通过。

## 产品实现 B（2026-11-27）

事前设计依据为指挥第二轮已通过的 `gal2/q4-36`～`q4-45` 亮暗截图，gallery 保留，产品不引用其中组件、样例、桥接数据或预览状态。

| 初稿                    | 当前产品入口与接线                                                                | 相对初稿的偏离与原因                                                                                                                                                                                                                  |
| ----------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| V1                      | 启用语音输入后：设置 → 语音输入；真实读取就绪状态并保存识别语言                   | 录音端口仍未装配，不展示可用的录音开关、降低系统音量或提示音；模型绑定使用已有插件配置入口                                                                                                                                            |
| V2                      | 当前任务输入框工具条 → 语音输入；选择音频 → 明确同意外发 → 转写 → 审阅 → 插入草稿 | 只接已有文件转写能力；不伪造录音。开始时捕获草稿凭证，切换任务或修改草稿后拒绝误插入；不自动发送                                                                                                                                      |
| V3                      | 设置 → 语音输入 → 管理 → 词典 / 转写历史                                          | 词典可增删，但当前引擎未消费词典，已在正文说明。历史默认关闭，真实开启/关闭/清空；关闭、清空需要确认；没有逐条删除 RPC，因此不展示假删除操作                                                                                          |
| V6                      | 设置 → 插件 → 消息渠道 → 配置                                                     | 遵循既有 `settingsPlacement: plugin`，不另造导航；官方服务固定未连接，自配目录由真实安装贡献决定                                                                                                                                      |
| V7                      | 上述渠道目录 → 配置连接 / 管理连接 → 重新授权与配置                               | 设置内使用正文详情，原会话配置保留浮层；接真实凭据验证、取消、版本保存、来源名单、工作区、权限、接收/发送、投递测试/重试/删除。G45 群参与、引用等高级策略无 RPC，未添加假控件；新任务默认仅在现有助理任务设置中提供，不冒充渠道新接口 |
| V4 / V5 / V8 / V9 / V10 | 尚未落地产品入口                                                                  | 三个纯 Node owner 缺少界面运行依赖，受本轮禁止新增依赖约束阻塞；本机捕获和设备原生端口仍未装配。未将插件知识塞进平台或借用别的插件依赖                                                                                                |

正文说明使用中性 token；不新增蓝色信息提示、独立设置导航或强制动画。组件不自动聚焦关闭按钮。亮暗、≤900px、键盘与真机交接仍需指挥从真实产品入口复验，定向 DOM/构建证据不能替代视觉验收。验证与未完成项见 [产品实现回执](../../../slices/q4-voice-browser-ui.md)。

## 解除阻塞后的产品入口（2026-11-27）

指挥授权声明 lockfile 已有的界面依赖后，以下 5 张初稿已增加真实产品 surface；本节更新上一节“尚未落地”的状态。进入前，先在插件目录启用对应插件。gallery 继续作为事前设计记录，产品没有引用其样例或组件。

| 初稿 | 产品入口                           | 实际能力与设计偏离                                                                                                                                                                                                                                                                |
| ---- | ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| V4   | 设置 → 浏览器操作                  | 读取与版本化保存本机 Chromium 可执行路径；保留独立配置及五分钟授权说明。没有公开的程序文件选择端口，因此用完整路径输入代替“选择程序”，不借用目录选择器或伪造文件路径                                                                                                              |
| V5   | 当前任务 → 右侧工作面 → 浏览器操作 | 打开真实独立 Chromium、按当前任务及目标网站逐次授权、导航、读取页面、停止并关闭。显示实际页面标题/文字，不画嵌入式假网页；后退/前进、独立“接管”协议没有 RPC，不展示假操作。用户可在独立窗口手动操作                                                                               |
| V8   | 当前任务 → 右侧工作面 → 截图与交接 | 读取原生端口真实就绪状态；已接真实捕获 start/read/cancel 和图片下载，端口未装配时禁用捕获。标注、原生钉图、目标选择与图片附件回填没有可消费端口，明确不可用，不用本地样例填充审阅态。**已移除**（2026-12-02 用户裁决删除所属插件整包，见 `specs/engine/boundary.md`「收尾修正」） |
| V9   | 设置 → 快捷键与设备 → 管理配件     | 沿用设置壳，打开配件抽屉；当前原生注册、设备枚举、映射服务没有公开接线，显示未知/未连接状态，不把“无法枚举”误写为“没有物理设备”，不注册快捷键。**已移除**（2026-12-02 用户裁决删除所属插件整包；平台「键盘快捷键」页不受影响）                                                    |
| V10  | 当前任务 → 右侧工作面 → 参考图编辑 | 选择 PNG/JPEG/WebP、独立模型就绪、逐次外发确认、真实编辑请求、取消、原图/结果对比与下载新图。未连接图片附件回填，因此将初稿的“添加到草稿”替换为实际下载；不自动发送，也不覆盖参考图                                                                                               |

以上正文沿用 antd、公共设置行和中性主题 token，无蓝色信息 Alert；外层标题、设置导航、右侧页签由真实应用壳提供。新依赖仅声明仓库已有版本，锁文件由指挥统一安装。原生权限、真实浏览器、提供方和亮暗/窄窗视觉复验仍按实施回执交接。
