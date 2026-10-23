## Context

见 `proposal.md` 的 Why / Approach。约束来自已落地的 `@topos/core`：组合根是唯一接缝具体化点；`@topos/core/protocol` 零 Node 依赖；EventStore 每流单写者；沙箱与工具只在 Node 进程。`@topos/cli` 是同进程协议消费者，其 `src/view/` 翻译到 TTY 词汇表，GUI 不得引用。

现有 ADR（`engineering/docs/adr/`）全部关于 OOXML / 协同渲染，没有一条覆盖本客户端。下列决定以本文件为准。

## Goals / Non-Goals

**Goals:**

- 一个长活 sidecar 承载 N 个会话；一个 WebView 做全部路由。
- 控制面 JSON-RPC 与 agent 信封共用回环连接，内层帧保持协议原样。
- 用户级 `models.json` 走 `DocStore`，列表 API 剥掉密钥。

**Non-Goals:**

- 退出后托盘保活（v1 退出即中止全部 run 并杀掉 sidecar；托盘图标可以占位但不承接会话）。
- 与 CLI 共用同一个 daemon。
- 为 Linux 单独打 Chromium 包。

## Decisions

### D1. 三包切分，禁止指向 CLI

```
@topos/core
    ↑
@topos/host     组合根 + 控制面 + 多会话表
    ↑
@topos/app      React：只认 protocol + control client
    ↑
topos-desktop   Tauri 壳：窗口 / spawn / 更新器
```

`@topos/app` 与 `@topos/host` MUST NOT import `@topos/cli`。CLI 的 `serve.ts` 是「把一次 run 讲成帧」，不是 HTTP 服务，不得当 GUI 后端。

备选：给 CLI 加 `topos serve` —— 否决，那会把两个产品焊死。

### D2. Tauri 2 + 捆绑 Node sidecar，不嵌 Chromium

壳用系统 WebView（macOS WKWebView / Windows WebView2 / Linux webkit2gtk）。Sidecar 是打好的 Node + `@topos/host`（按平台×架构各一个包）。目标安装包 40–70 MB。

备选：Electron —— 体积否决。Daemon + 系统浏览器 —— 可作为 host 单测与早期联调，不是分发形态。Wails —— 壳用 Go、运行时仍是 Node，无收益。

Rust 侧只做 spawn、窗口、文件对话框、更新器。所有领域 API 走 sidecar。

### D3. 一条控制 WS + 一条 agent WS，信封不改 FrameBase

控制面：JSON-RPC（方法见下节）。Agent：

```ts
type SessionPhase = 'idle' | 'running' | 'queued' | 'needs-input' | 'error';

type AgentEnvelope =
  | { type: 'attach'; sessionId: string; fromSeq?: number }
  | { type: 'detach'; sessionId: string }
  | { type: 'frame'; sessionId: string; frame: unknown } // 内层为协议帧
  | { type: 'status'; sessionId: string; phase: SessionPhase; reason?: string };
```

内层 `frame` 用 `@topos/core/protocol` 的编解码。`resume{fromSeq}` 按会话独立。历史转录从会话日志重建，直播只覆盖当前 run。

备选：每会话一条 WS —— 10 个会话还能撑，审批状态还要第三通道，放弃。把 `sessionId` 写进 `FrameBase` —— 协议 v1 将冻，否决。

绑定 `127.0.0.1`，启动时 mint 一次性 token（query + 同值 header）。Tauri 把 token 注入 WebView，不写进日志。

### D4. 多会话表与预算

```ts
type HostSession = {
  sessionId: string;
  workspaceId: string;
  run?: { runId: string; lastSeq: number };
  phase: SessionPhase;
};

const maxConcurrentRuns = 4;
```

会话内排队：已有 run 则新输入进该会话队列。跨会话 run 打满：新 run 进 `queued`。子进程打满：工具结果走可恢复码（对齐协议 `quota` 边界），**禁止**映射到「从未执行」（那会终止整场 run）。

跨会话写锁：key 为 `Write`/`Edit` 的 realpath，进程内 Map，与运行级「先读后写」登记册分开。

### D5. 控制面方法与文档形状

全部方法经 `createProcessContext` / `openWorkspaceContext`，禁止 UI 或 Tauri invoke 写盘。

| 方法                               | 作用                                               |
| ---------------------------------- | -------------------------------------------------- |
| `workspace.list/create/select`     | 工作区                                             |
| `session.list/create/archive`      | 会话；archive 先 interrupt 再放锁                  |
| `model.list/upsert/select`         | 用户级档案                                         |
| `skill.list/read/write`            | `<ws>/skills/<name>/SKILL.md`                      |
| `expert.list/read/write`           | `<ws>/experts/<name>.json`                         |
| `workflow.list/read/write`         | `<ws>/workflows/<name>/WORKFLOW.md`                |
| `library.search/explain/retrieve`  | 资料库；retrieve 回本机路径或字节，契约无 URL 字段 |
| `plugin.list/audit/enable/disable` | 本机 `plugins/<pkg>`，audit 先于 enable            |

模型档案（`DocStore`，用户作用域，后写胜）：

```ts
type ModelProfile = {
  id: string;
  displayName: string;
  baseUrl: string;
  model: string;
  fillUsage: ReadonlyArray<string>; // 如 ['cacheWriteTokens']
  contextWindow?: number;
  usageScope?: 'cache-included' | 'cache-excluded';
};

type ModelDoc = {
  currentId: string | null;
  profiles: ModelProfile[];
  // secrets 与 profiles 同文档但 list 投影删除
  secrets: Record<string, string>; // profileId → apiKey
};
```

`model.list` 只回 `apiKeySet: boolean`。缺 `currentId` 或密钥时 `createAgent` 失败，错误码给控制面，不发起模型请求。

会话锁文档：`sessionId`、`owner: 'desktop-host'`、`pid`、`acquiredAt`。放在 `AGENT_HOME` 可被其他进程读到的位置（与 runIndex 同属进程级 DocStore 一类事实）。

### D6. 转录在 app 内翻译，不复用 CLI view

`@topos/app` 自建：seq 准入、gap、认领一次审批、按 `callId` 分组。输出类型是 GUI 卡片/流式段，不是 `topos-cli` 的 `ViewEvent`。若日后抽取共用包，箭头必须是 `cli ← cursor → app`，不得 `app → cli`。

禁止：`Bubble.List` 式 `{role, content}[]` 作为转录状态；`typing` 假打字；工具全文进 React 状态。增量按动画帧合并，`message.end` / 错误立即提交。虚拟列表只挂载可见行。

### D7. 壳组件库：shadcn/ui New York + Tailwind + Lucide

用于 Button / Input / Sheet / Dialog / Tabs / Badge / Command / Dropdown。转录、工具卡、审批卡、工作项树手写。禁止 `@ant-design/x`、`@ant-design/x-sdk`、把 `mermaid` 打进默认依赖。NSlide 的 antd 优先不延伸到本产品；主题仍走集中 CSS 变量（`control/rules/frontend-theming.md`）。

缺省亮色、可切暗色，对齐竞品用户习惯。

> **修订：壳组件库确定为 antd（`@topos/app` 实施时定，本次由用户拍板确认）。**
>
> 上面那句「NSlide 的 antd 优先不延伸到本产品」**不再成立**。实现落地时用的就是
> antd（Button / Card / Tabs / Empty / Dropdown / Select / Switch），本次确认沿用，
> 不改回 shadcn/ui。
>
> 换回去的代价是重写每一个用点，还要动 `dependency-audit` 的白名单与
> `app.behavior.test.tsx` 里那批按 antd 结构写的选择器——那是一项独立工程，
> 而它换来的只是"与档案原文一致"。**原文保留在上面**：它记的是当初为什么那么定，
> 抹掉它，日后就没人说得清这个选择是权衡过的还是漂移出来的。
>
> **仍然有效的部分**：禁止 `@ant-design/x` / `@ant-design/x-sdk`、禁止把 `mermaid`
> 打进默认依赖、转录与工具卡手写、主题走集中 CSS 变量。这几条与用哪个壳库无关——
> 它们防的是「转录状态被组件库的数据模型绑架」，而那正是 D6 的全部理由。

### D8. 输入条与权限档

```ts
type ComposerState = {
  workspaceId: string;
  sandboxMode: 'read-only' | 'workspace-write';
  // danger-full-access 不出现在输入条选项里
  text: string;
};
```

发送时把这两项传给 host 开 run。`/ ` 走与 CLI 同语义的本地命令表（help / new / 不进模型），实现各写一份对照表，不 import CLI。竞品输入条上的「Auto」若无协议含义（模型路由 vs 权限档）本阶段不做。

### D9. 审批 UI

每会话一份 pending map。卡片画在该会话转录里。全局 Dialog 禁止用于权限。`unavailable` 在桌面缺省路径上不该出现：host 装配时必须注入应答通道与边界判定器（产品自带一张保守表：工作区外写 / 批量删除需要人；具体表在实施时落测试夹具，不由 core 库默认）。

### D10. 安装与更新

按 `macos-arm64` / `macos-x64` / `windows-x64` / `linux-x64` 切包。Linux 依赖 webkit2gtk 写进发行说明，不为它回退 Electron。更新器用 Tauri updater 差量。Windows 不用 UPX 压 Node。

## Risks / Trade-offs

[WebView2 在部分 Windows LTSC 缺失] → 安装器带 Evergreen bootstrapper，启动失败给人话。

[Linux webkitgtk 发行版碎片] → 文档声明依赖；CI 至少在一个主流 distro（或容器）跑 host 测试；UI 可用 Playwright 对 WebView 之外的 app 单测兜底。

[两会话改同一文件仍可能内容级互踩（登记册不记指纹）] → 写锁只消并发写；内容过期仍是 core 已知缺口，不在本 change 修 Edit 指纹。

[token 泄露则本机任意进程可驱 agent] → 只绑 loopback、token 内存级、WebView 关闭即作废；不写磁盘。

[shadcn 拷入仓库与 NSlide antd 两套脸] → 接受；Topos 独立发布。

[竞品「技能胶囊」与 SKILL.md 同名异物] → 启动台只列工作区技能/专家，不当成平台开关。

## Migration Plan

本能力全新建包，无旧客户端。`AGENT_HOME` 布局只增加用户级模型文档与会话锁，不迁移已有会话日志。回滚 = 不装桌面端，CLI 不受影响。

实施顺序（详见 `tasks.md`）：host 控制面与会话表（可用系统浏览器联调）→ app 路由与转录 → Tauri 打包。

## Open Questions

- 同时进行 run 的缺省上限是否保持 4，可由设置覆盖——不改变协议，实施时在控制面留一个整型即可。
- 差量更新签名证书与公证流程跟仓库发布管道的接法，不挡 v1 本机可跑。
