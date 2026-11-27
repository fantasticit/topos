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

## 解除阻塞后的实施（2026-11-27）

本节覆盖上一轮「其余 9 个界面等待依赖声明授权」的未完成状态。指挥已明确授权声明锁文件中已有的界面依赖；本轮只声明这些既有版本，未新增外部库、未改锁文件、未提交。

### 新增真实入口与接线

| 场景               | 用户入口                               | 已接能力                                                                                                                                                                   |
| ------------------ | -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q2-08 工作区资料   | 设置→偏好→工作区资料                   | 真实工作区名称；隔离目录创建/查看、任务引用建立/释放、脏目录与引用保护回收；安全点创建、差异预览、独立确认恢复。                                                           |
| Q2-10 交互终端     | 打开任务→工作栏「打开侧边栏」→终端     | 当前工作区/任务下的真实 PTY 列表、启动、增量输出、文本输入、尺寸调整、中断、等待退出后关闭；旧运行显示中断，输出缺口可见。                                                 |
| Q2-11 改动审查     | 任务→打开侧边栏→改动审查               | 真实 Git 状态与工作区/暂存区差异；整文件暂存/取消暂存；携带所审阅快照提交，保留 hooks 与签名，不推送远程。                                                                 |
| Q2-12 侧边追问     | 任务→打开侧边栏→侧边追问               | 显式粘贴来源、独立只读追问、取消、重新打开记录、刷新真实 outcome；成功后只填回原任务草稿，不自动提交。                                                                     |
| Q2-37 开发偏好     | 设置→偏好→开发偏好；设置→偏好→代码智能 | 前者管理本机 Shell；后者由独立 owner 探测已安装 TypeScript 服务、按修订启停与查询真实类型信息。                                                                            |
| Q2-56 SSH 本机配置 | 设置→偏好→SSH 本机配置                 | 主机草稿列表、添加/编辑/删除、CAS 保存；真实公钥校验与指纹。始终未连接，不探测主机、不读取私钥。                                                                           |
| Q2-66D 文档制作    | 任务→打开侧边栏→文档制作               | 文档草稿列表/重开、Markdown/HTML 编辑、按修订保存、根据明确正文生成、独立副本保存；Markdown 使用既有阅读组件，HTML 在禁止脚本和外部加载的 sandbox 中阅读。PDF 明确不可用。 |
| Q2-66M 邮件草稿    | 任务→打开侧边栏→邮件草稿               | 真实本机草稿列表/重开、收件人/主题/正文编辑、CAS 保存；始终未连接，无发送假动作。                                                                                          |
| Q2-68 整理为技能   | 任务→打开侧边栏→整理为技能             | 明确来源生成提案、列表恢复、刷新/取消、完整文件差异审阅与删除清单、显式确认后经技能 owner 应用；冲突撤销确认并要求重新审阅。                                               |

任务侧界面统一使用既有 `conversation-inspector` 贡献，设置使用 `settingsPlacement: pane`（preferences）。没有新平台专用路由，没有产品导入 gallery，没有消费 Q3 的侧栏分区原语。插件不可用时由原有目录与壳降级。各 surface 根使用真实宿主工作区/会话身份，并通过公开 report 与 ResizeObserver 上报主体高度，防止检视区停在默认 96px 后裁掉表单。

### 文件与公共接口

所有 UI 文件均位于对应 owner 的 `src/surface/`；贡献清单在 `surface/contributions.ts`，模块入口导出 `mountPluginSurface(element, providedClient?) -> Promise<dispose>`。各包的 `vite.surface.config.ts` 复用既有 embedded 构建工具，产物为 manifest 所列 `dist/surface-app/*.js`；包内的 `surface-basis.tsx` 仅使用公开 API，没有读取平台路径或复制主题色表。

新增恢复目录控制方法（统一通过各 owner 的 `plugin.call` / surface.callControl 调用）：

- development：`development.records({workspaceId}) -> Array<{id, document}>`，列出当前工作区的隔离目录与安全点；`src/control.ts`。
- document-workshop：`document-draft.list({workspaceId}) -> Array<{id, document}>`，只返回本工作区草稿；`src/control.ts`。
- side-inquiry：`inquiry.list({workspaceId,parentSessionId}) -> Array<{id,document}>`，先检查来源任务可访问，再按工作区和原任务过滤；`src/control.ts`。
- learning：`learning.list({workspaceId}) -> Array<{id,document}>`，只返回本工作区提案；重新打开时仍走 read 的重启中断投射；`src/control.ts`。
- code-intelligence：既有 `code-intelligence.probe({workspaceId})` 增量返回 `document`（当前配置与修订或 null），让设置页取得真实 CAS 修订；原 available/automaticDownload 字段保留。

上述记录信封的身份取外层 `id`，`document` 只携带修订/正文/时间。本轮同时修复既有自动化模板列表误从 document.id 取身份的问题：先用真实信封夹具复现失败，再修解码，模板实例化用例转绿。

平台改动仅 `packages/topos-app/src/shared/ui/PluginSurfaceIcon.tsx` 的通用语义图标映射（代码、目录、显示器、文件等），不包含插件身份或按插件分支。新 surface 最初使用过宽的短标识，边界守卫指出与平台既有通用词碰撞；改为更明确的工作面标识，未修改守卫或清理无关平台正文。最终 47 条定向边界检查通过。

### 与初稿的偏离及能力边界

- 任务右侧使用产品已有检视分区承载，不另建独立页面；工作区资料、Shell、代码智能与 SSH 沿宿主设置壳导航分组和图标。代码智能独立到其 owner 的设置项，避免终端插件代存其他插件偏好。
- 初稿的固定样例、附件表、设备信息和运行结果没有搬入产品。工作区名称/目录编辑沿用现有工作区管理；本 owner 只接已落地的隔离目录与安全点能力。链接打开方式沿用其原 owner；不显示不存在的保留输出开关。
- 终端为真实 PTY 的文本显示/输入模式，清理控制序列并明确说明完整屏幕控制程序的显示限制。没有新增锁文件中不存在的终端模拟库；不宣称实现完整 ANSI 屏幕模拟。
- 邮件不提供附件上传/发送；SSH 不生成密钥/发起连接；文档 PDF 预览不可用。对缺模型、缺本机程序、缺执行授权和缺技能 owner，显示失败/不可用而不是样例成功。
- 设置页不重复宿主总标题。提示使用中性文字和主题 token；没有新增动画或透明材质；≤900px 时操作行允许换行，长输出独立滚动。像素与键盘真机效果仍待指挥审阅。

### 验证与变异

受影响范围：新增 UI 的 8 个 owner 包、修复模板信封的 automation 包、扩展通用图标的 app 包。未跑全仓测试。

```sh
# 包集合：@topos/plugin-terminal、@topos/plugin-development、@topos/plugin-side-inquiry、
# @topos/plugin-ssh、@topos/plugin-document-workshop、@topos/plugin-learning、
# @topos/plugin-code-intelligence、@topos/connector-netease-mail、@topos/plugin-automation、@topos/app
pnpm --workspace-concurrency=2 --filter <上述各包> typecheck
pnpm --workspace-concurrency=2 --filter <上述各包> lint
# 每个新增 owner 分别只跑新增 surface 用例、surface-registration、activation 与相关控制/记录目录用例
pnpm --filter <owner> exec vitest run test/surface/<对应界面>.test.tsx test/surface-registration.test.ts test/activation.test.ts test/record-list.test.ts test/control.test.ts
# 具体存在的文件以各包 test/ 为准；邮件使用 local-drafts，开发审查另含两个界面用例
pnpm --filter @topos/plugin-automation exec vitest run test/surface/ui/automation-local-configuration.test.tsx
pnpm --filter @topos/app exec vitest run test/app/composition/settings-registration.test.tsx test/app/composition/settings-contribution-navigation.test.tsx
pnpm --filter @topos/plugin-acceptance exec vitest run test/package/platform-plugin-ownership.test.ts test/package/plugin-no-platform-path.test.ts test/package/plugin-cross-package-boundary.test.ts
node ./node_modules/@fantasticit/sumi/dist/bin.js run check
```

- 8 个 owner 的定向用例合计 36 条通过；app 设置/导航 5 条、自动化模板与本机配置 4 条、跨包边界 47 条通过。合计 92 条（后续单文件复跑不重复计数）。
- 核心变异：将 learning.list 的工作区过滤改成恒真，记录目录用例失败 1 条，明确读到了其他工作区记录；随后逐字节还原并以 cmp 核对，原用例及同包 UI/控制用例再次通过。没有放宽断言。
- 10 个受影响包 typecheck/lint 均通过。静态设计检测返回 `[]`。10 个新增 surface 的构建文件与挂载导出存在。
- 8 个 owner 的全部界面入口已用现有 Vite 配置编译；Shell/工作区资料两个设置入口另行指定 mode 构建。邮件首次构建缺少已声明依赖的 dist，按既有依赖顺序构建 mcp 后邮件构建通过，未改依赖源码。声明后本地缺少包级解析/可执行链接的，只链接到已安装版本（node_modules 忽略路径），没有联网安装；指挥统一 pnpm install 后应由正常安装生成。
- 既有 antd use client 打包提示未在本切片修改。早期钩子曾因临时 cwd 读取中断拒绝命令，显式工作目录核对正常后再运行，未关闭或绕过钩子。

### 待指挥复验

本轮无新的产品方向待裁决；剩余为设备与集成验证，不把它们记为已验收：

1. 统一 pnpm install 后构建发行物；确认全部设置 pane 和任务侧分区从真实清单出现，禁用/卸载后消失或按原壳降级。
2. 亮暗 1280×800、≤900px、长文件差异、分区自动高度、焦点和 Esc；本轮没有新的产品浏览器截图。
3. 真实 PTY 原生模块/本机授权、中文、尺寸调整、中断与关闭；当前文本模式不能替代完整屏幕终端验收。
4. 跨窗口 CAS、文件发布不确定回执、隔离目录脏状态与引用保护、真实 hooks/GPG、目标工作区失权、技能提案与目标发生变化的冲突恢复。
5. 真机模型配置后的追问/文档生成/技能生成；缺模型或依赖状态下仍应保留输入并指向恢复动作。未跑需监听端口的宿主联调；无 Rust 改动。

本轮最终 Sumi：`PASS check#r20261127091028098-179b36`，tier=delta，退出 0，无 next；5 条 info 仍为集成分支既有受保护文件，本切片未修改。回执中的设备待验不计为本地通过。
