# Q2 界面实现 B 回执（部分完成）

日期：2026-11-27。本轮未提交、未推送，未改依赖或锁文件。gallery 原稿完整保留，产品代码不引用 gallery。

## 已接线的界面与入口

| 场景                     | 产品入口                                                      | 能力与结果                                                                                                                                                                                                  |
| ------------------------ | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q2-19 / G19 脚本自动化   | 侧栏「自动化」→新建/编辑→执行方式→本机脚本                    | `automation.read/save` 保存脚本、逐行参数、有限超时与前检；原有运行一次/调度执行真实脚本。任务详情/运行记录→执行输出→读取记录、刷新、取消此自动化的全部在途脚本。取消等待结算，不自动重跑。                 |
| Q2-20 / G20 外部事件草稿 | 侧栏「自动化」→本机配置→外部事件                              | `automation.webhook-draft.read/save` 按工作区和真实修订保存事件名称；保持未连接，无接收地址、监听器或启用假动作。                                                                                           |
| Q2-21 / G21 模板与绑定   | 侧栏「自动化」→本机配置→本机模板；新建/编辑→执行方式→运行目标 | `automation.template.list/save/instantiate` 保存独立快照并创建默认停用实例；绑定选项为每次新建、复用专用、已有任务。已有任务从公开 `conversation.list` 读取，按工作区筛选，缺目录显式降级，不展示原始身份。 |

普通编辑链此前会丢弃能力层的 execution/precheck/binding。本轮补齐回执解码、载荷到草稿、草稿到载荷三个接缝，复用同包 `executionFields` 校验。无效路径拒收；脚本、前检和已有任务绑定要求选择工作区。普通任务原有流程保留。

脚本输出通过 `automation.execution.read` 读取，不将概览状态误当输出；非脚本运行显示无本机脚本记录。取消调用 `automation.execution.cancel({taskId})`，按钮明确说明整个自动化的取消范围。

## 公共接口与文件

没有新增平台契约、RPC 方法、注册槽或跨插件调用。所有操作消费实现 A 已登记的公开控制方法。

- `src/surface/model/automation-draft.ts`：`AutomationDraft` 增加可选 execution/precheck/binding；转换与验证沿真实编辑入口使用。
- `src/surface/ui/AutomationPane.tsx`：可选 `configuration` 与 `executionBridge` 接缝，由现有 `entry.tsx` 和 `standalone.tsx` 两个真实入口提供；不导入样例组件。
- `src/surface/ui/AutomationExecutionFields.tsx`：脚本、前检、任务绑定控件；`AutomationEditorContext.sessions?` 是公开会话目录的窄投影。
- `src/surface/application/use-binding-sessions.ts`：使用 surface 的公开任务目录，失败不伪造候选项。
- `src/surface/ui/AutomationLocalConfiguration.tsx`：本机模板与事件草稿，保存互斥、CAS、失败保留输入。
- `src/surface/ui/AutomationExecutionRecord.tsx`：真实记录、刷新与取消。
- 所有路径相对 `packages/topos-plugin-automation/`。新样式只用产品 token；无新动画；页面沿用集合壳和现有窄窗布局，没有自造设置导航。

## 未完成与阻塞

其余 9 个界面未实现：工作区资料、交互终端、改动审查、侧边追问、开发偏好、SSH 本机配置、文档制作、邮件草稿、技能整理。不是已完成界面的未连接态，不能计入本轮完成项。

原因：它们所属的 7 个能力包均未声明 React、React DOM、antd、`@topos/ui`、`@topos/plugin-ui-api` 界面依赖，也没有真实 surface 构建入口。共用约束明确禁止未经批准新增依赖；当前批准项仅 PTY 与 ZIP。已通过异步问题申请「只声明仓库已有界面依赖、不引入新库、不改锁文件」，尚未收到授权，因此没有违规修改 package.json，也没有绕用平台或 gallery 的依赖。按用户的阻塞处理要求记录并结束，不反复尝试。

涉及包：terminal、development、side-inquiry、ssh、document-workshop、connector-netease-mail、learning。获准后应分别在 owner 内新增 surface/设置贡献与构建入口，不能把这些界面移到平台。

## 设计证据与偏离

已按 gal2/report.tsv 核对映射，查看本轮实施的 q2-15（绑定）、q2-16（脚本）、q2-25（事件）亮暗图。gallery 不改，作为已审阅设计记录。

实现沿用已有自动化列表/详情与真实编辑弹窗。模板和外部事件收在「本机配置」页签；不复制样例列表和假运行记录。能力层仅支持事件名称草稿，因此不实现原稿中的目录条件/后续动作/启用事件；仅保留真实可保存字段。执行方式和绑定位于同一编辑弹窗，不新增平行编辑器。页头使用集合壳同排标题与操作，补齐既有页面边距 token，提示使用中性说明文字，无 info Alert。

## 验证记录

```sh
pnpm --filter @topos/plugin-automation typecheck
pnpm --filter @topos/plugin-automation lint
pnpm --filter @topos/plugin-automation exec vitest run test/surface/ui/automation-local-configuration.test.tsx test/surface/ui/automation-editor-dialog.test.tsx test/surface/ui/automation-pane.test.tsx test/surface/model/local-execution-roundtrip.test.ts test/surface/data/automation-commands.test.ts test/node/configuration-control.test.ts test/node/script-runner.test.ts
pnpm --filter @topos/plugin-automation exec tsc -p tsconfig.build.json
pnpm --filter @topos/plugin-automation exec vite build --config vite.surface.config.ts --mode embedded
node ./node_modules/@fantasticit/sumi/dist/bin.js run check
```

- 初始两条回归用例均红：回执解码丢失脚本；越界脚本未被拒收。补接转换后通过。
- 变异：暂时删除 automationTaskOf 的 executionFields 展开，定向用例 1 失败、1 通过；随后从备份逐字节恢复并用 cmp 确认一致。最终复跑见本节末。
- 第一轮定向 7 文件 20 条通过，另补工作区归属用例，最终计数见末尾。无全仓测试。
- 嵌入构建首次因本包 dist 未产出，无法解析自身公开入口；按既有 build 顺序先 tsc 再 Vite 后退出 0。没有修改配置、依赖或解析守卫；antd 的 use client 提示属于既有打包提示。
- Impeccable 静态检查为 `[]`；它不作为视觉验收。首次 Sumi `PASS check#r20261127073315242-b31444`；最终检查记录见末尾。

## 指挥待复验

- 桌面真实入口亮暗、≤900px、长表单滚动、键盘焦点与 Esc、插件停用/卸载和工作区切换；本轮没有产品真机截图。
- 真实授权后的 Shell/Node 文件、语法检查、前检退出码 2、超时、运行输出、取消结算；缺授权/程序时必须显示失败，不应提示已运行。
- 双窗口模板与事件 CAS 冲突、目标归档/失权停用、模板实例默认停用、旧任务编辑后脚本与绑定不丢。
- 无 Rust 改动、无原生编译结论；未跑需监听端口的宿主联调。未新增外部连接能力。

最终定向结果：上述 7 个行为测试文件共 21 条通过；另执行 `test/package/surface-boundary.test.ts` 与 `test/package/standalone-surface.test.ts`，共 4 条通过。自动化包 typecheck/lint 均退出 0；最新 tsc 与 embedded Vite 构建退出 0（6341 个模块）。没有全仓测试或其他包测试。

检查过程说明：`check#r20261127073527478-265a2f` 因运行期间补写本回执而拒绝结果（输入变化），没有代码违规结论。已停止编辑后按 next 重跑同一 delta 检查；最终检查结果在交付消息与 Sumi 会话记录中核对。

停止编辑后最终 Sumi 返回 `PASS check#r20261127073700242-17df39`，tier=delta，退出 0，无 next。5 条 info 为集成分支既有受保护文件提示，本切片未修改这些文件。
