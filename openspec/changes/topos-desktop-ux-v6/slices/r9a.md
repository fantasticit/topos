# R9a 实施回执：实色外观、梅莉壁纸与应用图标

## 范围与场景

本切片实现覆盖场景 012、084、085、086、087、089。083 的手动材质/透明设置按 R9 裁决撤销，系统减少透明仍生效；079/080 不新增在线下载来源，081/082/107 保留真实本机导入与视频失败路径，088 保留本地主题导入。以上是代码覆盖范围，不是真机验收结论。

开工执行 `boundary confirm openspec/changes/topos-desktop-ux-v6/design.md`，成功登记已确认边界；随后执行 task/context。事前查看设计包 012 亮暗图与本轮 Cindy 外观亮暗图；实现前追加 design.md 的 R9 小节。未修改设置导航、分组或对话能力，未提交、推送或修改依赖与锁文件。

## Cindy 怎么做 → 我们改成什么 → 删掉什么

以下参考路径均相对 `/tmp/topos-cindy-ux-reference/apps/desktop/src/`。

| 项目       | Cindy 源码依据                                                                               | 本次实现                                                                                                                                                                                                                 | 删除内容                                                                                                  |
| ---------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| 稳定表面   | `renderer/themes/builtin/cindy-light.ts:18`、`cindy-dark.ts:18`，页底/卡片以及文字、边框阶梯 | 沿用源表已有的 #F2F2ED/#FDFDF8、#181818/#1F1F1F；修正覆盖它们的侧栏灰阶与透明规则，暗侧栏依本轮用户裁决采用卡片色；取消侧栏投影，分隔线用 border-subtle                                                                  | macOS 透明窗口配置、vibrancy 安装、Windows 已废弃材质模块、玻璃侧栏 token 与渐变、veil 与面板浓度应用模块 |
| 标题栏     | `main/bootstrap-electron.ts:4666`，隐藏标题栏、交通灯 `{x:12,y:16}`                          | 保留 Overlay/hiddenTitle/decorations，交通灯对齐参考逻辑位置；建窗时所有平台按真实配色偏好设置不透明底                                                                                                                   | 透明背景 `#00000000` 与材质判断分支                                                                       |
| 外观结构   | `renderer/components/settings/AppearanceSection.tsx:572`、`:646`、`:702`、`:704`             | 主题与三档模式、应用图标在同组；壁纸、字体分节；保留已有本地主题导入与删除                                                                                                                                               | 图片建主题入口、壁纸遮罩/面板透明度、可见度/模糊滑块、桌面透出、字体平滑与手动减少透明开关、在线来源占位  |
| 壁纸网格   | `renderer/components/settings/WallpaperSection.tsx:131`、`:154`、`:291`、`:348`              | 缩略图网格、名称、选中描边与勾标；自定义格、选择壁纸按钮、真实格式上限、恢复默认；自定义资源选中后可直接移除                                                                                                             | 独立“管理壁纸”入口、搜索与管理弹窗；旧森林/奶油/夜航/薄雾及流动视频资源                                   |
| 图标与键盘 | `renderer/components/settings/DockIconPicker.tsx:36`、`:70`、`:112`                          | 44px 图标，8px 间距，选中描边；方向键/首尾键沿用公开选择器行为；写入期间禁用，失败保留已确认选择                                                                                                                         | 只有“恢复默认图标”的占位行、非支持平台说明入口                                                            |
| 系统切换   | `main/app-icon.ts:28`、`:42`，发行资源白名单、系统 Dock 应用；Picker 的 setPatch 保存        | 公开 surface → App 外观端口 → invoke allowlist → Rust；macOS 主线程调用 NSApplication.setApplicationIconImage；Windows set_icon；保存到数据根 desktop/dock-icon.json，启动恢复，串行写入与临时文件替换，失败回退系统图标 | 只接受 default、固定上报 default 的旧原生桩                                                               |
| 选择器图标 | `WallpaperSection.tsx:4`、`:154`、`:291`、`:348`                                             | 通过 `@topos/ui/v6.js` 公开转出 ImagePlusIcon/RotateCcwIcon；添加格22px，操作按钮14px                                                                                                                                    | 手写加号 SVG；未更换其他切片的图标                                                                        |

## 资产

- 内置 imagegen 根据用户给定角色设定独立生成 6 张角色壁纸和 4 张品牌自然/抽象壁纸；全尺寸均为 2560×1600 WebP，320×200 缩略图，逐张校验尺寸；单张最大 594,164 字节，小于 600KB。选择器读取独立缩略图，实际背景读取完整资源。
- 路径：`packages/topos-plugin-app-theme/assets/wallpapers/`。角色、亮暗与留白已看图核对；完整提示词的共同约束、逐图场景、参考图、文件大小与 SHA-256 记在该目录 `provenance.json`。
- 5 个图标变体的1024母版位于 `packages/topos-desktop/src-tauri/icons/variants/`，Windows256位于其 `windows/`，设置预览128位于主题插件 `assets/icons/`。原默认图标保持。生成方式、提示词、参考图与摘要在 `variants/provenance.json`。已逐一查看实际128预览。
- 旧随包壁纸的保存选择在读取时回退为无背景，保留自定义文件和其他偏好；未知标识仍拒绝，未将样本数据放入产品。

## 闪烁调查

静态根因证据：公共 `topos-ui/src/illustrated/palette.css:31` 对按钮 hover 应用 translateY(-1px)，壁纸卡复用该按钮；App 的 antd-button.css 又以 important 固定交互态边框宽度。此前局部规则未覆盖前者的特异性，也未钉住后者消费的变量。

本次局部选择器以更高特异性固定 transform、border-width/style 及 antd 对应变量，选中与焦点只画在预览上。图片地址不随 hover 改写，缩略图独立解码。没有通过动画掩盖位移。持续悬停是否完全无白框、无位移，仍须 WKWebView 真机复验。

## 公共接口与兼容

- 未新增 invoke 命令或插件身份特判。继续使用 appearance.dockState/selectDockIcon 与 desktop_dock_state/select；选择扩展为发行标识 default、portrait、cat、wordmark、monogram、dark，原生端拒绝任意路径。
- `@topos/ui/v6.js` 新增两个通用 Lucide 图标转出；主题插件未新增依赖或读取平台内部路径。
- theme.media.bundled.read 的既有 previewOnly 参数现在实际读取缩略图；旧主题叠加字段仍可解码与存储，但不再应用面板透明度。旧手动减少透明偏好不再使壁纸永久隐藏，系统偏好优先。
- native_material_status 为兼容保留，始终返回 false。Cargo 中未使用的 window-vibrancy 依赖随现有锁文件保留；未新增或修改依赖。

## 验证

只执行受影响用例与相关包检查，未执行全仓测试。

- `pnpm --filter @topos/plugin-app-theme exec vitest run test/bundled-media.test.ts test/media-store.test.ts test/media-control.test.ts test/background-projection.test.ts test/surface/dock-icon-settings.test.tsx test/surface/appearance-choice.test.tsx test/package/standalone-surface.test.ts test/tools-behavior.test.ts test/tools-extras.test.ts`：9文件45例通过。
- `pnpm --filter @topos/app exec vitest run test/shared/theme/background-composition.test.ts test/app/composition/effective-appearance.test.tsx test/app/composition/media-effective-appearance.test.tsx test/features/preferences/ui/background-media.test.tsx test/features/preferences/ui/background-layer.test.tsx test/app/routing/plugin-surface-dock.test.ts`：6文件16例通过；桥接用例另复跑，验证 portrait 从真实请求入口到达原生命令，路径仍拒绝。
- `pnpm --filter topos-desktop exec vitest run test/shell.test.ts`：5例通过，仅验证壳接线，不代表 Rust 编译或系统图标生效。
- app、plugin-app-theme、ui、desktop 的 typecheck/lint 均已运行并通过。
- `pnpm --filter @topos/plugin-app-theme build`：standalone 与 embedded 构建通过。先构建了现有 contract/ui-api/UI 声明与拷贝 UI 样式，解决工作区未生成依赖产物的问题；未修改这些包的配置。
- `node packages/topos-app/scripts/generate-theme-palette.mjs --check`、`git diff --check` 通过。
- `sumi run check`：delta 档 PASS；最终回执写入后再执行一次，以实际命令输出为准。
- 变异：关闭旧壁纸迁移、把所选图标强制写成 default、恢复 macOS 透明窗口判定，各导致1条对应行为用例失败；三处都逐字节还原。日志在 `/tmp/r9a-mutation-{media,dock,window}.log`。
- 红绿：图标选择新增行为2例先红；新壁纸目录/缩略图2例先红；旧壁纸选择迁移1例先红，随后对应实现通过。移除工具描述中已退役的透明字段文案断言，保留其真实旧数据兼容断言。

## 未完成与指挥验证

1. 本沙箱无 Rust 工具链（rustfmt 亦不可用），未编译或执行 Rust 用例。已写原生白名单及保存/恢复/损坏回退用例；指挥需在 macOS 编译执行，并交叉检查 Windows。
2. macOS：逐一切换6种选择、重启恢复、保存失败回退、Dock实际图像及透明边缘；Finder图标仍属于安装包默认图标。Windows：主窗口/任务栏切换、重启、系统亮暗切换不覆盖自选图标。
3. 对照51/52与Cindy亮暗外观：不透明窗口、页底/卡片/侧栏层级、交通灯逻辑位置到实际像素的映射；窄窗、200%字号、键盘焦点、反复hover与选中是否无抖动/白框。
4. 检查全部壁纸全屏构图与正文可读性，系统减少动态/透明、导入失败/播放失败、恢复与移除的真实操作。未将截图参考或静态测试冒充上述验收。

无接口缺失或新增产品裁决阻塞；原生与视觉复验由指挥按本轮约定汇聚执行。
