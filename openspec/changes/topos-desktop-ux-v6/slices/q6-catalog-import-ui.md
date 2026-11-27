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
