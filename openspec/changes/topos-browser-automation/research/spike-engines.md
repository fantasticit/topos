# 引擎工具桥技术探针：Codex 0.171.0 与 Claude Agent SDK 0.3.333

探针日期：2026-12-02。本机：macOS arm64，codex-cli 0.171.0（ChatGPT 登录），Claude Code 2.1.335，`@anthropic-ai/claude-agent-sdk` 0.3.333。

标注约定：**成立 / 不成立 / 部分成立 / 未能验证** 四档；「实测」指本机跑出来的输出，「推断」指由实测推出、没有单独对照。

脚本在同目录 `spike-engines/`（`lib.mjs` 加六个入口），都可以直接 `node <脚本>` 复跑。日志写到系统临时目录的 `topos-spike-engines-logs/`，不进仓库。

额度消耗：Codex 真实对话 2 轮（上限 6），Claude 真实对话 3 轮（上限 3）。其余 Codex 实测全部用「假模型」完成：在 `thread/start` 的 `config` 里把 `model_provider` 指到本机一个 Responses 形状的 HTTP 服务，既能读到 Codex 发给模型的完整请求，又能用脚本化的工具调用驱动 app-server，不耗额度。

---

## 0. 结论先行

1. **Codex 线程级注入成立，进程参数策略不用放宽。** 启动参数保持 `['app-server']`，在 `thread/start` / `thread/resume` 的 `config` 里下发 `mcp_servers.<名> = { url }` 即可：服务被拉起，工具对模型可调，同一进程里两个线程各连各的路径段。
2. **但有一个设计稿没提的硬坑：系统代理。** 本机开着系统 HTTP 代理，Codex 连 `127.0.0.1` 的工具服务会走代理，握手得到 `HTTP 502`，工具服务一个请求都收不到。给 app-server 子进程加 `NO_PROXY=127.0.0.1,localhost` 后恢复正常。要改的是清单的**环境变量**策略，不是参数策略。
3. **征询只在「越界询问」档出现；其余三档各有各的行为，而且都不经宿主。** 完全放行档直接执行；只读档直接拒绝非只读工具；自动档交给 Codex 自己的审查器，实测把带 `destructiveHint` 的工具判成高风险拒掉了。
4. **免征询的配置项存在且实测有效**：同一条线程配置里加 `default_tools_approval_mode = "approve"`（或逐工具 `tools.<工具>.approval_mode = "approve"`）。四档下都不征询、不过审查器、只读档也放行。设计稿要「审批走平台闸门」，这一项是必需的，不是可选的。
5. **线程归属三条线索里，路径段最可靠**：握手、列工具、调用全程都带。`_meta.threadId` 只在 `tools/call` 上有，握手和列工具没有。请求头里没有任何线程标识。
6. **关闭自带能力：调研里列的键一半无效。** `features.*` 四个键在线程级下发后模型可见内容零变化；`plugins."…@openai-bundled".enabled` 这种带引号的点路径被悄悄忽略；有效的是嵌套对象写法（或不带引号的点路径），而且真正起作用的只有 `unified-computer-use@openai-bundled`（去掉直接暴露给模型的 `mcp__cua_repl`）。
7. **`mcp_servers.node_repl.enabled=false` 的坑在 0.171.0 上仍在**，只是表现变了：条目不在用户配置里时，线程级下发让 `thread/start` 报错（进程不退出），启动参数级下发让进程直接退出码 1。
8. **线程配置不能混用点路径与嵌套对象**：同一张表两种写法同发，结果不确定（6 次里 2 次生效）。
9. **Claude 侧设计稿成立。** `allowedTools` 覆盖后 `canUseTool` 确实不被调用（对照组不放进去则调用一次）；缺省 `settingSources` 时用户自己登记的外部工具服务确实被加载。新增一条：进程内工具默认被延迟加载，模型要先走一次工具检索才能调。
10. 另有一条设计稿没考虑的路：`thread/start` 的 `dynamicTools`。不起 HTTP 服务、没有代理问题、调用请求自带线程标识，实测可用，但要求握手声明 `experimentalApi: true`。

---

## 1. Codex：线程级 `mcp_servers` 是否生效

**结论：成立。** 不需要走 Cindy 的 `-c` 路线。

脚本：`spike-engines/codex-01-thread-config.mjs`（不耗额度）、`codex-02-tools-visible.mjs`（假模型）、`codex-05-real-turn.mjs`（真实模型）。

### 1.1 服务被拉起，两个线程互不串

启动参数只有 `app-server`，握手 `experimentalApi: false`（与 Topos 现状一致）。同一进程开两个线程，`config` 分别是 `{ mcp_servers: { topos_probe: { url: ".../mcp/session-AAA" } } }` 与 `.../mcp/session-BBB`。

```
### 启动状态通知（topos_probe）
{ "threadId": "01a239d8-2181-…", "status": "starting" }
{ "threadId": "01a239d8-2181-…", "status": "ready" }
{ "threadId": "01a239d8-2425-…", "status": "starting" }
{ "threadId": "01a239d8-2425-…", "status": "ready" }

### mcpServerStatus/list 线程 /mcp/session-AAA
{ "name": "topos_probe", "runtimeStatus": "connected", "httpOrigin": "http://127.0.0.1:56492",
  "tools": ["probe", "probe_ro", "probe_rw"] }

### mcpServer/tool/call 线程 /mcp/session-AAA  →  "PROBE_OK tool=probe path=/mcp/session-AAA"
### mcpServer/tool/call 线程 /mcp/session-BBB  →  "PROBE_OK tool=probe path=/mcp/session-BBB"

### 全局 mcpServerStatus/list 的服务名（不带 threadId）
["codex_app","codex_apps","computer-use","cua_repl","details","node_repl","rust-anything","task_progress","wfolder"]
```

全局清单里没有 `topos_probe`：它只存在于线程配置里，不污染用户的全局配置。点路径写法 `{ "mcp_servers.topos_probe.url": url }` 同样成立（`codex-01-thread-config.mjs dotted`）。

这里顺带得到两个不需要模型的宿主侧方法，实现时可以用来做健康检查：`mcpServerStatus/list`（带 `threadId` 与 `serverName`）和 `mcpServer/tool/call`。

### 1.2 工具对模型可见、可调

真实模型一轮（越界询问档，提示「调用 topos_probe 这个 MCP 服务的 probe 工具一次，然后只回复完成」）：

```
### 轮次  { "model": "gpt-6.1-sol", "status": "completed", "error": null }
### 条目  agentMessage(commentary) → mcpToolCall(topos_probe/probe, completed) → agentMessage(final_answer "完成")
### 工具服务收到  POST /mcp/real-ask  tools/call(probe)
```

**需要知道的一点**：在本机缺省模型上，Codex 发给模型的并不是一份平铺的工具清单。假模型抓到的请求里，工具放在输入的一条 `additional_tools` 条目中，直接暴露的只有 `functions`（`exec`、`wait`、`request_user_input`…）、`clock`、`collaboration`、`mcp__cua_repl` 四个命名空间；其余 MCP 工具（包括我们的）是 `exec` 这个「代码即动作」工具里的嵌套工具，名字是 `tools.mcp__topos_probe__probe`，要用 `ALL_TOOLS` 才列得出来：

```
### 场景 with-probe（对比 baseline）
"added": ["exec.tools.mcp__topos_probe__probe", "exec.tools.mcp__topos_probe__probe_ro", "exec.tools.mcp__topos_probe__probe_rw"]
```

真实那一轮里条目的 `id` 是 `exec-36e37e07-…`，说明真实供应方下也是经 `exec` 调到的。

- 实测：点了名的工具，模型找得到、调得动。
- **未能验证**：不点名时模型会不会主动想到用它（嵌套工具的说明不在 `exec` 的描述正文里，原文是「Some deferred nested tools may be omitted from this description」）。浏览器工具落地时要么在开发者指令里写明这组工具的存在，要么实测一轮「不点名」的任务。这一条是真实风险，不是可以默认的假设。
- 假模型下的工具清单与真实供应方下是否逐项一致，没有办法直接比对（真实请求看不到）；只确认了调用路径一致。

### 1.3 续接时地址可以换

`codex-04-misc.mjs resume`：线程建在地址 A，进程退出，新进程 `thread/resume` 带地址 B。

```
"resumed": "thread/resume 成功", "startup": ["starting", "ready"],
"called": "PROBE_OK tool=probe path=/mcp/after", "newServerPaths": ["/mcp/after"]
```

宿主重启后端口变了也没关系，续接时重新下发即可。

### 1.4 必须处理的坑：系统代理

`codex-04-misc.mjs proxy`，两次运行只差一个环境变量：

```
### proxy：不设 NO_PROXY
"startup": ["starting", "failed: MCP client for `topos_probe` failed to start: MCP startup failed: handshaking with MCP server failed: … unexpected server response: HTTP 502 …"],
"probeRequests": 0

### proxy：NO_PROXY=127.0.0.1,localhost
"startup": ["starting", "ready"], "probeRequests": 3
```

- 实测：本机 shell 里没有任何 `*_proxy` 环境变量；`scutil --proxy` 显示系统 HTTP/HTTPS 代理开着（`127.0.0.1:7897`），例外清单里明明有 `127.0.0.1` 与 `localhost`。
- 推断：Codex 的 HTTP 客户端读了系统代理、但不认系统的例外清单，只认 `NO_PROXY`。
- 影响：开着系统代理的机器（这类用户不少）上，不处理就是「工具服务起了、Codex 永远连不上」。
- 处理：app-server 子进程的环境里要有 `NO_PROXY=127.0.0.1,localhost`（探针同时设了小写的 `no_proxy`，没有单独验证只设其一够不够）。清单里 codex 的 `env.inheritKeys` 现在只有 `PATH`、`HOME`、`USER`、`XDG_*`，`literalKeys` 为空，所以**要改清单的环境变量策略**。`literalKeys` 的确切语义我没有读到实现，落地时确认。
- Claude 侧是进程内服务，不走 HTTP，没有这个问题。

### 1.5 如果仍想走启动参数那条路（不建议）

不需要，记录形状备查。全局 `-c` 要放在子命令之前（ChatGPT 桌面应用自己启动 app-server 就是 `codex -c features.code_mode_host=true app-server …`）：

```
['-c', 'mcp_servers.topos_tools.url="http://127.0.0.1:65535/mcp"', 'app-server']
```

- 每对占 2 个参数；上面这个值 56 字节，`mcp_servers.topos_tools.default_tools_approval_mode="approve"` 是 61 字节。
- 端口是动态的，「固定前缀、不许尾随」这种策略形状表达不了，得另开一种形状；现值 `maxCount: 3`、`maxBytes: 64` 也只够放一对。
- 失败后果更重：启动参数里一条非法条目会让进程直接退出（见 §4.3），线程级只是那一次 `thread/start` 报错。

---

## 2. Codex：工具调用时是否向宿主征询

**结论：部分成立。** 只有「越界询问」档会向宿主发 `mcpServer/elicitation/request`；另外三档不发，各自的行为如下表。免征询的配置项存在且有效。

脚本：`spike-engines/codex-03-approval.mjs`（假模型，九个场景）、`codex-05-real-turn.mjs`（真实模型两轮）。探针服务有三个工具：`probe`（不带 annotations）、`probe_ro`（`readOnlyHint: true`）、`probe_rw`（`destructiveHint: true`）。

### 2.1 四个权限档的缺省行为

| Topos 档位 | thread 参数                                      | `probe`（无标注）        | `probe_ro` | `probe_rw`（破坏性）       |
| ---------- | ------------------------------------------------ | ------------------------ | ---------- | -------------------------- |
| 完全放行   | `never` + `danger-full-access`                   | 直接执行                 | 直接执行   | 直接执行                   |
| 越界询问   | `on-request` + `user` + `workspace-write`        | **征询宿主**             | 直接执行   | **征询宿主**               |
| 自动       | `on-request` + `auto_review` + `workspace-write` | 交审查器（假模型下无效） | 直接执行   | **审查器拒绝**（真实一轮） |
| 只读       | `never` + `read-only`                            | **直接拒绝**             | 直接执行   | **直接拒绝**               |

原始输出节选：

```
场景 ask-default      征询: ["mcpServer/elicitation/request → topos_probe/probe", "… → topos_probe/probe_rw"]
场景 readonly-default 征询: []  输出: "MCP tool call requires approval, but approval policy is never" ×2，probe_ro 正常
场景 full-default     征询: []  三个工具全部 PROBE_OK
```

自动档的真实一轮（`codex-05-real-turn.mjs auto probe_rw`），宿主没有收到任何请求，只收到通知：

```
item/autoApprovalReview/started   { targetItemId: "exec-87072b98-…", action: { type: "mcpToolCall", server: "topos_probe", toolName: "probe_rw" } }
guardianWarning                   "Automatic approval review denied (risk: high, authorization: high): The user explicitly authorized this exact call, but the tool is identified as a destructive, open-world probe …"
item/autoApprovalReview/completed { decisionSource: "agent", review: { status: "denied", riskLevel: "high", userAuthorization: "high", rationale: "…" } }
mcpToolCall 条目                  status: "failed", error.message: "This action was rejected due to unacceptable risk. …"
```

也就是说：工具的 annotations 会左右 Codex 自己的判断；浏览器的点击、输入一类工具如实标注后，在自动档下很可能被审查器拦掉，而宿主根本没有机会出卡。

假模型下自动档的缺省场景无效（审查器本身要调模型，假模型答不了，输出是 `Automatic approval review failed: guardian assessment was not valid JSON`），所以表里那一格以真实那一轮为准，`probe` 无标注时审查器怎么判没有测。

### 2.2 征询请求的完整形状

真实模型一轮的原文如下，假模型下除各个 id 外形状相同：

```json
{
  "method": "mcpServer/elicitation/request",
  "id": 0,
  "params": {
    "threadId": "01a239e4-46e7-7593-b75e-c5cb688a16a4",
    "turnId": "01a239e4-4cfb-79a1-ada8-f3ba8d2c1eaa",
    "serverName": "topos_probe",
    "environmentId": null,
    "mode": "form",
    "_meta": {
      "codex_approval_kind": "mcp_tool_call",
      "persist": ["session", "always"],
      "tool_name": "probe",
      "tool_description": "Probe tool. Returns a fixed string.",
      "tool_params": {},
      "tool_params_display": []
    },
    "message": "Allow the topos_probe MCP server to run tool \"probe\"?",
    "requestedSchema": { "type": "object", "properties": {} }
  }
}
```

- 放行的答复：`{ "action": "accept", "content": {}, "_meta": null }`，随后收到 `serverRequest/resolved`，工具执行。
- 拒绝的答复：`{ "action": "decline", "content": null, "_meta": null }`（Topos 现状），工具结果是 `user rejected MCP tool call`（`isError: true`），条目 `status: "failed"`，回合继续。
- `turnId` 有值且等于当前轮次，能通过 `codex-host.ts` 现有的「属于当前轮次」核对。
- `persist: ["session", "always"]` 是可选的持久授权档位；怎么在答复里选用没有测，Topos 也不该用（审批在平台）。

### 2.3 怎样只对这一个服务放行

两种办法，实测都有效：

1. **在征询分支里按来源放行**：`params.serverName === <本桥的名字>` 且 `params._meta.codex_approval_kind === 'mcp_tool_call'` 时回 `accept`，其余维持 `decline`。探针的宿主处理器就是这么写的，`ANSWER=decline` 对照组里同一请求被拒、工具不执行。
2. **让它根本不征询**（建议）：见下一小节。

只用办法 1 不够：只读档与自动档下根本不发征询，工具会被 Codex 自己拒掉或交给审查器（§2.1）。

### 2.4 免征询的配置项

线程配置里给服务条目加 `default_tools_approval_mode: "approve"`：

```
场景 ask-server-approve       征询: []  三个工具全部 PROBE_OK
场景 readonly-server-approve  征询: []  三个工具全部 PROBE_OK   （缺省时 probe / probe_rw 被拒）
场景 auto-server-approve      征询: []  三个工具全部 PROBE_OK   （没有触发审查器）
场景 ask-tool-approve         征询: ["… → topos_probe/probe"]    （只给 probe_rw 配了逐工具 approve，probe 仍征询）
```

- `mcp_servers.<名>.default_tools_approval_mode = "approve"`：整个服务免征询。
- `mcp_servers.<名>.tools.<工具>.approval_mode = "approve"`：逐工具免征询。用户本机 `~/.codex/config.toml` 里已有同形状的条目（插件服务的逐工具配置），是现行写法。
- 生效范围只限这一个服务条目，别的服务不受影响。

**对设计的含义**：设计稿 §2.1 要求 `call()` 走平台同一条分发与审批。那么 Codex 这一层必须整体免征询，否则会出现三种坏结果：越界询问档双重审批；只读档下读类工具以外全被 Codex 拒掉、到不了平台闸门；自动档下由 OpenAI 的审查器替平台做决定。配了 `approve` 之后，审批发生在工具服务处理这次 HTTP 调用的过程中。

**未能验证**：人在审批卡前停留很久时，Codex 对这次工具调用的超时是多少。Cindy 显式设了 `tool_timeout_sec`；Topos 落地时要测一次「挂住几分钟再返回」。

---

## 3. Codex：工具服务怎么知道调用来自哪个线程

**结论：URL 路径段可靠；`_meta.threadId` 可靠但只在调用时有；请求头不可靠（没有）。**

脚本：`codex-01-thread-config.mjs`、`codex-03-approval.mjs`。

| 线索                  | `initialize` / `tools/list` | `tools/call` | 说明                                                                         |
| --------------------- | --------------------------- | ------------ | ---------------------------------------------------------------------------- |
| URL 路径段            | 有                          | 有           | 每个线程连自己配置里的 url，同进程两线程实测不串                             |
| 请求头                | 无线程标识                  | 无线程标识   | 只有 `user-agent: codex-mcp-client/0.171.0`、`mcp-protocol-version` 等通用头 |
| `_meta.threadId`      | **无**                      | 有           | 握手与列工具发生在 `thread/start` 返回之前，宿主那时还不知道线程号           |
| 线程级 `http_headers` | 有                          | 有           | 自己下发的静态头会原样带上（见下）                                           |

`tools/call` 的 `_meta` 原文（真实模型一轮）：

```json
{
  "callId": "exec-36e37e07-bda2-40b5-ad55-da364fcd337f",
  "x-codex-turn-metadata": {
    "session_id": "01a239e4-46e7-…",
    "thread_id": "01a239e4-46e7-…",
    "turn_id": "01a239e4-4cfb-…",
    "reasoning_effort": "medium",
    "model": "gpt-6.1-sol",
    "sandbox": "seatbelt",
    "sandbox_mode": "workspace-write",
    "auto_review_enabled": false,
    "node_repl_auto_review_required": true,
    "node_repl_disabled": false,
    "turn_started_at_unix_ms": 1796267592965,
    "codex_version": "0.171.0",
    "user_input_requested_during_turn": true
  },
  "threadId": "01a239e4-46e7-…",
  "sessionId": "01a239e4-46e7-…",
  "windowId": "01a239e4-46e7-…:0",
  "itemId": "ctc_04f4fb04…",
  "progressToken": 1
}
```

九个场景、二十多次调用里 `_meta.threadId` 都等于该线程的 id（脚本里的 `threadMatches`）。宿主直调 `mcpServer/tool/call` 时 `_meta` 只有 `threadId` 与 `progressToken`。

可用的做法：

- 路由与鉴别用路径段（设计稿的方案成立）。
- `_meta.callId` 等于事件流里 `mcpToolCall` 条目的 `id`，可以直接当设计稿 `call()` 里的 `callId`，把工具服务这一侧的调用和上屏的条目对上。
- `_meta.x-codex-turn-metadata.turn_id` 是当前轮次，可用来做「迟到的调用一律拒绝」的代次复核。
- `_meta.threadId` 可作为第二道核对（登记的线程号与请求里的一致才执行），但不能作为唯一线索：列工具时没有它。

**设计稿有一处要更正**：§2.3 说「不依赖请求头里的令牌，因为没有密钥槽可以把它送进去」。实测线程配置里的 `http_headers` 可以送：

```
场景 ask-headers  config: { url, http_headers: { "x-topos-session": "sess-123", "authorization": "Bearer …" } }
服务收到: ["probe", "/mcp/ask-headers", true, { "x-topos-session": "sess-123", "authorization": "Bearer***(25)" }]
```

这些值走的是 app-server 的标准输入，不进进程参数也不进环境变量。路径段本身已经够用；想要「路径段 + 令牌」两道也做得到。

---

## 4. Codex：关闭自带的浏览器与电脑操作能力

**结论：部分成立。** 调研里列的键多数无效或写法不对；有效的组合见 §4.4。

脚本：`spike-engines/codex-02-tools-visible.mjs`（假模型）。每个场景一个线程，只差 `config`，比较三样：直接暴露的工具、`exec` 里 `ALL_TOOLS` 列出的嵌套工具、发给模型的全部输入里「browser」一词出现的次数。

说明一个会误导人的现象：进程里第一个线程的技能清单还没加载全，之后的线程会多出 17 个技能（`google-drive:*`、`pages:*` 等），这是时间造成的，与配置无关。脚本里的 `baseline-late` 场景就是为区分它加的（无配置、最后跑，同样多出这 17 个）。「browser」的次数也因此在 53 与 54 之间浮动，下表统一记 54。下表只看「去掉了什么」。

### 4.1 逐键结果

| 下发的配置                                                                      | 去掉的工具                                     | 「browser」出现次数 | 判定                    |
| ------------------------------------------------------------------------------- | ---------------------------------------------- | ------------------- | ----------------------- |
| 无（基线）                                                                      | —                                              | 54                  | —                       |
| `features.browser_use = false`                                                  | 无                                             | 54                  | **无效**                |
| `features.browser_use_external = false`                                         | 无                                             | 54                  | **无效**                |
| `features.in_app_browser = false`                                               | 无                                             | 54                  | **无效**                |
| `features.computer_use = false`                                                 | 无                                             | 54                  | **无效**                |
| 四个 `features.*` 一起（点路径或嵌套 `features: {…}`）                          | 无                                             | 54                  | **无效**                |
| `plugins."<id>@openai-bundled".enabled = false`（带引号的点路径，四个插件一起） | 无                                             | 54                  | **无效（写法问题）**    |
| `plugins: { "<id>@openai-bundled": { enabled: false } }`（嵌套，四个一起）      | `mcp__cua_repl::js`、`mcp__cua_repl::js_reset` | 12                  | **有效**                |
| `plugins.<id>@openai-bundled.enabled = false`（不带引号的点路径，四个一起）     | 同上                                           | 12                  | **有效**                |
| 嵌套，只关 `unified-computer-use@openai-bundled`                                | 同上                                           | 12                  | **有效**                |
| 嵌套，只关 `browser@openai-bundled`                                             | 无                                             | 54                  | 本机无可见变化          |
| 嵌套，只关 `chrome@openai-bundled`                                              | 无                                             | 54                  | 本机无可见变化          |
| 嵌套，只关 `computer-use@openai-bundled`                                        | 无                                             | 54                  | 本机无可见变化          |
| `mcp_servers.node_repl.enabled = false`（点路径或嵌套）                         | `exec.tools.mcp__node_repl__js` 等 3 个        | 54                  | **有效（有前提）**      |
| `mcp_servers.cua_repl.enabled = false`                                          | —                                              | —                   | **`thread/start` 报错** |

所有场景都没有收到 `configWarning`：无效的键是被悄悄接受的，不会报错提醒。

### 4.2 关闭前后模型面前的变化

- 基线下直接暴露给模型的命名空间有四个，其中 `mcp__cua_repl`（`js`、`js_reset`）就是合并形态的浏览器加电脑操作入口。
- 关掉 `unified-computer-use@openai-bundled` 后它消失，「browser」一词从 54 次降到 12 次。剩下的 12 次我没有逐条归类，抽看到的是用户自己装的技能说明。
- `node_repl` 的三个工具是嵌套工具（`exec.tools.mcp__node_repl__js`、`js_add_node_module_dir`、`js_reset`），不直接暴露，但模型经 `exec` 调得到。
- 全关（嵌套写法，`all-off-nested-with-probe`）：去掉上面 5 个工具，加上我们的 3 个，其余不变。

`browser@`、`chrome@`、`computer-use@` 三个插件在本机第三方宿主下单独关闭看不到差别：它们的技能没有出现在技能清单里，旧的 `computer-use` 服务在用户配置里本来就是 `enabled = false`。一起关掉没有坏处，但别指望它们起作用。

### 4.3 `node_repl` 的坑：仍在，表现不同

调研记的是 Cindy 在 0.145.0 上「app-server 启动即退出」。0.171.0 实测：

```
### 线程级：mcp_servers.cua_repl.enabled = false（cua_repl 来自插件，不在用户配置的 mcp_servers 里）
"threadStartError": "failed to load configuration: invalid transport\nin `mcp_servers.cua_repl`\n"

### 线程级：mcp_servers.zzz_not_configured.enabled = false（根本不存在）
"threadStartError": "failed to load configuration: invalid transport\nin `mcp_servers.zzz_not_configured`\n"

### 启动参数级：codex -c mcp_servers.zzz_not_configured.enabled=false app-server
"outcome": "进程退出：{\"code\":1,\"signal\":null}", "stderr": "Error: invalid transport\nin `mcp_servers.zzz_not_configured`"
```

- 线程级：那一次 `thread/start` 失败，进程活着，后续线程不受影响。
- 启动参数级：进程直接退出码 1。
- 本机下发 `mcp_servers.node_repl.enabled=false` 之所以成功，是因为用户的 `~/.codex/config.toml` 里有带完整传输的 `[mcp_servers.node_repl]`（ChatGPT 桌面应用写的）。没装桌面应用的机器上没有这一条，同样的下发就会让每一次 `thread/start` 失败。这一句是由 `cua_repl` 与 `zzz_not_configured` 两个对照推出的，没有在一台干净机器上直接验证。

**所以不能无条件下发 `mcp_servers.node_repl.enabled=false`。** 可行的做法两种，都没有实测：先用 `config/read` 确认用户配置里有这一条再下发；或者下发后遇到这条特定的报错就去掉它重试一次。

### 4.4 线程配置的写法规则

1. **插件键用嵌套对象**（或不带引号的点路径）。带引号的点路径 `plugins."x@y".enabled` 无效且不报错。调研文档与 Cindy 用的正是带引号的写法，照抄会得到一份「看起来配了、其实没配」的配置。
2. **同一张表不要混用两种写法。** `{ "mcp_servers.node_repl.enabled": false, "mcp_servers": { "topos_probe": { url } } }` 连跑 6 次：

   ```
   mixed-forms#1  removed: []                  added: [topos_probe ×3]
   mixed-forms#2  removed: []                  added: [topos_probe ×3]
   mixed-forms#3  removed: []                  added: [topos_probe ×3]
   mixed-forms#4  removed: [node_repl ×3]      added: [topos_probe ×3]
   mixed-forms#5  removed: []                  added: [topos_probe ×3]
   mixed-forms#6  removed: [node_repl ×3]      added: [topos_probe ×3]
   ```

   点路径那一条 6 次里只生效 2 次。推断是覆盖项按无序映射的顺序应用，嵌套对象后应用时把点路径写下的值盖掉。全用嵌套（`all-off-nested-with-probe`）或全用点路径（`all-off-dotted-with-probe`）各跑一次都符合预期，没有做多次重复。

3. Topos 现有的 `sandbox_workspace_write` 用的是嵌套写法，与新增的 `mcp_servers`、`plugins` 不同表，不冲突。新增的两张表也用嵌套写法，一张表只出现一次。

建议下发的最小集合（嵌套）：

```json
{
  "plugins": { "unified-computer-use@openai-bundled": { "enabled": false } },
  "mcp_servers": {
    "<本桥的名字>": {
      "url": "http://127.0.0.1:<端口>/<会话路径段>",
      "default_tools_approval_mode": "approve"
    }
  }
}
```

`node_repl` 的关闭按 §4.3 有条件地并进同一个 `mcp_servers` 对象。关掉一个用户没装的插件会不会报错没有测（本机四个都装了）。

---

## 5. Claude Agent SDK 0.3.333

**结论：成立。** 设计稿 §2.2 的字段与两条「未核实」里的第一条都对上了。

脚本：`spike-engines/claude-01-sdk-mcp.mjs`（真实三轮：`allowed`、`not-allowed`、`strict`）。类型出处是 `sdk.d.ts`，行号如下。

### 5.1 字段形状（读类型）

| 用途         | 确切形状                                                                                                                   | 行号                |
| ------------ | -------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| 建服务       | `createSdkMcpServer({ name, version?, instructions?, tools?, alwaysLoad? }): McpSdkServerConfigWithInstance`               | `:674-692`          |
| 定义工具     | `tool(name, description, zod 原始形状, handler, { annotations?, searchHint?, alwaysLoad? }): SdkMcpToolDefinition`         | `:10883-10887`      |
| 工具定义     | `{ name, description, inputSchema, annotations?, _meta?, handler(args, extra) => Promise<CallToolResult> }`                | `:6024-6031`        |
| 服务配置     | `{ type: 'sdk'; name: string; timeout?: number; tools?: McpServerToolPolicy[]; instance: McpServer }`                      | `:1317-1342`        |
| 逐工具策略   | `McpServerToolPolicy = { name; permission_policy?: 'always_allow' \| 'always_ask' \| 'always_deny'; org_max_permission? }` | `:1427-1434`        |
| 挂到会话     | `Options.mcpServers?: Record<string, McpServerConfig>`                                                                     | `:2109`             |
| 预先放行     | `Options.allowedTools?: string[]`（自动放行，不限制可用范围）                                                              | `:1731`             |
| 禁用         | `Options.disallowedTools?: string[]`（从模型上下文里拿掉，即使别处放行）                                                   | `:1751`             |
| 审批回调     | `Options.canUseTool?: CanUseTool`，第三个参数里有 `mcpServer?: { name, source }`                                           | `:246-275`、`:1736` |
| 设置来源     | `Options.settingSources?: ('user' \| 'project' \| 'local')[]`，省略即全部加载，`[]` 才是隔离                               | `:2466`             |
| 只用传入服务 | `Options.strictMcpConfig?: boolean`                                                                                        | `:2515`             |

实测 `createSdkMcpServer` 的返回值恰好三个键：`{ type: 'sdk', name: 'topos_probe', instance }`。

### 5.2 `allowedTools`、`disallowedTools`、`canUseTool` 的关系

- `allowedTools` 里的裸工具名整件放行，**在 `canUseTool` 之前**结算。SDK 自己会打一条告警：

  ```
  [CLAUDE_SDK_CAN_USE_TOOL_SHADOWED] Warning: canUseTool will not be invoked for: mcp__topos_probe__probe.
  Bare allowedTools entries auto-approve the whole tool before the callback is consulted.
  To gate every tool call, use a PreToolUse hook; or remove the bare names from allowedTools so they fall through to canUseTool.
  ```

- 实测（两轮只差 `allowedTools` 有没有这件工具，权限档都是 Topos 用的 `acceptEdits` + `permissionPrompts: 'host'`）：

  ```
  allowed      进程内 handler 被调用 1 次；canUseTool 被调用: []；result: success「完成」
  not-allowed  canUseTool 被调用: [{ toolName: "mcp__topos_probe__probe", input: {}, mcpServer: { name: "topos_probe", source: "sdk" } }]
  ```

- `disallowedTools` 没有实跑，类型注释写的是「从模型上下文移除，即使别处允许也不能用」。
- `sdk` 类型服务上的 `always_allow` 被忽略（`:1331` 的注释原文），放行只能靠 `allowedTools` 或 `canUseTool`；`always_ask` 会压过 `allowedTools` 去问宿主。

对设计的含义：放进 `allowedTools` 后引擎这一层不再问任何人，审批只能发生在进程内 handler 里，也就是设计稿的「平台闸门」。如果不放进去，`canUseTool` 会带着 `mcpServer.source === 'sdk'` 进来，按类型注释，信任判断应当看 `source` 而不是名字前缀。

### 5.3 缺省 `settingSources` 时用户的外部工具服务

实测会被加载。`allowed` 那一轮的 init 消息：

```json
"mcp_servers": [
  { "name": "magpie-artifacts", "status": "failed", "source": "user" },
  { "name": "task_progress", "status": "connected", "source": "user" },
  { "name": "rust-anything", "status": "connected", "source": "user" },
  { "name": "claude.ai Claude Docs", "status": "pending", "source": "claudeai" },
  { "name": "topos_probe", "status": "connected", "source": "sdk" }
]
```

`strict` 那一轮（`strictMcpConfig: true`）只剩 `topos_probe` 一个，`mcp__*` 工具从 42 个降到 1 个。要不要对引擎会话开这个开关是产品取舍：开了，用户自己在 Claude Code 里配的服务在 Topos 的会话里全部不可用。

设计稿第二条「未核实」（SDK 路径下自带的浏览器扩展能力是否默认关闭）：三轮的 init 里，MCP 服务清单与 `mcp__*` 工具前缀都没有浏览器扩展或电脑操作的条目。只能说本机、2.1.335、这组选项下没有出现；没有去找打开它的开关。

### 5.4 新发现：进程内工具默认被延迟加载

`allowed` 与 `not-allowed` 两轮里，模型都是先调一次工具检索、再调我们的工具：

```json
{ "type": "tool_use", "name": "ToolSearch", "input": { "query": "select:mcp__topos_probe__probe" } }
{ "type": "tool_use", "name": "mcp__topos_probe__probe", "input": {} }
```

`strict` 那一轮同时加了 `createSdkMcpServer({ alwaysLoad: true })`，模型直接调用，没有检索这一步，轮数从 3 降到 2。这一轮同时改了两个变量（`strictMcpConfig` 让工具总数从 42 降到 1，也可能让检索机制不启动），所以「`alwaysLoad` 有效」只算**部分成立**：类型注释支持它，实测没有把两个因素分开。

对上屏的影响：不处理的话，每次用桥接工具前会多一张工具检索的卡。

### 5.5 handler 里拿得到什么

`extra` 的键：`signal`、`sessionId`、`_meta`、`sendNotification`、`sendRequest`、`authInfo`、`requestId`、`requestInfo` 等。`_meta` 原文：

```json
{ "claudecode/toolUseId": "toolu_013MdX48gqpkjtEeqync29Qy", "progressToken": 2 }
```

- `_meta['claudecode/toolUseId']` 等于事件流里这次 `tool_use` 的 `id`，可以直接当设计稿 `call()` 的 `callId`。
- `extra.signal` 可以当 `call()` 的中止信号。
- 没有会话标识。Claude 侧每个会话各建一个服务实例，用闭包带会话身份即可，不需要路由。

---

## 6. 原生事件流里这次工具调用的样子

### 6.1 Codex

`item/started` 与 `item/completed`，`item.type === 'mcpToolCall'`。完成时的原文：

```json
{
  "type": "mcpToolCall",
  "id": "exec-36e37e07-bda2-40b5-ad55-da364fcd337f",
  "server": "topos_probe",
  "environmentId": null,
  "tool": "probe",
  "status": "completed",
  "arguments": {},
  "appContext": null,
  "mcpAppUi": null,
  "pluginId": null,
  "readOnlyHint": null,
  "result": {
    "content": [{ "type": "text", "text": "PROBE_OK tool=probe path=/mcp/real-ask" }],
    "structuredContent": null,
    "_meta": null
  },
  "error": null,
  "durationMs": 4,
  "startedAtMs": 1796267603419,
  "completedAtMs": 1796267603429
}
```

- `status`：开始时 `inProgress`，结束时 `completed` 或 `failed`。失败时 `result: null`、`error: { message }`。
- `server` 是线程配置里的服务名，`tool` 是服务自己的工具名，两者分开给，不需要拆 `mcp__…__…`。
- `readOnlyHint`：工具声明了才有值（`probe_rw` 那一轮是 `false`），没声明是 `null`。
- `id` 等于工具服务收到的 `_meta.callId`。
- 通知外层还有 `threadId`、`turnId`。
- 外层的 `exec` 调用**没有**自己的条目：一轮里完成的条目只有 `userMessage`、`agentMessage`（`phase: "commentary"` 与 `"final_answer"` 各一条）、`mcpToolCall`。
- 自动档下另有 `item/autoApprovalReview/started`、`item/autoApprovalReview/completed`（`targetItemId` 指向该条目）与 `guardianWarning`。
- 协议里还有 `item/mcpToolCall/progress`，这次没有观察到。

如果走 `dynamicTools`（§7.4），条目类型是 `dynamicToolCall`：`{ id, namespace, tool, arguments, status, contentItems, success, durationMs }`。

### 6.2 Claude

工具名格式是 `mcp__<服务名>__<工具名>`，这里是 `mcp__topos_probe__probe`。

```json
// assistant 消息的内容块；stream_event 的 content_block_start 里是同一个形状（input 为空对象）
{ "type": "tool_use", "id": "toolu_013MdX48gqpkjtEeqync29Qy", "name": "mcp__topos_probe__probe", "input": {}, "caller": { "type": "direct" } }

// 随后 user 消息里的结果块
{ "type": "tool_result", "tool_use_id": "toolu_013MdX48gqpkjtEeqync29Qy", "content": [{ "type": "text", "text": "PROBE_OK tool=probe (in-process)" }] }
```

延迟加载时前面还有一对工具检索的块，结果块的内容是 `[{ "type": "tool_reference", "tool_name": "mcp__topos_probe__probe" }]`。

### 6.3 上屏映射时的对应关系

| 要素     | Codex                                | Claude                                                        |
| -------- | ------------------------------------ | ------------------------------------------------------------- |
| 调用标识 | `item.id`（= 服务侧 `_meta.callId`） | `tool_use.id`（= handler 的 `_meta['claudecode/toolUseId']`） |
| 服务名   | `item.server`                        | 从 `name` 的 `mcp__<服务>__<工具>` 里拆                       |
| 工具名   | `item.tool`                          | 同上                                                          |
| 入参     | `item.arguments`                     | `tool_use.input`                                              |
| 结果     | `item.result.content`                | `tool_result.content`                                         |
| 失败     | `status: 'failed'` + `error.message` | `tool_result` 的 `is_error`（这次没有触发，未实测）           |

---

## 7. 对设计稿第 2 节的逐条判定

### 7.1 §2.2 Claude Code：成立，补三点

- 表里六行字段与行号核对无误。
- 「未核实：进程内服务加 `allowedTools` 之后是否确实不再经 `canUseTool`」→ **成立**，有对照组（§5.2）。
- 「用户自己登记的外部工具服务会被加载」→ **成立**（§5.3）。`strictMcpConfig: true` 能关掉，但那是把用户的服务全关，不只是浏览器类。
- 要补：
  1. 进程内工具默认延迟加载，多一步工具检索。建议建服务时给 `alwaysLoad: true`，并单独验证一次（§5.4 的证据没有把变量分开）。
  2. `callId` 与中止信号的来源：`extra._meta['claudecode/toolUseId']` 与 `extra.signal`（§5.5）。
  3. SDK 会对 `allowedTools` 里的工具打 `CLAUDE_SDK_CAN_USE_TOOL_SHADOWED` 告警到标准错误，这是预期行为，别当成故障去修。

### 7.2 §2.3 Codex：主方案成立，改五处

- 「线程级 `mcp_servers` 是否生效」→ **成立**。**进程参数策略不需要放宽**，设计稿里的「退路」用不上。
- 「每条会话一个不可猜的路径段」→ **成立**，并且是三条线索里唯一全程可用的（§3）。
- 要改：
  1. **加上 `NO_PROXY`**（§1.4）。这是清单环境变量策略的变更，设计稿 §2.5 的改动清单里要加一行清单与发行清单。不做这一条，开着系统代理的用户全部不可用。
  2. **「没有密钥槽所以不能用请求头令牌」这句不成立**：线程配置的 `http_headers` 可以送（§3）。用不用另说，理由要改。
  3. **审批方案要从「加一个放行分支」改成「配置免征询」**：服务条目带 `default_tools_approval_mode: "approve"`（§2.4）。只加放行分支解决不了只读档与自动档。`codex-permission.ts` 对扩展服务征询「一律拒绝」可以原样保留，作为配置没生效时的保底。
  4. **线程配置统一用嵌套对象，一张表只写一次**（§4.4）。
  5. **补一条未决风险**：模型看不到平铺的工具清单，桥接工具是 `exec` 的嵌套工具（§1.2）。要么在开发者指令里交代这组工具，要么实测「不点名」的任务。
- 可以直接用的事实：续接时重新下发地址即可（§1.3）；`_meta.callId` 对得上条目 `id`；`_meta.x-codex-turn-metadata.turn_id` 可做代次复核。

### 7.3 §2.4 关闭自带能力：方向成立，键要换

- 「关闭键是否对 0.171.0 仍有效」→ **部分成立**（§4.1）：
  - `features.*` 四个键：无效，删掉。
  - `plugins."…".enabled` 带引号点路径：无效；改嵌套对象。
  - 真正有效的是 `unified-computer-use@openai-bundled`。另外三个插件本机看不到效果，可以一并关但不要当成依据。
- 「`node_repl` 的传输坑要避开」→ **坑仍在**（§4.3）。不能无条件下发；需要一个有条件的做法，并且要在没装 ChatGPT 桌面应用的机器上验一次。
- 裁决 D8 说「无条件关闭」。按实测，`unified-computer-use` 插件那一条可以无条件；`node_repl` 那一条做不到无条件，设计稿的措辞要相应收窄。

### 7.4 设计稿没考虑的一条路：`dynamicTools`

`codex-04-misc.mjs dynamic`：`thread/start` 带 `dynamicTools: [{ name, description, inputSchema }]`，模型调用时 app-server 向宿主发 `item/tool/call`。

```
### experimentalApi=false  →  "thread/start.dynamicTools requires experimentalApi capability"
### experimentalApi=true   →  宿主收到 { threadId, turnId, callId: "exec-6278ae3d-…", namespace: null, tool: "topos_dyn_probe", arguments: {} }
                              答复 { contentItems: [{ type: "inputText", text: "DYN_PROBE_OK" }], success: true }
                              条目 dynamicToolCall，status: "completed"，success: true
```

- 好处：不起 HTTP 服务，没有端口、没有代理问题、没有路径鉴别，请求自带 `threadId` 与 `turnId`，能直接套用 `codex-host.ts` 现有的服务端请求路由。只读档 + `never` 下这次调用直接到了宿主，没有被 Codex 拦。
- 代价：必须把握手的 `experimentalApi` 从 `false` 改成 `true`，会连带打开其他实验性字段与方法；这一面的稳定性没有承诺。其余三个权限档、工具清单变更后的刷新、续接时是否要重发，都没有测。
- 判断：HTTP 桥是经过更多验证的路，按它落地；`dynamicTools` 值得在 P0 里再花半天评估，如果成立，§2.3 的大半复杂度（端点、鉴别、代理、免征询配置）可以省掉。

### 7.5 Codex 进程参数策略到底要不要放宽

**不要。** 启动参数保持 `['app-server']`。要动的是环境变量策略（加 `NO_PROXY`）。

---

## 8. 没有验证的事项

- Windows、其他 Codex 版本、没装 ChatGPT 桌面应用的机器。§4.3 关于干净机器的结论是推断。
- 不点名时模型会不会主动使用桥接工具（Codex 的嵌套工具、Claude 的延迟加载）。
- Codex 工具调用的超时，以及审批卡长时间不答时的表现；`tool_timeout_sec` 没有测。
- 服务名与用户配置里已有的服务重名时谁覆盖谁。
- 关闭一个用户没装的插件是否报错。
- 自动档下无标注工具（`probe`）审查器怎么判；征询答复里 `persist` 的用法。
- `NO_PROXY` 只设大写或只设小写是否足够；清单 `env.literalKeys` 的确切语义。
- 假模型下的工具清单与真实供应方下是否逐项相同。
- Claude 的 `disallowedTools`、`always_ask` 没有实跑；`alwaysLoad` 的效果没有与 `strictMcpConfig` 分开。
- `claude-01-sdk-mcp.mjs` 在通过仓库 ESLint 的整理之后（可执行文件路径改为从 `PATH` 解析、仓库根改为向上查找）只做了语法检查，没有再跑真实一轮；整理前的版本三轮都跑通。Codex 的 01–04 整理后都重跑过。

## 9. 复跑方式

```bash
cd openspec/changes/topos-browser-automation/research/spike-engines

# 不耗额度
node codex-01-thread-config.mjs            # 线程级注入、两线程隔离、路径与 _meta
node codex-02-tools-visible.mjs            # 关闭键逐项对比（全部场景约 2 分钟）
node codex-02-tools-visible.mjs baseline 'mixed-forms#1' 'mixed-forms#2' 'mixed-forms#3'
node codex-03-approval.mjs                 # 四档 × 三工具 × 免征询配置
ANSWER=decline node codex-03-approval.mjs ask-default
node codex-04-misc.mjs proxy startup resume dynamic

# 耗额度，每次一轮
node codex-05-real-turn.mjs ask probe
node codex-05-real-turn.mjs auto probe_rw
node claude-01-sdk-mcp.mjs allowed         # 另有 not-allowed、strict
```

脚本只读用户的 `~/.codex` 与 Claude 配置，不写入；线程一律 `ephemeral: true`，唯一例外是续接用例，它在结束时用 `thread/delete` 删掉自己建的线程。日志里的 `authorization` 等请求头只留方案名与长度。
