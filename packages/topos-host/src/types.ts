export const SESSION_PHASES = ['idle', 'running', 'queued', 'needs-input', 'error'] as const;
export type SessionPhase = (typeof SESSION_PHASES)[number];

/**
 * 控制面收得下的沙箱档位。**与 core 的 `SANDBOX_MODES` 同一套词**。
 *
 * 此前这里只有受限的两档，于是 `danger-full-access` 在 `session.submit` 上被当成
 * 非法参数打回——运行时那侧（`execConfigOf` 的 `confinable`、core 的
 * `resolveSandboxMode`）一直认得它，但桌面端**一次都送不下来**。
 *
 * 收下它不等于纵容它：这是唯一一档不经沙箱接缝的执行（`topos-sandbox` D2），
 * 因此它**不是缺省**（缺省仍是 `workspace-write`，见 `sandboxOf`），界面上要用户
 * 二次确认才选得中（`ComposerPermission`），且每一次运行都在帧流里留一条告警
 * （`RUN_UNCONFINED_CODE`）。专家配置与插件清单那两处仍然声明不出这一档——
 * 它只能是**此刻这个人**为**这一次提交**做的决定。
 */
export const SANDBOX_OPTIONS = ['read-only', 'workspace-write', 'danger-full-access'] as const;
export type SandboxOption = (typeof SANDBOX_OPTIONS)[number];

/**
 * 本宿主对沙箱完整性的**部署要求**。
 *
 * 定义在这里而不是在 run driver 里写一个字面量：自检要报的正是「本机拿到的那一档
 * 够不够这次部署要求的」，而两处各写一个常量的下场是**自检说达标、运行时按另一档
 * 装工具**——最能误导人的那种不一致，且没有任何东西会报错。
 */
export const HOST_REQUIRED_ENFORCEMENT = 'partial';

export const DEFAULT_USER_ID = 'local';
export const DEFAULT_MAX_CONCURRENT_RUNS = 4;
export const DEFAULT_MAX_SUBPROCESSES = 8;
export const TOKEN_HEADER = 'x-topos-token';
export const TOKEN_QUERY = 'token';

export interface HostSession {
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly run?: { readonly runId: string; readonly lastSeq: number } | undefined;
  readonly phase: SessionPhase;
}

export type AgentEnvelope =
  | { readonly type: 'attach'; readonly sessionId: string; readonly fromSeq?: number }
  | { readonly type: 'detach'; readonly sessionId: string }
  | {
      readonly type: 'frame';
      readonly sessionId: string;
      readonly frame: unknown;
      /**
       * 这一帧是**历史回放**，不是刚发生的事。
       *
       * 界面据此决定要不要把一条 `request` 帧当成"还等着人作答"。它自己判不出来：
       * 一条刚建好的会话与一条早就结束的会话，相位都是 `idle`，而按相位猜的那一版
       * 把**活着的**提问当历史丢掉了（实测：新建会话后的第一个审批请求不显示）。
       *
       * 只有宿主知道这件事——回放由它发起（`replayHistoryInto`），而停着的那些槽
       * 也在它手里（`RequestHub`）。
       */
      readonly replay?: boolean;
    }
  | {
      readonly type: 'status';
      readonly sessionId: string;
      readonly phase: SessionPhase;
      readonly reason?: string;
    }
  /**
   * **客户端自己的东西被改了**，现在就去重读一遍。
   *
   * 唯一一条不带 `sessionId` 的信封，而且是刻意的：外观是**整个客户端**的状态，
   * 不属于任何一条会话——按会话发的话，没订阅那条会话的窗口就收不到，而它显示的
   * 仍然是旧主题。
   *
   * 它也不是一条 `frame`：帧要进转录、要按序号去重、要能重放，而"去重读一次配置"
   * 三样都不需要，塞进帧流只会让历史里多出一条谁也读不懂的记录。
   *
   * 不发这一下的后果不是报错，是**改完了界面不变、要重启才看得见**——而在那之前
   * 屏幕上没有任何东西说"改成功了"。
   */
  | { readonly type: 'desktop'; readonly change: 'appearance' };

/**
 * 模型档案的类型**原样取自 core**，本包不另抄一份。
 *
 * 抄一份的下场是两边各加一个字段、且加的不是同一个：桌面端配好的档案在命令行里
 * 少一半，而两边的类型都"看起来对"。
 */
export type { ListedModelProfile, ModelProfile } from '@topos/core';
export type { ModelProfileDoc as ModelDoc } from '@topos/core';

export interface SessionLockRecord {
  readonly sessionId: string;
  readonly owner: 'desktop-host';
  readonly pid: number;
  /**
   * **哪一次进程**持有它（`ToposHost.lifecycleId`）。
   *
   * 只记 pid 不够用，两处会出事：一是强制接管改了锁文件却不通知原持有者，
   * 原持有者一收场就照着自己的名册把别人那把删了；二是 pid 会被系统回收，
   * 顶着旧号的无关进程会把上一次开机留下的锁当自己的删掉。
   *
   * 旧锁文件没有这个字段（`undefined`）——那种锁交还时一律不动，宁可留一把
   * 死锁让下次启动按存活性接管，也不要删掉一把可能是别人的。
   */
  readonly holder?: string;
  readonly acquiredAt: string;
}

export interface JsonRpcRequest {
  readonly jsonrpc: '2.0';
  readonly id: string | number;
  readonly method: string;
  readonly params?: unknown;
}

export interface JsonRpcSuccess {
  readonly jsonrpc: '2.0';
  readonly id: string | number;
  readonly result: unknown;
}

export interface JsonRpcFailure {
  readonly jsonrpc: '2.0';
  readonly id: string | number | null;
  readonly error: { readonly code: number; readonly message: string; readonly data?: unknown };
}

export type JsonRpcResponse = JsonRpcSuccess | JsonRpcFailure;
