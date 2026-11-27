# Q4 产品界面实现 B 回执

2026-11-27。本轮为部分交付，未宣称 10 张初稿全部落地。不提交、不改锁文件、不新增依赖、不改平台页面或边界守卫。

## 已实现的产品入口

| 初稿 / 能力               | 用户入口                                        | 真实接线                                                                                                                                                                                                                   |
| ------------------------- | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| V1 / G41                  | 启用语音输入后，设置 → 语音输入                 | `voice-input.settings.read/save`、`voice-input.readiness`；识别语言 CAS 保存，显示模型真实状态；录音未连接                                                                                                                 |
| V2 / G41/G42 文件转写子集 | 当前任务输入框工具条 → 语音输入                 | 新增本插件 `composer-addon/popover` 贡献，文件≤16MiB、五种既有音频类型；逐次外发确认；`transcription.start/cancel`、`composer.captureInput/applyInput`；审阅后回填，不发送任务；取消与卸载隔离迟到响应，重复确认只提交一次 |
| V3 / G42 本机文本管理子集 | 设置 → 语音输入 → 管理 → 词典 / 转写历史        | `library.read/update`，携带 `expectedRevision`；术语增删、历史默认关闭、开启、关闭清空、清空确认、冲突后重新读取；不存音频                                                                                                 |
| V6 / G43/G44              | 设置 → 插件 → 消息渠道 → 配置                   | 遵守现有 `settingsPlacement: plugin`；官方恒未连接，自配目录读取真实贡献，保留真实空态、加载、失败重试                                                                                                                     |
| V7 / G43/G45 已有配置子集 | 渠道目录 → 配置连接 / 管理连接 → 重新授权与配置 | 原控制面验证凭据、取消授权、保存来源名单/工作区/权限、接收与发送；管理投递测试、重试、删除；详情在设置正文内。默认拒绝型提供方的空名单说明按实际契约显示，不更改旧提供方语义                                               |

原会话中的配置仍使用既有浮层，设置内返回目录会取消未完成授权。既有助理的任务默认设置从折叠区改为展开分组，继续调用原保存端口。没有伪造服务成功、设备或远程结果。

## 公共接口与文件

- `packages/topos-plugin-voice-input/src/browser.ts`：新增 `VOICE_TRANSCRIPTION_SURFACE`，id `voice-transcription`，`slot: composer-addon`、`layout: popover`；manifest 与 `plugin.activate` 同时声明/注册。
- `packages/topos-plugin-voice-input/src/surface/embedded.tsx`：新增 `mountVoiceTranscription(element: HTMLElement, client: PluginSurfaceClient): () => void`；复用同 owner 的既有嵌入构建产物。原 `mountPluginSurface` 保留。
- 语音状态控制器 `src/surface/transcription-flow.ts` 供真实组件调用，不导出新的宿主或跨插件契约；本轮未变更后端 RPC。
- 渠道界面镜像契约补齐既有 `setup.requireAllowlist?: boolean`；不改变持久化或后端默认值。
- 平台没有新增领域词、插件分支或插件依赖；产品代码不引用 gallery。

## 未完成项与阻塞

1. V4/V5 浏览器设置与工作面、V8/V9 截图/交接/设备、V10 图片编辑尚无产品界面。`topos-plugin-browser-operation`、`topos-plugin-local-input`、`topos-plugin-image-generation` 的 package.json 仅声明 core 与 node-api，没有 React、antd、ui-api、ui 或界面构建依赖。当前切片没有新增依赖授权，不能借 app/gallery 或其他插件的依赖绕过声明。需要指挥明确授权这三个 owner 的界面依赖与构建配置，安装由指挥处理、锁文件仍统一更新。守卫未修改。
2. 录音、系统输入交接、截图、设备映射的 Q5 原生端口在当前插件组合根仍未装配；不注册快捷键、不请求麦克风/屏幕权限。需要 owner 给出可消费的公开装配点，随后才能恢复完整操作。本轮未修改 Rust。
3. G45 群参与、引用等高级策略、词典参与实际识别、历史逐条删除仍无对应能力。正文只提供真实已支持操作。没有用 UI 本地状态冒充保存。
4. 图片编辑作业恢复等前一阶段未完成能力仍按原回执记录；本轮未补后端。

## 验证记录

- TDD：新增转写状态用例先因缺实现失败；新增重复回填用例先失败（实际提交 3 次），修复后通过；渠道组件用例先因仍开独立对话框失败，改为设置正文后通过。
- 变异：把转写响应后的 `current !== this.generation` 改为 `current > this.generation`，5 条中 1 条失败，准确捕获取消后迟到结果重新变为审阅态；逐字节还原，SHA-256 为 `95f78f7c0eb85c2092240b1a314255fd9719d4bf864bd10f67dba9a3708e7ed9`，还原后 5 条通过。
- `pnpm --filter @topos/plugin-voice-input exec vitest run test/control.test.ts test/library.test.ts test/transcription-jobs.test.ts test/surface/transcription-flow.test.ts test/surface/transcription-wire.test.ts`：5 个文件 9 条通过。Wire 用例经真实 `plugin.activate` 注册控制面、真实用户 DocStore 与状态机，模型端口替身避免网络；检查默认不存转写正文、审阅后使用原草稿凭证回填。
- `pnpm --filter @topos/plugin-assistant-channels exec vitest run test/surface/ui/channel-settings.test.tsx test/surface/ui/channel-summary-settings.test.tsx test/surface/surface-service.test.ts`：4 条通过；新组件用例验证真实端口参数、保存失败留草稿与同值重试，不断言文案/颜色。
- 两个受影响包 typecheck/lint：均通过。
- 两个既有 `vite.surface.config.ts` 直接构建因公共 `@topos/plugin-ui-api` 未生成 dist 失败；不修改公共包或产品构建配置。使用 `/tmp/q4-ui-build-verify.mjs`，仅将公共导入入口映射到对应源码、产物输出到 `/tmp/q4-ui-build-*`，验证界面导入链：两个入口均成功输出自包含 ESM（antd 的 use client 指令在普通 Vite 中被忽略，未报构建错误）。不等同于完整发布构建。
- Impeccable 定向扫描：无发现；`git diff --check` 无错误。
- Sumi：首次运行因扫描期间文件仍在变化而 BLOCKED；停止编辑后 `check#r20261127073935757-7ac5b5` 返回 PASS（delta）。仅有 5 条已集成的 control/渠道 manifest 信息项，不属于本轮新增改动。

## 指挥待复验

真实产品插件启用/禁用与输入框入口、模型档案就绪变化、真实提供方转写与取消、关闭浮层/切换任务/修改草稿后不误插入；两个窗口的数据冲突、关闭历史后迟到结果不恢复历史；渠道真实账户授权/接收/发送/断线恢复与本机凭据清理；1280×800 亮暗、≤900px、键盘焦点和减少动态效果。无端口监听或真机截图，不将本轮自动检查称为视觉验收通过。

## 解除阻塞续作（2026-11-27）

本节覆盖首轮关于 V4/V5/V8/V9/V10 尚无产品入口的状态。指挥已明确授权声明仓库 lockfile 现有包，五个入口均已落到各自插件的真实贡献中；原生端口未装配的操作仍如实降级，不能将入口完成理解为原生能力已实现。

### 新增入口与接线

- 先在插件目录启用浏览器操作：设置 → 浏览器操作；当前任务右侧工作面 → 浏览器操作。设置通过真实用户 DocStore 保存程序完整路径，携带版本防止覆盖；实际启动仍验证可执行文件。工作面从 `conversation.current` 取得任务，执行前重新核对任务，确认网站及动作后调用 grant/execute；读取实际网页，停止或关闭工作面撤销该任务控制会话。修正只读状态跨工作区/任务泄漏，以及带任务标识的停止请求误停其他任务的问题。
- 先启用本机输入与捕获：设置 → 快捷键与设备 → 管理配件；当前任务右侧 → 截图与交接。真实读取 readiness。捕获接 start/read/cancel，支持请求发起时的自选 id，使原生返回前即可取消；成功后可审阅和下载实际图片，丢弃会清除捕获。默认原生端口未装配，因此不会请求屏幕权限。配件抽屉说明枚举不可用，不伪造设备数量、映射或快捷键。
- 启用图像生成并指派独立参考图编辑模型：当前任务右侧 → 参考图编辑。选择本机图片、填写要求、逐次明确同意外发后调用 OpenAI 编辑 RPC；原图保留，显示实际响应并下载为新图片。取消请求按用户、工作区、操作标识隔离；取消或卸载后不显示迟到结果。

### 新增及扩展的公共接口

- `packages/topos-plugin-browser-operation/src/browser.ts` 的 `SURFACES`：`browser-settings`（settings/page/pane）与 `browser-task`（conversation-tab/panel）。嵌入产物 `dist/surface-app/embedded.js` 分别导出 `mountBrowserSettings(element, client)`、`mountBrowserTask(element, client)`，均返回卸载函数。
- 浏览器控制面新增 `browser-operation.settings.read({}) → { revision: number, executable: string }`、`browser-operation.settings.save({ expectedRevision: number, executable: string }) → 同形状`。公开声明与 `plugin.activate` 同时注册。配置使用该插件已有 user dataDir 的 `settings.json`，不读取平台内部路径。read/cancel 可携带 `taskId`，跨任务读取返回未连接，停止拒绝不匹配目标。
- `packages/topos-plugin-local-input/src/browser.ts` 的 `SURFACES`：`local-input-settings` 与 `capture-workspace`；嵌入导出 `mountLocalInputSettings(element, client)`、`mountCaptureWorkspace(element, client)`。`local-input.capture.start` 增量支持 `{ id?: string }`（1–64 个字母/数字/下划线/连字符、不能与活动捕获重复）；省略时保留原随机标识行为，可按该标识在返回前取消。
- `packages/topos-plugin-image-generation/src/browser.ts` 的 `SURFACES`：`image-editor`；嵌入导出 `mountImageEditor(element, client)`。新增 `image-edit.cancel({ operationId: string }) → { cancelled: boolean }`，只终止相同用户与工作区的活动请求；模型调用信号合并宿主中断与显式取消，返回前再次检查信号。
- 平台没有新增插件知识、专用路由或依赖；没有修改边界守卫。图像生成的 `public-surface` 守卫继续通过，浏览器 UI 位于独立 surface 构建边界，不将 React 引入 Node 插件入口。

### 依赖与构建

三个 owner 的 package.json 声明与既有插件一致的 `react@19.2.8`、`react-dom@19.2.8`、`antd@^6.6.0`、公开 `@topos/ui` 与 `@topos/plugin-ui-api`；开发验证使用既有版本的类型包、Vite、React ESLint、Testing Library 和 jsdom。没有新增 lockfile 未存在的外部包，没有改 pnpm-lock.yaml。沙箱验证期把各包已声明但尚未安装到本包的依赖链接到工作区已有安装；指挥仍需统一安装以刷新正式依赖图和锁文件。

各包新增 `vite.surface.config.ts`，构建脚本接入既有 `embeddedSurfaceBuild`。公开公共包 dist 在沙箱内尚不完整，使用 `/tmp/q4-ui-unblocked-build-verify.mjs` 将公开导入映射到各包源码、产物放在 `/tmp/q4-ui-build-*`；三个嵌入入口导入链构建已成功。正式依赖安装后的完整打包仍待指挥复验，不能将临时源码入口构建称为发布构建通过。

### 验证与变异

TDD：浏览器设置用例先因无实现失败；图片取消用例先因没有取消入口失败；捕获用例先因无法在返回前按请求标识取消而失败；实现后均通过。界面用例不测颜色/文案，选择控件的可访问名称只用于触发实际交互。

| 核心变异                 | 对应定向用例           | 失败数 | 逐字节还原 SHA-256                                                 |
| ------------------------ | ---------------------- | ------ | ------------------------------------------------------------------ |
| 反转浏览器版本冲突判断   | settings.test.ts       | 1/1    | `d8e028c2940a8d4567e3fe44b5c8acb77c23fc3a1ed19dfec65766b44cba891b` |
| 移除捕获返回后的取消检查 | capture-cancel.test.ts | 1/1    | `b35ce87503bc542ce9c533979cd324f99f0d3aeebf7a8e18fe0b28827e1656e8` |
| 移除编辑返回后的取消检查 | edit-control.test.ts   | 1/2    | `d3b7b251ae2e57da632411d56a26009ef10ea7c56a8b6308f40d437b1fc9fb62` |

最终受影响验证：浏览器 6 文件 8 条、本机输入 4 文件 5 条、图片编辑 6 文件 20 条，共 33 条通过。三个包 typecheck/lint 全部通过；三个公开源码入口的嵌入构建通过。命令如下：

```sh
pnpm --filter @topos/plugin-browser-operation exec vitest run test/settings.test.ts test/control.test.ts test/session.test.ts test/plugin.test.ts test/surface/browser-actions.test.ts test/surface/browser-workspace.test.tsx
pnpm --filter @topos/plugin-local-input exec vitest run test/control.test.ts test/capture-cancel.test.ts test/plugin.test.ts test/surface/capture-workspace.test.tsx
pnpm --filter @topos/plugin-image-generation exec vitest run test/plugin-entry.test.ts test/wiring.test.ts test/edit.test.ts test/edit-control.test.ts test/public-surface.test.ts test/surface/image-editor.test.tsx
pnpm --filter @topos/plugin-browser-operation typecheck
pnpm --filter @topos/plugin-browser-operation lint
pnpm --filter @topos/plugin-local-input typecheck
pnpm --filter @topos/plugin-local-input lint
pnpm --filter @topos/plugin-image-generation typecheck
pnpm --filter @topos/plugin-image-generation lint
node /tmp/q4-ui-unblocked-build-verify.mjs
node ./node_modules/@fantasticit/sumi/dist/bin.js run check
```

Impeccable 对三个产品 surface 的定向扫描无发现。没有运行全仓测试、全仓构建、宿主测试或原生编译；本片没有改宿主/Rust，也没有尝试提交。

### 尚未完成及真机复验

- Q5 的屏幕捕获、输入目标租约、快捷键注册、设备枚举/映射仍无可消费的公开装配点；标注、原生钉图与 Q1 图片附件回填仍无完整调用面。对应界面明确禁用/未连接，实际捕获测试使用端口替身，不是本机屏幕权限验收。
- 参考图作业跨重启去重/恢复仍按能力层旧回执开放；本轮新增取消不冒充持久作业恢复。图片附件回填缺席时采用实际下载，不伪造加入草稿。
- 程序选择使用完整可执行路径输入：没有把目录选择器当文件选择器；macOS `.app` 需指定包内可执行文件。独立窗口的手动操作可用；没有独立“接管后继续”状态接口，不展示假接管开关。
- 指挥统一安装后验证插件发现/启用/禁用、清单与打包产物、设置 pane 与三个真实工作面；1280×800 亮暗、≤900px、键盘焦点、减少动态/透明。真实 Chromium 私有配置、五分钟/跨域授权失效、窗口关闭后的控制终止，真实模型编辑/取消/下载还需真机与自备账号验证。

续作收尾：`sumi run check` 已返回 **PASS**，运行号 `check#r20261127090336325-1f8ec4`（delta）。五条信息项为集成分支已有的 control/渠道清单记录，本轮没有修改这些文件。33 条定向测试、三个包 typecheck/lint、三个公开源码入口构建均通过；三处核心变异各捕获一条失败后逐字节还原。没有新的用户裁决问题；原生与附件端口及真机复验按本节清单继续交接。
