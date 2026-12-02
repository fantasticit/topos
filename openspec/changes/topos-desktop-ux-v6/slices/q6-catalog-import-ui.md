# Q6 实现 B 回执

本轮是部分交付，不代表 16 张初稿全部落地。能力 A 回执已明确列出的能力缺口仍然存在；没有以静态稿、假结果或禁用按钮冒充接线。没有新增依赖、修改锁文件、提交或推送。

## 已实现与真实入口

| 场景/功能       | 用户入口                                                          | 接线                                                                                                                                                |
| --------------- | ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q6-01、G22/G24  | 侧栏插件→本机目录→输入/选择目录→读取目录→检查安装→确认            | `plugin.catalog.inspect`、`plugin.catalog.preview-install`，宿主重验摘要并冻结候选，确认仅提交候选身份。                                            |
| Q6-02、G23/G24  | 插件→添加插件→从本机包或目录安装；插件详情→更新→从本机包更新/卸载 | `plugin.install.inspect`、`plugin.upgrade.inspect`、`plugin.uninstall.inspect`、原确认/查询/取消。ZIP 用路径输入，目录保留原生选择。                |
| Q6-02 恢复      | 插件→本机安装记录→检查备份恢复；等待维护记录→撤销操作             | `plugin.restore.inspect`、`plugin.install.cancel`。实际备份不存在或归属不符时检查失败，不能凭列表声明可恢复。                                       |
| Q6-06、G32 收藏 | 设置→模型来源→全部来源→收藏模型→收藏/参数/移除                    | `model.favorites.list/save`，修订冲突需回读，绑定原来源与模型；原身份缺失时不自动改绑。参数预设未接会话注入，界面明确说明。                         |
| Q6-08、G38      | 外观→主题插件媒体库→导入媒体                                      | 视频封面先作为真实图片入库，视频经 `theme.media.transfer.begin/append/finish/cancel`，按服务给出的块大小发送，最大 100 MiB。图片保留原 6 MiB 路径。 |
| Q6-11、G61      | 设置→存储→任务导出位置；任务→任务操作→导出任务文件                | `task.export.save-default`，确认发布才提示已保存；未配置时转原保存窗口；发布失败不重试第二种发布路径。                                              |
| Q6-12、G62      | 设置→用量→查看明细                                                | `usage.query.history` 的筛选快照投影，活动日期、每日用量、连续活动、选中日期模型与来源；未知量不填成零。                                            |

发布草稿和安装候选分别持有状态，安装弹窗不会继承发布草稿的旧检查身份。平台安装契约补齐 `queued/superseded/removed` 回执，排队操作关闭窗口保留，用户明确撤销才取消。插件列表改单列并增加可发现的详情操作。提示复用中性控件和 token；没有新建设置导航。

## 未交付与阻塞

- Q6-03/G25 新版目录、三方差异与冲突应用：能力 A 未实现，保留已有技能阅读和克隆。
- Q6-04/G17：通用 `companions.create` 已存在，但 `companions.import` 的生产导入适配默认不可用；包解析、冻结确认及独立副本提交仍未实现。本轮未增加虚假包导入操作。
- Q6-06 本机推理与 Q6-10 历史导入：两个插件仅有 Node 依赖、无前端 surface；已询问是否允许声明仓库现有 React/antd/UI SDK 等依赖，尚未获得回复，未自行改 package.json。历史生产提交还缺 Q1 publisher。不能将插件知识写入平台规避。
- Q6-07/G34 统一入口政策、Q6-09/G40 迁移、Q6-15/G69 退役：能力 A 已列出的协议、计划与持久回执缺口尚未解决。
- Q6-13/G63：原生文件令牌授权及可信安装器缺席，保留现有关于/组件/许可与明确阻断的更新准备；不能通过任意路径绕过授权。
- Q6-14/G64/G65：保留现有离线帮助、诊断预览与导出；异常退出证据桥与反馈草稿持久化未实现。
- Q6-16/G70：引擎 owner 未提供受控包管理端口，不执行任意命令。
- Q6-05/G29 和 Q6-11 存储维护主页面已有真实入口，本轮复用，不重复增加第二套状态与页面。

## 接口与文件

没有新增宿主 RPC 或跨组公共能力。应用内部 `PluginInstallFlow.inspect(source, action = 'install')` 增加动作选择，`adopt(preview)` 接收宿主冻结预览；`PluginPackageAction` 与扩充的 `InstallationPhase` 位于 `packages/topos-app/src/features/capabilities/model/plugin-management.ts`。新生产组件为 `LocalPluginCatalog`、`InstallationReceipts`、`PluginDeclarations`、`ModelFavoritesSection`、`UsageHistoryOverview`，均有真实父组件调用。壁纸分块适配在插件自己的 `src/surface/media-transfer-client.ts`，不读平台内部路径。

## 验证

- Red：新增更新/卸载排队撤销用例在旧安装状态机上失败（1 失败），错误为仍调用安装检查。
- `pnpm --filter @topos/app exec vitest run test/features/capabilities/model/plugin-install-flow.test.ts test/features/capabilities/ui/plugin-management-wire.test.tsx test/features/capabilities/ui/local-plugin-catalog.test.tsx test/features/models/ui/model-favorites-section.test.tsx test/features/models/ui/models-settings-page.test.tsx test/features/diagnostics/ui/settings-wire.test.tsx test/features/conversation/ui/tasks/task-actions-export.test.tsx`：7 文件原 17 用例通过；补入发布候选隔离回归后单跑 `local-plugin-catalog.test.tsx` 的 2 用例通过，共 18 用例。覆盖冻结预览确认、冲突回读、原身份移除、默认导出与失败不重复发布。
- `pnpm --filter @topos/app exec vitest run test/features/capabilities/ui/installed-plugin-card.test.tsx`：5 用例通过（选择器已随“详情”入口调整，行为断言不变）。
- `pnpm --filter @topos/plugin-app-theme exec vitest run test/surface/media-transfer-client.test.ts test/media-transfer.test.ts`：2 文件、3 用例通过，覆盖分块顺序、封面身份、取消清理、不发布以及服务端摘要与界限。
- `pnpm --filter @topos/app typecheck`、`pnpm --filter @topos/app lint`：通过；`pnpm --filter @topos/plugin-app-theme typecheck`、`pnpm --filter @topos/plugin-app-theme lint`：通过。末次纯布局改动后再次运行，均通过。
- `pnpm --filter @topos/app exec vite build --outDir /tmp/q6-product-ui --emptyOutDir`：通过；另构建至 `/tmp/q6-product-ui-final`，同样通过；供应商 SDK 的既有 eval 和大 chunk 警告仍存在，未做无关拆包。
- `pnpm --filter @topos/plugin-app-theme exec vite build --config vite.surface.config.ts --mode embedded --outDir /tmp/q6-theme-ui --emptyOutDir`：通过；antd 的既有 use-client 指令忽略警告不影响产物。
- 安装变异：将排队判断改成 prepared，首轮未杀死（断言只看 idle）；补断言必须发送宿主取消后，重做变异 1 用例失败。媒体变异：删除取消检查，1 用例失败。候选作用域变异：安装弹窗改回使用发布候选，隔离回归 1 用例失败。三个文件均用原始字节还原并核对一致，随后定向用例恢复全绿。
- `sumi run check`：通过（`r20261127074225258-c9b39a`，delta，退出码 0）。第一次在检查期间补写测试导致输入变化，Sumi 正确拒绝；稳定后重跑通过，不复用被拒结果。基准范围出现的其他包 control 提示为 info，本轮没有修改这些文件。

## 真机与界面复验

需要指挥复验亮暗 1280×800、900px/580px、Tab/Enter/Esc 和焦点返回、减少动态/减少透明。验证本机 ZIP、摘要篡改、卸载归属、排队保留/撤销、重启维护与备份恢复；大视频解码/封面、分块取消、100 MiB 边界及已入库封面取消后保留（封面本身是独立库资源）；默认目录发布与保存窗口取消；真实保留用量和未知日期。没有启动端口、没有产品真机截图，也没有声称网页构建等于原生验收。没有 Rust 改动。

设计偏离与全部 16 张映射见 `specs/q6-catalog-import/ux/index.md`；gallery 样例未被产品引用。后续需先补上述 owner 能力/依赖并复审偏离，再完成其余界面，不把本轮部分接线算作全部完成。

## 解除阻塞续作（2026-11-27）

本节覆盖上一轮对两个插件前端依赖的待裁决状态。依赖已获指挥授权并完成声明；其余能力缺口仍未自动解除，不将本节视为全部 16 张界面完成。

### 新增真实入口与行为

1. Q6-06/G32：插件集合启用「本机模型服务管理」→设置→模型分组的「本机模型」。首次仅读取用户本机配置，不自动探测服务；用户保存地址后显式检查，才读取真实已安装模型。拉取和移除各需确认，取消绑定真实操作身份，状态未知不伪造完成；移除仍由服务检查占用。无地址、空模型、读取失败与拉取失败均有下一步。
2. 同页活动恢复：关闭设置不撤销已确认的后台拉取。重新打开读取当前用户活动任务并继续显示/取消；服务重启后无活动身份则不复活旧界面任务。取消后迟到的拉取中快照不能覆盖终态。模型收藏仍在模型来源「全部来源」，服务目录不冒充已配置的平台模型。
3. Q6-10/G58：启用「历史导入」→设置→数据分组的「其他工具历史」。来源列表来自真实 control；通过公开 `folder.pick` 或完整本机路径显式选择目录，扫描、取消、单文件预览、正文分页与只读工具证据均接线。未适配/未确认格式明确标注不可用。生产发布端仍未注入，当前不能创建独立副本，预览内的提交明确禁用；没有虚假工作区或任务计数。

### 接口与依赖

- `inference.read` 兼容新增 `activePull: null | { operationId: string; model: string; phase: 'pulling'; progress: Record<string, unknown> }`。仅返回当前运行时、当前用户的活动拉取；实现与调用仍在 owner 内，无新增宿主方法。读取路径：`packages/topos-plugin-local-inference/src/node/control.ts` 的 `inferenceControl`。
- 两个清单各增加一个 `settings` / `panel` / `embedded` / `runtime` surface，分别为 `local-inference-settings`、`history-import-settings`，沿用 `settingsPlacement: pane`，分组分别 `model`、`data-security`。注册定义见各包 `src/settings-surface.ts`；组合根 `src/plugin.ts` 真实注册；编译入口均为 `dist/surface-app/embedded.js`，导出 `mountPluginSurface(element, client): () => void`。
- 各自声明 React 19.2.8、React DOM 19.2.8、antd ^6.6.0、公开 UI 与 UI SDK workspace 依赖；类型、Vite、React 插件、ESLint React 插件、Testing Library 和 jsdom 均沿用仓库已有版本。没有新增仓库外包，没有改锁文件。
- 为验证复用当前已安装包，在被忽略的 node_modules 中建立开发链接，不下载依赖。尚未重新安装生成 `.bin/vite`，所以标准 `pnpm --filter <包> build` 曾停在 vite 命令缺失；改用各包已解析的 `node_modules/vite/bin/vite.js` 执行同一配置验证。指挥统一安装锁文件后复验标准构建脚本。

### 本轮验证

- `pnpm --filter @topos/plugin-local-inference exec vitest run test/node/control.test.ts test/node/client.test.ts test/surface/inference-controller.test.ts test/surface/local-inference-settings.test.tsx test/surface/registration.test.ts`：5 文件、9 用例通过。
- `pnpm --filter @topos/plugin-history-import exec vitest run test/node/importer.test.ts test/surface/history-controller.test.ts test/surface/history-import-settings.test.tsx test/surface/registration.test.ts`：4 文件、5 用例通过。
- 两包的 `pnpm --filter <包> typecheck` 与 `lint` 均通过。只运行上述定向用例，没有跑全仓测试；本轮没有修改宿主与 ZIP 能力，因此未重复运行宿主测试。
- TDD：新控制器先运行因缺实现失败；活动恢复用例在旧读取响应上失败 1 条；取消与迟到状态交错用例先失败 1 条，修正后通过。组件用例覆盖实际确认/调用顺序与发布端缺席的禁用提交；注册用例核对清单与组合根接线。
- 变异：将服务读取的活动操作改为 null，1 条用例失败；将历史预览发布可用性判断反转，1 条用例失败。两文件均逐字节还原，随后上述 14 条定向用例全绿。
- 两包 `tsc -p tsconfig.build.json` 与各包 `node_modules/vite/bin/vite.js build --config <该包>/vite.surface.config.ts --mode embedded` 均通过，产物导出真实挂载入口。静态机械设计检查 `impeccable detect --json <两包的 src/surface>` 返回空问题数组。
- `sumi run check`：本轮通过，记录 `r20261127084056800-fdeb21`，delta，退出码 0。基准范围的其他包 control 提示均为 info，本轮没有修改这些文件。

### 仍需交接

历史发布端缺席属于真实阻塞；其他仍缺的包格式、版本差异、统一政策、迁移编排、可信安装器、退出证据、反馈草稿、退役元数据及引擎受控包端口，沿用上一轮未交付清单。它们不能靠这次依赖授权变为可执行界面。没有再次请求相同依赖批准，也没有新增待用户选择的问题。

指挥复验两页亮暗 1280×800、900/580px、键盘焦点/模态返回、减少动态；启用/停用插件时导航出现/消失；本机服务不可达、真实拉取/取消/占用删除、关闭重开恢复；选目录取消、空目录、不支持格式、扫描取消和来源文件变化、长正文与证据文本。没有监听端口、真机截图或 Rust 改动。偏离初稿的设置叶子归属见 `ux/index.md`，不声称完成原位贡献槽。
