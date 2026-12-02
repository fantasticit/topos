# 伙伴对话热修与头像配置实施回执

2026-11-27。本会话第一步已执行 `sumi boundary confirm openspec/changes/topos-desktop-ux-v6/design.md`，未提交、未推送，未修改依赖及 lockfile。

## 已实现范围

- 用户问题图 87：每次 control 调用构建自己的环境；按运行时、用户、工作区只缓存执行队列。执行器绑定本次环境，排队期间也不会被其他调用替换身份、signal 或 scope。
- 宿主共享目录、外观主题目录、主题订阅、后台服务均向 agent 端口传实际贡献方 ID；无法确定插件身份的普通平台上下文保留无 owner。无 owner 的端口在类型和运行时均不提供 `initializeSession`。未在平台引入任何具体插件分支。
- 用户问题图 88、场景 100 的创建表单及 R11b 伙伴设置：顶部左侧头像和名称同行；头像选择支持本项目三款品牌预设、上传、恢复名称首字。预设资产随本插件发布，不在运行时读取其他包内部资源。
- 上传允许 PNG/JPEG/WebP，原文件不超过 5 MiB、1600 万像素；正方形预览提供缩放及水平/垂直位置滑块，确认后规范化为 256×256 JPEG，最多 96 KB。取消不覆盖旧图；失败提供重选路径。所有处理在本机，规范化图像进入既有插件用户文档。
- 侧栏、顶栏、消息沿既有 `identityOf` / `avatarOf` 投影和 R11b `IdentityAvatar`，预设统一解析为同一图像；更新与清除经过修订检查及既有幂等写入口。
- 创建名称空白时禁用，通过共享 `disabledReason` 解释原因；创建失败保留输入。标题、关闭按钮和标题下间距使用本弹窗限定的样式。
- 事前设计已写入 `design.md` 热修节，初稿为 `assets/hotfix-companion-draft.png`；已看用户图 87/88、v6 场景 100 亮暗图，并对照 Cindy 实际 `renderer/features/bots/` 源码。图稿是初稿，不作为产品真机验收图。

## 公共接口变化

- `@topos/ui/v6.js` 的 `EditorDialog` 新增可选 `rootClassName`，透传到既有 AppModal；只有本次创建表单设置该值。
- 宿主内部工厂新增 `UnownedPluginAgentAccess`、`UnownedPluginPlatformContext` 返回类型与重载，以类型区分无 owner 的端口；具名插件的公开契约保持兼容。
- 既有 `companions.create/update` 的头像字段允许三种明确的 `preset:*` 值；`update` 以 `avatar: null` 清除自定义头像。没有增加 RPC 方法或协议版本。
- 验收包仅增源码测试别名 `@test-plugin/companions`，没有新增包依赖。

## 验证与区分力

| 命令                                                                                                                                                                                                                                                                                           | 结果                                                                                           |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `pnpm --filter @topos/plugin-companions exec vitest run test/call-context.test.ts`（修复前）                                                                                                                                                                                                   | 2 条按预期失败：无身份缓存、陈旧取消信号                                                       |
| `pnpm --filter @topos/plugin-companions exec vitest run test/avatar-image.test.ts test/call-context.test.ts test/executor.test.ts test/control.test.ts test/session-identity.test.ts`                                                                                                          | 5 文件、33 条通过                                                                              |
| `pnpm --filter @topos/plugin-acceptance exec vitest run test/host/companions-session-wire.test.ts test/package/plugin-no-platform-path.test.ts test/package/plugin-no-platform-layout.test.ts test/package/platform-plugin-ownership.test.ts test/package/platform-neutral-vocabulary.test.ts` | 5 文件、42 条通过；真实运行时注册、peers、plugin.call、真实会话与归属文档参与                  |
| `pnpm --filter @topos/host exec vitest run test/session-initialization.test.ts test/plugin-background-services.test.ts test/plugin-background-generations.test.ts test/plugin-topic-wire.test.ts`                                                                                              | 4 文件、26 条通过                                                                              |
| `pnpm --filter @topos/plugin-companions typecheck`、`pnpm --filter @topos/host typecheck`、`pnpm --filter @topos/ui typecheck`、`pnpm --filter @topos/plugin-acceptance typecheck`                                                                                                             | 均通过                                                                                         |
| 上述四包各自 `lint`                                                                                                                                                                                                                                                                            | 均通过                                                                                         |
| `pnpm --filter @topos/ui build`、`pnpm --filter @topos/plugin-companions build`                                                                                                                                                                                                                | 均通过；后者有既有 antd `use client` 打包告警。产物已包含三份内嵌 PNG，不残留跨包资源路径      |
| `impeccable detect --json`（三个修改/新增表单组件及局部 CSS）                                                                                                                                                                                                                                  | `[]`，无机械发现                                                                               |
| `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`                                                                                                                                                                                                                                  | 首轮运行时仍在修改输入，被 Sumi 正确判为不可信；已停止修改，结束前再次执行，最终状态见会话简报 |

手工变异：临时重新缓存首次调用 env，插件层 2 条回归均失败，真实宿主验收 1 条因归属文档缺失失败；随后 SHA-256 对比确认逐字节还原，并重新运行正常用例通过。头像校验还捕获了普通对象原型键误判，增加 `toString` / `__proto__` 两条失败用例后改为 Map，现均通过。测试不以文案或颜色作为行为证据。

## 环境阻塞与未完成项

- 另一次宿主受影响组合共 42 条：28 条通过，14 条在测试夹具启动前失败。涉及 `plugin-topic-session`（11）、`plugin-shared-catalog-rpc`（2）、`plugin-agent-access`（1）；最小 `node:net` 监听探针明确返回 `EPERM listen ... 127.0.0.1`，属当前沙箱限制，未改夹具、未绕过权限，也未反复重试。
- `ego-browser nodejs` 无法启动浏览器，输出 `Failed to start ego lite` 及沙箱提示。没有实际产品亮暗/窄窗截图；未声称上传裁切、焦点恢复和弹窗几何已在真机通过。没有运行全仓测试。
- 真实 Wire 调查发现：调用 `selectSummon` 已产生 `extension` 日志时，现有宿主以“日志完全为空”作为开场问候写入条件，可能不写首次问候。对话初始化与 owner 修复已验证；问候问题不纳入本次热修，交指挥另行裁决。

## 指挥真机复核清单

1. 首次侧栏加载、后台服务启动后点击默认伙伴；重开应进入同一真实会话，取消前一次加载后仍可打开。
2. 新建伙伴：头像与名称同行、标题/关闭垂直对齐、无多余标题空白；空名称禁用原因可通过 hover 和键盘焦点读取，填写后可创建，失败保留输入。
3. 三个预设、PNG/JPEG/WebP 上传、损坏/过大文件、裁切缩放/位置、取消、重新选择同一文件；保存及重启后侧栏/顶栏/消息图像一致。
4. 设置抽屉更换和清除头像、保存失败重试及关闭守卫；亮暗、窄窗、Tab/Esc、减少动态效果和减少透明。
