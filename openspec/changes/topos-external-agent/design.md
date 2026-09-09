# 外部 Agent 设计

## v8：本机 CLI 发现与默认模型

用户确认已安装新版 CLI，检测证据为 Claude Code 2.1.263 已登录、npm Codex 0.153.4，并且 Codex App Server 的 model/list 包含 gpt-6-astra。旧宿主 PATH 未包含 Claude 原生安装目录，预览 Codex 档案仍指向旧 WinGet 程序。

裸命令优先使用部署 PATH，找不到已知 Claude/Codex 时再检查用户默认安装位置；不检查当前任务目录，显式绝对路径保持原样。Windows 无扩展名命令按 PATHEXT 选择可执行入口，跳过 npm 同名 Unix 脚本。内置 Codex 档案默认模型为 gpt-6-astra，不重写用户已保存的自选模型。此次没有界面结构或交互修改。

## v7：执行过程与生成文件留在当前对话

2026-09-08，状态：实现前初稿。截图暴露三处未接线：工具观察只有日志、文件已写入任务目录却未进入预览资料库、内部执行会话被广播成普通侧栏任务。对照 Clowder 的 App Server 事件映射，将命令与文件变更映射为现有工具行；原始观察继续存档，已展示帧持久保存并可重放。回复按 Provider 消息分段，避免过程说明与最终回复挤成一段。

侧栏只保留用户对话；内部执行会话保留日志和绑定，不广播到用户列表。旧版已生成的内部会话按持久任务绑定识别并隐藏，不删除任何用户任务。生成文件在写入完成后立即发布可预览快照，归属父对话和对应执行轮次；旧任务按已记录的文件变更补建入口。文件读取必须核对真实路径在任务目录内，外部链接不因此全面放行。产物保留明确的源文件路径以支持当前文件状态检查和打开位置，不把外部源文件伪装成 out 目录交付物，也不复制回 Git 原检出目录。

当前对话复用现有工具行、文件卡片、HTML 预览和下载；移除重复的底部外部状态条，将执行详情和 Git 差异入口收进对话内。未产生文件时不摆空文件卡；失败保留有效输出和已生成文件，显示具体原因。标准按钮支持 Tab、Enter，折叠保留焦点；窄窗口预览纵向展开，亮暗主题复用现有 token。历史共享仍只取可见回复，不混入工具原始输出。

实现补充：文件以可选 `ArtifactOrigin.sourcePath` 保留宿主核验的真实来源，正常 out 交付不变；外部源文件只提供打开位置、预览与下载，不借用 out 专用删除器。`canDeleteFile: false` 经资料库解析到达界面，服务端也拒绝该删除入口。父会话以 `hasExternalTasks` 标记已有外部执行，因此隐藏内部会话后仍可在无主模型时访问历史。呈现重放携带原 instructionId 归组，网络去重仍使用外层 replay runId/seq；正文首分片先留定位帧，完成时以完整替换帧保留位置。

可编辑源：[v7 HTML](assets/ux-live-files-v7.html)。以下是设计图，尚未实现，未声称用户已逐图确认。

![V7-1 当前对话的执行过程与文件预览](assets/live-files-light-v7.png)
![V7-2 暗色窄窗口运行态](assets/live-files-dark-narrow-v7.png)
![V7-3 失败保留已生成文件](assets/live-files-error-v7.png)

## v6：同一对话共享历史

2026-09-08，补充用户要求：同一对话交替 @Codex、@Claude Code、再 @Codex 时，接收方应获得此前可见对话。参考 Clowder `services/context/ContextAssembler.ts` 的发送前历史组装做法。本轮只调整执行与日志链路，无界面改动，沿用 v5 UX。

外部任务继续各自复用 CLI 会话和工作树。插件组合服务在每轮实际执行前，从任务绑定的工作区和父会话 EventStore 读取可见正文。读取发生在排队放行之后，因此同一任务前一轮的结果先投递，再成为后一轮上下文；不同任务仍可并行，尚未结束的回复不提前共享。终态通知晚于结果持久投递，用户看到完成后切换对象时，该结果已经可读。

原生用户正文、Topos 回复和已结算的外部输入/回复按日志顺序提供。外部指令从 result 新增的 `inputText` 读取，并与具名回复组成一组；不读取原始 @ 输入作为待执行历史，避免已撤销或排队指令混入。失败、取消轮次的有效输出带终态标记。升级前结果仍共享已保存的回复；旧事件没有交付输入字段时不猜测原指令。系统提示词、隐藏推理、工具原始输出、凭证配置和其他会话均不读取。

历史为带作者与角色的 JSON 快照，与本轮 `instruction` 分开；明确历史仅作参考且可能与 CLI 自身历史重叠。最多保留最近 80 条、序列化消息不超过 32,768 字符；单条正文超过 8,192 字符保留首尾。省略数量明示，本轮指令完整保留。工作项和队列继续展示原指令，真正交给 Provider 的完整文本在 `input` 事件先行持久化，大内容沿用 BlobStore 溢出；不会把历史包装再次作为用户正文存回父对话。

这是对话文本共享，不会把两个 Agent 的工作树文件自动合并，也不转移外部 CLI 未公开的内部上下文。主 Agent 自主委派及固定引擎独立会话保持既有输入策略。

## UX v5：实测反馈与直接授权

恢复修复只操作持久工作账本，不对未载入的会话发布运行帧，也不启动执行器。正常执行继续使用带发布的最外层 WorkStore；再次打开会话后正常生成工作快照。编辑权限切换不视为正文编辑，恢复的 @ 对象在输入和连续发送时保持稳定。

2026-09-08，状态：实现前初稿。用户明确「@ 并发送即给本次任务权限」，因此本版覆盖旧版直接 @ 入口的二次审批约定；主 Agent 自主委派和非交互 CLI 的授权策略仍分别成立。直接提交继续冻结任务、目录和档案，并记录授权来源与指纹，不生成永久放行规则。无人值守 preapproval 不冒充直接用户操作。

模式为 Operate，沿用现有主题与控件。紧凑状态条与输入框对齐，展示 Agent、阶段、任务摘要及配置/详情按钮。失败正文即时出现在对话内。插件页提供独立「外部 Agent」标签，@ 菜单、目录区和失败条均直接定位该标签。发送前常驻说明「发送即授权本次任务」，不再反复弹审批。

可编辑源：[ux-feedback-v5.html](assets/ux-feedback-v5.html)，根因见 [diagnosis-v5.md](diagnosis-v5.md)。以下图片在本版界面实现前保存，不冒称用户已逐图确认。

![V5-1 失败与状态条](assets/feedback-error-light-1200-v5.png)
![V5-2 执行与直接发送](assets/feedback-running-dark-1200-v5.png)
![V5-3 配置标签](assets/feedback-config-light-1200-v5.png)
![V5-4 暗色窄窗口](assets/feedback-config-dark-600-v5.png)

## UX v4：在当前对话中 @ 执行者

日期：2026-09-08。状态：实现前设计初稿；用户已明确交互方向与每条消息只指定一个 Agent，尚未单独确认本版图片。v4 替代 v1–v3 中先创建独立外部会话再提交任务的主要入口；配置和差异管理继续保留。

参考 Clowder 的 `packages/web/src/components/ChatInput.tsx`、`ChatInputMenus.tsx`：光标处输入 @，候选菜单贴着输入框弹出，方向键选择、Enter/Tab 确认、Esc 关闭，选中后继续输入并发送。借鉴交互而不复制其品牌、角色或业务概念。

- 主入口是现有对话输入框。@ 候选在文件引用之外新增执行者分组，包含启用的外部档案及返回 Topos 的选项；每条消息一个执行者。
- 选择后显示明确的 @Agent 标识及执行目录，在同一个输入框提交。后续可继续当前执行者，也可再次 @ 切换。切换不改变现有平台会话的引擎绑定，不迁移 Provider 历史；每个外部执行者保留独立任务会话和工作树。
- 用户消息、授权请求、Agent 输出和任务状态留在当前对话。日志标明实际执行者，外部任务详情和差异是消息附近的次级动作，不要求跳转页面才能继续下发指令。
- 外部指令在 Topos 主模型校验之前路由；没有主模型仍能 @ 外部 Agent。未选择外部执行者时继续原生流程。输入区不提升原生提交权限。
- 授权仍按任务冻结实际目录、Git 基线、Provider 档案和权限。@ 选择本身不授权、不启动；待授权、拒绝、取消、运行队列和错误在当前对话内处理。
- 默认执行目录为当前工作区的文件目录，可在发送前修改。再次指向同一执行者与项目目录时复用其外部会话；不同目录属于新任务。切换 Agent 不自动共享另一工作树尚未合入的修改。

可编辑源：[ux-mentions-v4.html](assets/ux-mentions-v4.html)，渲染脚本：[render-mentions-v4.mjs](assets/render-mentions-v4.mjs)。模式为 Operate，沿用现有象外主题与输入框交互。

![M1 @ 候选](assets/m-menu-v4.png)
![M2 直接提交](assets/m-selected-v4.png)
![M3 对话内授权](assets/m-authorization-v4.png)
![M4 回复与继续](assets/m-reply-v4.png)
![M5 同一对话切换执行者](assets/m-switch-v4.png)

亮暗主题与窄窗口见 spec。以下旧版 UX 保留作为设计过程记录，主要入口已由 v4 替代。

### v4.1：队列目录与候选异常状态

2026-09-08，在对应状态实现前补充。原生运行期间排队的外部指令，编辑正文时显示并锁定排队时的目录，避免界面提供不会被队列保存的目录变更。候选列表分别显示加载、读取失败和无启用档案；读取失败提供重试及插件配置入口。

![M6 队列正文编辑](assets/m-queue-v4.png)
![候选加载](assets/m-menu-loading-v4.png)
![候选读取失败](assets/m-menu-error-v4.png)

## 架构裁决

v4 增补：父对话保持原生平台会话，每个外部档案与规范化项目目录匹配独立任务，授权与工作树归该任务。回复使用结构化执行者字段，宿主历史投影保留身份；CLI 读取已持久化的展示正文。主模型继续原样读取带完整包裹文本的结果事件。

文件引用从所属工作区或产物库解析，最多 16 份、合计 64 MiB；发送前在用户数据目录的 `external-agent/inputs` 创建独立副本，并记录实际交付的绝对路径。原生队列内部保存该次展开结果，未编辑时放行不重读源文件；修改正文使旧展开结果失效，放行并授权前重新解析。内部副本信息不进入对外队列快照。副本保留便于追查，首期没有自动回收。

- 新增 `@topos/plugin-external-agent`，依赖 core 与 plugin-work。Provider 与协议解析留在插件。
- 双向进程端口由插件定义，Node 提供方由 CLI 和 host 组合根显式创建。
- Codex 使用 app-server 的 stdio JSON-RPC；Claude Code 使用 print 模式的 stream-json，
  输入通过 stdin 传入，后续轮次按精确会话标识恢复。
- 外部任务绑定独立平台会话、工作项与执行目录。生命周期归属会话，主模型轮次结束不取消任务。
- 配置在用户 DocStore 的 `topos.external-agent` 命名空间；事件只追加，查询索引使用 DocStore，
  大输出使用 BlobStore。只记录实际发送与接收到的信息，不声称重建外部 CLI 的内部上下文。
- 结果进入主模型之前，将完整包裹文本写入扩展事件；投影原样读取。
- 授权冻结任务、Provider 档案、路径、Git 基线与权限，授权仅在当前宿主生命周期内有效。
  拒绝授权不得创建工作树或启动 Provider。已有一般审批规则不能隐式批准外部任务。
- Git 从选定目录当前 HEAD 创建独立工作树，不复制源目录未提交修改。
  同仓库的创建和合入使用公共目录与跨进程锁；非 Git 重叠目录串行。
- 差异包含提交、已跟踪修改与未忽略新文件。合入重新核对预览指纹与目标状态，
  运行正常 hooks，冲突保留现场，不自动推送、清理工作树或分支。
- 直接外部会话在原生主模型校验之前分流；开始后引擎与目录固定。

## 首期边界

不迁移既有 CLI 会话，不跨引擎转换历史，不向外部 Agent 暴露 Topos MCP，
不引入 PTY、Claude 后台模式或 Codex 进程池。认证只复用 CLI 自身配置与登录态；
不注入 Topos 模型凭证。重启不能确认所属进程的任务记为中断，不重放输入。

## 协议依据

- [Codex App Server](https://learn.chatgpt.com/docs/app-server)
- [Claude Code 程序化运行](https://code.claude.com/docs/en/headless)
- 参考本地 Clowder 的 Provider 适配模式，保留 Topos 的插件、作用域和工作项边界。

## UX

初稿 v1，2026-09-07，状态：设计初稿，已在界面实现前归档，未经用户单独视觉确认。
可编辑源：[ux-draft.html](assets/ux-draft.html)，重绘脚本：[render-draft.mjs](assets/render-draft.mjs)。
采用现有 DESIGN.md 的灰阶、语义色与亮暗 token。行为依据已经确认的任务方案。

![S1 配置](assets/s-config-v1.png)
![S2 引擎选择](assets/s-engine-v1.png)
![S3 任务授权](assets/s-authorization-v1.png)
![S4 执行详情](assets/s-execution-v1.png)
![S5 差异合入](assets/s-diff-v1.png)

完整交互与验收映射见 [spec](specs/external-agent/spec.md)。

### UX v2：首次使用的外部引擎入口（实现前更新）

2026-09-07，状态：初稿，未标记为用户视觉确认。S2 增加首次模型配置页的「使用外部 Agent」入口，选择外部引擎后允许进入会话与插件配置，原生会话仍要求主模型。新建对话框承载引擎、目录和可选首条任务；后续消息沿用提交与停止入口。取消返回原位置，不授予执行权限。其余 S1、S3–S5 的布局、权限范围和交互约定沿用 v1。

![S2 引擎选择 v2](assets/s-engine-v2.png)

可编辑源：`assets/ux-draft.html`；v1 源保留在 `assets/ux-draft-v1.html`。此条记录归档时，正式组件尚未开始实现。

## UX 初稿 v3：detached HEAD 的合入目标

在实现目标分支选择控件前补充 S5：初次预览列出可用本地分支；选择分支只刷新预览，确认合入时才检出。更换目标清除已审阅状态。亮暗主题沿用语义 token，窄窗口纵向排列，键盘通过原生选择框操作。错误状态包括分支被其他工作树占用、目标变化和未提交修改。

![S5：选择合入目标](assets/s-diff-v3.png)

## CLI 执行中追加指令

既有终端忙时提交会被拒绝。本变更在会话接口提供可选追加端口，仅外部会话装配该端口；回车直接进入持久任务队列，停止取消尚未执行的指令。追加输出继续使用当前终端事件流，平台历史仍按实际输入与 Provider 轮次记录。原生会话沿用既有行为。

![CLI 队列初稿](assets/s-cli-queue-v1.png)

## 前端公开复用边界

外部会话复用 conversation 公开导出的 ComposerAnswer、ComposerQueue、SubmitError、ComposerDockProps、useDockHeight 和请求/运行状态函数；快捷键匹配只从 preferences 的公开 model 入口取得。依赖方向为 external-agent → conversation / preferences，conversation 不反向引用外部引擎。应用组合根负责端口、会话选择与导航。Modal 统一经过 AppOverlay 注册，旧宿主未声明外部能力时不挂载管理面。

## 持久性与进程所有权

任务事件以完整状态快照作为查询索引的恢复依据，先追加事件，再写 DocStore 索引。索引丢失时从已发布的会话绑定发现任务；无法确认原宿主仍管理的非终态恢复为中断，清空尚未执行的指令，之后必须重新授权。此过程不会重放最初已交付的任务。任务索引、绑定、工作项、事件和收件箱按用户/工作区隔离，缓存键也包含工作区。

同一任务由一个宿主生命周期拥有。仍存活的另一个宿主不能追加、取消或合入该任务，明确提示回到原宿主操作；首期不实现跨宿主进程接管。非 Git 任务采用共享数据目录内全局串行，保守覆盖重叠目录。Git 按任务工作树串行，同仓库创建和合入另有公共目录锁。工作树根不能放在源仓库内部。

Windows 先把监督进程加入带 `KILL_ON_JOB_CLOSE` 的 Job Object，再允许它启动外部 CLI；Provider 主进程退出后监督进程仍存活，直到宿主清理整个 Job。一般 cmd 包装器使用 cross-spawn，无法保证原样交付的特殊参数在任何进程启动前拒绝。Unix 监督进程使用独立进程组。双向通信和清理实现都通过宿主传入的插件端口，core 的一次性 ProcessRunner 不变。

使用步骤见 [插件说明](../../../packages/topos-plugin-external-agent/README.md)，实现对照和实际边界见 [验收记录](verification.md)。

外部 CLI 启动也清理调用者的 GIT_* 环境变量，避免从 Git 钩子启动 Topos 时让 CLI 的 Git 子进程仍绑定原仓库；本机 CLI 登录目录与 PATH 保留。临时仓库测试和验收脚本采用同样的环境隔离原则，不通过停用 Git hooks 规避夹具问题。

## UX v9：消息内的执行信息与完整产物（2026-09-08）

状态：实现前初稿。参考 Clowder 的消息操作、InvocationPromptCaptureInspector、CatTokenUsage；沿用 Topos 原生产物预览。取消底部逐 Agent 的「执行记录与差异」，执行信息入口归属具名回复，侧面查看已记录的完整交付内容、用量与日志；Git 差异作为次级页签。多轮按指令区分，未报告 token 明示未知，缓存读入不重复计入总输入。用户任务和内部容器不重复计数。工具参数完成后显示实际 JSON，流式阶段合并分片，终态等待持久内容完成。

![V9-1 亮色消息与详情](assets/conversation-light-v9.png)
![V9-2 暗色窄窗口](assets/conversation-dark-narrow-v9.png)

设计源：[可编辑 HTML](assets/ux-conversation-v9.html)。V9-1 对应产物/交付内容/用量/终态，V9-2 对应窄窗与暗色。按钮可 Tab 聚焦与 Enter 打开，详情 Esc 返回原按钮；长路径和 JSON 换行。错误保留内容与重试入口，未知用量不显示零，非 Git 不显示合入入口。此图为设计初稿，不是实现截图。

## UX v10：外部思考流可见（2026-09-09）

状态：实现前初稿；复用既有 ProcessCard 思考折叠区和执行信息入口。外部轮次启动即明确执行者，Claude 已公开的 thinking_delta、Codex 已公开的 reasoning summary 进入独立思考区，正文/工具仍按原路径显示。思考不并入最终回答、复制正文和跨 Agent 历史。结束/取消/中断一并收束并可重放。签名、估算遥测和未公开内部推理不显示。键盘可展开/收起；亮暗窄窗沿用 v9 和原生组件。

![V10-1 思考阶段](assets/thinking-v10.png)

可编辑源：[UX HTML](assets/ux-thinking-v10.html)。该图为事前交互草图，示意文本不是真实 Agent 输出。

## UX v11：文件版本、用量与预览栏（2026-09-09）

状态：实现前初稿。参考 Clowder 的短数字输入/输出与缓存占比，复用当前主题；计数精确值可通过提示和执行信息读取。不估算费用，不把缺失用量显示为零。逐消息用量按消息 ID 去重，零值汇总不覆盖非零消息事实；已存记录重新对账。文件沿版本替代关系只展示最新版本，不删除快照、不按同名误合并不同文件。预览始终优先真实文件名，下载/打开位置/关闭保持横向同一行，窄窗缩略长名、按钮不换列；键盘焦点/Tooltip沿原生控件。

![V11-1 亮色](assets/files-usage-light-v11.png)
![V11-2 暗色窄窗](assets/files-usage-dark-narrow-v11.png)

[可编辑源](assets/ux-files-usage-v11.html)。图片为设计初稿，数字为示意。空态/读取失败仍显示原错误反馈，旧快照保留可查；下载使用真实文件名。

## v12：Gemini CLI（2026-09-09）

状态：实现前初稿。用户明确追加Google Gemini，扩展原首期两执行者范围；复用当前独占功能分支。参考本机Clowder GeminiAgentService/gemini-event-parser的CLI载体，与Google官方headless/configuration文档交叉核验。只接Gemini CLI，不引入Antigravity载体。

启动采用非TTY stdin完整输入、stream-json和任务授权后的approval-mode yolo；精确UUID恢复，取消清理受管进程树。正文/工具/文件/用量沿现有通道，成功必须同时有成功result和正常退出；警告不作失败，错误与未知事件保留。Gemini协议未公开思考流时只展示真实执行状态，不伪造思考内容。

配置新增Gemini内置档案及恢复入口、安装/登录指引和可选模型；默认不覆盖CLI自选模型。现有保存的档案不自动改写，用户可添加Gemini，本机预览通过管理接口添加。沿用一次@发送即本任务授权、跨执行者已结算历史共享、工作树隔离与手动合入。无可靠免模型认证查询时明确显示认证状态未知，不把help成功当已登录。

![V12-1 Gemini入口](assets/gemini-light-v12.png)
![V12-2 暗色窄窗口](assets/gemini-dark-narrow-v12.png)

[可编辑源](assets/ux-gemini-v12.html)。草图为示意状态，非实现截图。沿用亮暗主题、键盘@选择、Esc关闭与长路径换行。官方依据：[headless](https://geminicli.com/docs/cli/headless/)、[认证](https://geminicli.com/docs/get-started/authentication/)、[配置](https://geminicli.com/docs/reference/configuration/)。

### v12 补充：cc-switch 检测与 Gemini 任务信任

参考 cc-switch `src-tauri/src/commands/misc.rs` 的检测次序：显式路径和 PATH 中实际默认安装优先，只有未命中才扫描用户安装目录（npm、fnm、nvm、Volta、pnpm、Bun及Unix常见目录）。不启动登录shell、不自动运行WindowsApps别名、不搜索任务目录。显式路径缺失保留ENOENT，已有程序的版本/环境失败标为不兼容，不静默改用旧安装。来源：https://github.com/farion1231/cc-switch/blob/main/src-tauri/src/commands/misc.rs 。

本机真实Gemini 0.59.0试运行显示未信任目录会覆盖yolo为default。采用CLI已公开的`--skip-trust`，只信任当前CLI会话的实际执行目录；仅在Topos任务已授权后设置，不修改用户trustedFolders.json或生成永久放行规则。help检查将此能力列为必要条件。官方依据：https://geminicli.com/docs/cli/trusted-folders/ 。实际输入继续完整走非TTY stdin（无额外提示词拼接），认证仍由CLI自身负责。

## v13 · 外部 Agent 配置精简（2026-09-09，设计初稿）

![S13 亮色配置初稿](assets/agent-settings-light-v13.png)
![S13 暗色窄窗初稿](assets/agent-settings-dark-narrow-v13.png)

可编辑源：[ux-agent-settings-v13.html](assets/ux-agent-settings-v13.html)。本轮延续现有外部 Agent 功能，仅调整配置面，参考 cc-switch 的状态分层与按需说明，沿用项目主题和 Ant Design 控件。

- 标题下使用状态灯与短标签，版本独立弱化并保留完整值提示。可用为绿色，认证未知/未登录/兼容性异常为注意色，未检查/停用为中性色；不能只凭颜色识别。检查中给明确反馈，异常详情可点击或键盘展开。
- 保留程序路径、可选模型；模型留空沿用 CLI。启用开关移到卡片标题，保存前为草稿。改变程序路径使旧检测结果失效，避免显示旧程序可用。
- 卡片底部固定单行：更多、检查、保存。安装登录和移除配置进入更多菜单；移除配置先确认，取消不写入。检查沿用保存并检测当前配置的行为；请求期间禁止重复操作与修改，保存成功后按钮回到禁用并给短反馈。
- 页面说明只留一行，授权范围、非强制沙箱及模型问题说明移到“使用说明”，不修改发送授权逻辑。
- S13 覆盖亮色宽屏、暗色430px单列、长路径截断但可编辑、版本长文本提示、未检查/停用/检查中/异常、空配置恢复入口、Tab焦点/Enter菜单/ESC返回。未确认认证不能显示可用。
