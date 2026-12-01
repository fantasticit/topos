# 梅莉：本机 Codex / Claude Code 作为「执行引擎」接管方案

## 用户裁决（2026-11-30）

- 路线：会话宿主——CLI 持有自己的 thread/session（工具、配置、压缩、续接与原生一致）；梅莉持有会话记录、审批、审计与交接。
- 默认权限：工作区可写、越界询问（弹梅莉审批卡，写审计）；可切只读 / 完全放行。
- 不默认另建 Git worktree：直接在工作区改；隔离分支 + 审阅合入保留为可选项。
- 移除「@提及派发」：统一从 composer 模型下拉选择执行引擎。
- 目标：用户在梅莉里用 Codex 就像在 Codex 里用 Codex。

## 现状根因（已抽查）

- 模型下拉的本机客户端（topos-model-catalog/src/local-model-transport.ts）是纯文本模型：禁工具/会话/审批，每轮重放全文。
- @ 外部 Agent（topos-plugin-external-agent）：入口是 @ + 任务语义；codex.ts:77 approvalPolicy 'never' + danger-full-access；Claude bypassPermissions；每轮新起子进程。
- 「无法读取运行时配置/未授权任何操作」：surface/entries/grant.tsx:24-29 吞掉 external-agent.list 任何报错为固定文案；真实错误来自 topos-host/src/plugin-call-rpc.ts（插件未激活 / surface 会话校验失败 / 程序授权失效）。程序授权按可执行文件 sha256 固定（process-grant-rpc.ts），本机 codex 已升到 0.171，疑似授权失效——需真机核实。
- 「处理记录」为空：AppTranscript.tsx isProcessRow 把每轮「本轮执行信息」脚注卡（conversation-message.ts externalTurnFooterEvent）当过程行；turn.tsx 读不到时返回 null。
- 任务列表无执行者：work-execution.ts externalWorkAssignee 未填 ref；topos-plugin-work/src/view.ts 只能显示 extKind。

## 架构

平台只加中性原语（无插件名）：

1. manifest 声明 `sessionEngines`（id/title/list/models control、brandIcon、permissionLevels），协议次版本递增。
2. ComposerModel 下拉增加「执行引擎」分组（已有 groups/renderSourceIcon），选中写入 session.submit annotation，插件 session-input claim → holdSession（原语已存在，topos-plugin-node-api/src/session-input.ts）。
3. PluginSessionControl.ask 支持 PermissionRequest（今天只接 InputRequest），复用宿主审批卡、approvalMode、审计账本。
4. 会话级执行者身份：会话头与任务列表用 work 的 ref。
5. 结果类实例卡（如 placement 'footer'）不计入处理记录。
   插件侧（只在 external-agent 内）：

- ProviderEvent 扩为 text / thinking / tool.start|progress|end（exec/write/other，带 diff）/ approval.request / usage / session / terminal；适配器直接产出。
- 每个被 hold 会话一个常驻进程（Codex app-server；Claude -p stream-json 输入输出），空闲回收，resume 重建，崩溃回落每轮进程。
- 权限映射：只读→codex read-only / claude plan；工作区可写询问→codex workspace-write + 按需审批 / claude default|acceptEdits + --permission-prompts host；完全放行→现状。
- 授权粒度「引擎 × 工作区 × 权限档」；CLI 升级导致摘要变化时给出可点击的「重新授权本机程序」。
- thread/session id 存 session-binding.ts。
- 本机文本模型路径（local-client）暂保留，下拉中与执行引擎分组区分；LOCAL_CLIENTS 写死名单登记为治理债务。

## 能力对照（与 CLI 原生）

支持：续接 session、流式正文、命令实时输出、Codex 文件 diff、中断、工作目录=工作区、模型与推理强度、用量、沿用 CLI 自带配置。
部分：思考（Codex 仅推理摘要）、Claude diff 需自算、审批（协议细节待 `codex app-server generate-json-schema` 与 Claude 控制协议核实）、运行中插话、斜杠命令、附件、上下文占用、历史浏览。
不支持：TUI 专属交互。

## 分阶段

- P0 止血（与 R29 第 4/5/6 项重合）：透传真实报错并区分三类、脚注卡移出处理记录、补执行者 ref、统一授权文案。
- P1 引擎入口：sessionEngines 声明 + 下拉分组 + 整会话 hold + 引擎×工作区授权一次 + cwd=工作区；移除 @ 派发入口。
- P2 结构化事件与常驻进程、协议中断、Claude diff、用量小计。
- P3 审批回路（PermissionRequest 接宿主审批卡与审计，超时默认拒绝）。
- P4 斜杠命令、附件、切换引擎摘要交接、收回给梅莉。
  验收：真实 CLI 冒烟 + 录制 JSONL 回放契约测试 + 变异检验；平台中性词表门禁保持通过。

## 2026-11-30 参照 Cindy 后的修订裁决

**参照 Cindy 的执行引擎裁决（2026-11-30，用户：「cindy…代码是开源的，这个功能可以抄他的」）：** Cindy 与 Topos 同为 Apache-2.0，可搬代码（附 NOTICE、修改声明、去 cindy 标识）。

- 下拉心智：照 Cindy「模型优先」，每个模型行挂引擎图标，按来源自动配引擎（openai→Codex，anthropic→Claude Code），推翻原「执行引擎单独分组」。
- Claude 驱动：用官方 @anthropic-ai/claude-agent-sdk（用户接受其商业条款许可）。
- CLI 来源：用本机已装的，不内置锁定版本；靠版本门控提示。
- 订阅额度显示（来源 %、额度条、底部剩余）进本期，数据走 CLI 官方接口（codex account/rateLimits/read；claude get_usage / rate_limit_event）。
- 权限档：只读 / 越界询问（默认）/ 自动（CLI 原生 auto）/ 完全放行。
- 命令输出实时显示（比 Cindy 多做，订阅 outputDelta）。
- Codex：单个常驻 app-server 多 thread，出错退役重建后 thread/resume。
  调研全文：会话 scratchpad cindy-cli-dispatch.md（临时，需落 openspec）。
