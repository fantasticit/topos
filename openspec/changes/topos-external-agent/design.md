# 外部 Agent 设计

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
