# Q6 UX 初稿索引

版本：Q6 D1，2026-11-26；状态：待指挥对照 Cindy 审阅。16 个主要界面，每页独立、离线、自包含。仅设计，未接产品运行端。

## 使用

直接打开 HTML；`?scheme=dark`、`?scheme=light`，默认跟随系统。`state=main|empty|loading|error` 可直达审阅状态；底部审阅工具在产品实现中不出现。主态按未连接的真实能力边界绘制，没有虚构已安装项、用量、版本与诊断编号。选择本机文件后只显示浏览器提供的真实名称、大小、类型，形成“有数据”的元数据预览，不读取正文、不传输、不冒充导入或安装成功。加载和失败选项是明确标注的布局预览。

HTML 的语义控件用于离线画稿，按 antd 36px 控件几何绘制；不是另造产品控件库。实施时必须使用现有 antd 薄封装与共享 token。主态有不可用原因，按钮不假报成功；输入/选项可键盘操作，模态用原生 dialog 锁定焦点、Esc 关闭并还焦点。

## 版式与主题

Cindy 截图 2560×1600 为 Retina 参考，逻辑窗口按 1280×800 对照，不按截图物理像素翻倍。侧栏 260px、行高 36px、阅读轨道 920px 加左右 32px、页标题 20px/500、组名 16px、行名 13px、说明 12px、组圆角 12px、行 padding 16px。窄于 640px 导航改横向可滚，控件换行，表格局部滚动；不能通过折叠隐藏功能。

颜色来自 `packages/topos-app/theme-palette.json` 的 semantic background/foreground/muted/accent/card/border/subtle 与 R0 实底侧栏；每个文件集中定义亮暗 token，其余 CSS 只消费变量。原型森林绿由 R0 中性裁决覆盖。减少动态无动画；减少透明实底；本稿不模拟原生毛玻璃。正文、浮层和禁用说明均可读。

## 界面与功能

| 初稿                                          | 功能     | 原 v6 场景 / 新增编号        | Cindy 截图参照                      |
| --------------------------------------------- | -------- | ---------------------------- | ----------------------------------- |
| [Q6-01 插件](plugin-catalog.html)             | G22、G24 | 31–35、113、116–118、129–133 | `plugins-dark.png`                  |
| [Q6-02 检查本机插件包](package-review.html)   | G23      | 35、113                      | `plugins-dark.png`                  |
| [Q6-03 技能](skill-catalog.html)              | G25、G24 | 37–47、112、121–128          | `skills-dark.png`                   |
| [Q6-04 导入伙伴包](companion-import.html)     | G17      | 新增 Q6-04                   | `home-dark.png`                     |
| [Q6-05 从本机应用导入来源](model-import.html) | G29      | 138                          | `settings-providers-dark.png`       |
| [Q6-06 本地模型](local-models.html)           | G32      | 9、14–16；新增 Q6-06         | `settings-providers-dark.png`       |
| [Q6-07 记忆与上下文](memory-policy.html)      | G34      | 13                           | `settings-personalization-dark.png` |
| [Q6-08 导入壁纸](wallpaper-import.html)       | G38      | 76、78、81、107              | `settings-appearance-dark.png`      |
| [Q6-09 迁移助理](migration-assistant.html)    | G40      | 新增 Q6-09                   | `settings-general-dark.png`         |
| [Q6-10 任务导入](history-import.html)         | G58      | 143、169；新增 Q6-10         | `settings-providers-dark.png`       |
| [Q6-11 存储空间](storage-maintenance.html)    | G61      | 28、147–160                  | `settings-storage-dark.png`         |
| [Q6-12 用量历史](usage-history.html)          | G62      | 139、140                     | `settings-usage-dark.png`           |
| [Q6-13 关于与本地更新](about-update.html)     | G63      | 30、161、162、167            | `settings-about-dark.png`           |
| [Q6-14 诊断与帮助](diagnostics-help.html)     | G64、G65 | 29、163–166                  | `settings-about-dark.png`           |
| [Q6-15 扩展退役说明](retirement-notice.html)  | G69      | 新增 Q6-15                   | `plugins-dark.png`                  |
| [Q6-16 运行入口扩展包](runtime-packages.html) | G70      | 新增 Q6-16                   | `settings-providers-dark.png`       |

Cindy 截图根目录：`/private/tmp/claude-501/-Users-custw-Documents-code-topos/f335aa97-6c26-42a0-8d8c-ae94ef48b4e1/scratchpad/device/cindy/`。伙伴包、第三方历史、退役与扩展包没有对应实机操作截图；上表参照只用于壳与密度，交互机制来自 spec 所列源码，不能当作实机功能证据。`plugins-market-dark.png` 是启动等待画面，未拿它当市场内容参照。

已查看 Cindy 的插件、技能、模型来源、存储、关于、用量、个性化、外观截图；v6 的 33、138、151、169 亮暗帧用于核对集合、确认与维护布局。其他映射是设计覆盖关系，不声称逐帧已验收。第二阶段增加的历史适配、本机迁移与生命周期界面由源码机制补足，明确偏离原型样本。

## 状态、交互与后续真机检查

- 每页提供主态、空态、加载布局和失败布局。文件选择形成真实元数据预览；产品动作一律等待真实能力。返回、来源切换、分类切换、搜索导航与关闭对话框可操作；不承诺仅凭 HTML 完成宿主任务。
- 数据页后续“有数据”验收必须接真实来源；用量图和 CSV 同口径，包预览显示实际权限差异，导入列表展示真实项目与损失，恢复结果展示真实日志，不能拿结构占位替代产品验收。
- macOS/Windows 原生文件选择授权、窄窗放大字号、亮暗首帧、键盘 Tab/Enter/Esc、焦点返回、减少动态/透明、长路径、跨卷失败与取消/恢复均留给实施后真机。
- 产品未改，不跑测试或构建；初稿浏览器观察与静态核对的实际记录见后续条目。

## 本轮核对回执

- 已运行内联脚本的 `vm.Script` 语法解析：16 份均有效，没有执行产品代码。
- 已用 Python HTMLParser 核对 16 页的本地链接、重复 ID、外部资源、主题、减少动态/透明及状态入口，发现问题 0；规格 18 节与 G 编号清单一致。检查是交付物静态核对，不是产品测试。
- `impeccable detect --json <本目录>` 执行一次，退出码 2；发现共用按钮 hover 可能覆盖主按钮底色、审阅工具 11px 文字。已统一修正选择器并显式绑定主按钮 hover 前景/背景，将工具文字改为 12px。未将检测初次结果称为通过，未反复运行检测。
- `ego-browser nodejs` 启动失败，退出码 4：当前沙箱无法启动 Ego Lite。随后只读查看已连接表面，返回浏览器宿主不可用、浏览器列表为空。未重复启动、未请求扩大权限、未生成或伪造截图。
- **未完成渲染验收**：亮暗、窄窗、实际焦点与长文溢出仍需指挥在可用浏览器打开 HTML 核对。HTML 交付不等于视觉审阅通过；浏览器截图更不等于产品真机验收。
- 本轮未运行产品测试、typecheck、lint、构建或 Sumi check；遵守本阶段只设计且不跑测试/构建的指令。`git status --short` 仅显示本规格目录新增，没有产品路径变更；未提交、未推送、未更改依赖。
- HTML 中复制的中性语义色板仅服务自包含离线初稿，遵循本轮“内联 CSS、不联网”的交付约束；产品实现仍消费现有主题源，不把这份色板或语义控件复制进产品。
- 伙伴包从伙伴入口进入，运行扩展包从智能体的运行时入口进入；二者不新增设置分类。其他 HTML 之间的链接仅为本设计包审阅捷径，实际导航按 spec 的入口与 owner 贡献接线。
