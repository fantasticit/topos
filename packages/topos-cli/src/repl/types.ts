/**
 * 持续会话的端口词汇（design D1 / D2）。
 *
 * 本文件把「一场对话」与「一次运行」这两件事分开成两个类型，而这正是整个持续
 * 会话形态的全部要点：**会话层与工作区层跨轮复用，运行层一轮一份**。
 *
 * 端口存在的理由是可测：循环层要验的是「读一行 → 分派 → 起一次运行 → 释放」这个
 * 形状对不对，验它不该先起一个真的模型端点；而会话侧要验的是「第二轮真的看得见
 * 第一轮」，验它就非得走真的组合根不可。两件事验的东西不同，因此接口在这里分家。
 */
import type { RunConnection } from '../commands/run.js';
import type { PromptAnswer, PromptView, ViewEvent } from '../render/types.js';
import type { UsageSettings } from '../render/usage.js';

/**
 * 读一行输入。**返回 `undefined` 表示输入已经结束**（EOF、管道关闭）。
 *
 * 不用 `''` 表示结束：空行是用户真的按了回车，它该被忽略而不是被当成收场。
 */
export type ReadLine = () => Promise<string | undefined>;

/** 一轮运行的规格。`runId` 由调用方给——协议帧头里本来就有一个。 */
export interface TurnSpec {
  readonly runId: string;
  readonly prompt: string;
  readonly maxTurns: number | undefined;
}

/**
 * 分层账本：**四层生命周期的唯一显形处**。
 *
 * `@topos/core` 的组合根刻意让上层不持有下层（那是它排除层级错配的办法），
 * 于是"忘了释放运行上下文"不会在任何集合里留下痕迹——几十轮之后只剩几十个
 * 悬着的中止监听器，而没有一个数据结构会因此变大。这份账把它显出来：
 * 运行开了几个、释放了几个，两者的差值就是悬着的数量。
 *
 * 它同时是「跨轮复用」的判据：会话层与工作区层的开启次数**不随轮数增长**，
 * 只有 `/new` 与切工作区才会让它们各自 +1。
 */
export interface ReplLedger {
  /** 已开出的运行上下文数（一轮一个）。 */
  readonly runsOpened: number;
  /** 已释放的运行上下文数。**必须与 `runsOpened` 齐头并进**。 */
  readonly runsReleased: number;
  /** 会话上下文被开出的次数。 */
  readonly sessionsOpened: number;
  /** 工作区上下文被开出的次数。 */
  readonly workspacesOpened: number;
}

/**
 * 一场持续会话的运行侧。
 *
 * **它不认识输入、也不认识界面**：拿到一句话，开一次运行，把连接交出去。
 * 谁开的谁关这条约定在这里体现为：`beginTurn` 交出的连接由调用方关闭，
 * 而运行上下文由本端口在运行体收尾时释放（那是它自己开的）。
 */
export interface ReplSession {
  /** 宿主支持时，在当前运行内追加持久指令。 */
  enqueue?(prompt: string): Promise<void>;
  readonly sessionId: string;
  readonly workspaceId: string;
  /** 本轮起用的模型名。`/model` 改的就是它，下一轮生效。 */
  readonly modelName: string;
  readonly ledger: ReplLedger;
  /** 起一轮运行。**调用方必须在该轮结束时关闭返回的连接**。 */
  beginTurn(spec: TurnSpec): Promise<RunConnection>;
  /** 归档当前会话并开一个新的（`/new`）。返回新会话标识；工作区与进程层不动。 */
  renew(): string;
  useModel(modelName: string): void;
  listWorkspaces(): Promise<readonly string[]>;
  /** 切工作区。**会话随之新开**——会话挂在工作区之下，留在旧会话上说不通。 */
  useWorkspace(workspaceId: string): Promise<void>;
  dispose(): void | Promise<void>;
}

/** 打开一场持续会话所需要的东西。生产实现见 `commands/repl-session.ts`。 */
export interface ReplSessionOptions {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly sessionId?: string | undefined;
  readonly now?: (() => number) | undefined;
}

/** 会话工厂。**测试注入替身，生产接真的组合根**。 */
export type ReplSessionOpener = (options: ReplSessionOptions) => Promise<ReplSession>;

/**
 * 持续会话的宿主接线：会话工厂与进程的输入输出。
 *
 * 打成一包而不是散在命令层的依赖表上，是因为它们**同进同出**——要么全是真的
 * （生产），要么全是替身（测试）。散着放，迟早出现一半真一半假的组合，
 * 而那种组合跑出来的结论不属于任何一种真实场景。
 */
export interface ReplHostDeps {
  readonly openSession?: ReplSessionOpener | undefined;
  readonly stdin?: NodeJS.ReadableStream | undefined;
  readonly stdout?: NodeJS.WritableStream | undefined;
  /** 清屏动作。缺省写一段回到左上角并清空的控制序列。 */
  readonly clearScreen?: (() => void) | undefined;
  /**
   * 界面挂载。**给了它就一定走界面**（测试注入自己的渲染宿主）；
   * 不给则由"标准输入是不是终端"决定：终端上挂常驻输入框，管道上退回按行读。
   */
  readonly mount?: MountReplUi | undefined;
}

/** 挂一个持续会话界面。生产实现见 `commands/repl-tui.tsx`。 */
export type MountReplUi = (options: ReplUiHostOptions) => ReplUiHost;

/**
 * 界面交给循环的那几根线。
 *
 * 类型写在这里而不是命令层，是因为**循环只认这几个动作**：给我下一行、
 * 把事件拿去画、一轮开始了、一轮结束了、有人按了中断。界面长什么样它不关心。
 */
export interface ReplUiHost {
  readonly readLine: ReadLine;
  readonly io: { readonly out: (text: string) => void; readonly err: (text: string) => void };
  readonly onEvent: (event: ViewEvent) => void;
  readonly onPrompt: (prompt: PromptView) => Promise<PromptAnswer>;
  readonly onTurnStart: (prompt: string) => void;
  readonly onTurnEnd: () => void;
  readonly interrupt: { subscribe(handler: () => void): () => void };
  unmount(): void;
}

export interface ReplUiHostOptions {
  readonly onBusySubmit?: (prompt: string) => Promise<void>;
  readonly productName: string;
  readonly version: string;
  readonly ascii: boolean;
  readonly settings: UsageSettings;
  readonly facts: () => {
    readonly sessionId: string;
    readonly workspaceId: string;
    readonly modelName: string;
    readonly branch: string | undefined;
    readonly cwd: string | undefined;
  };
  readonly now?: (() => number) | undefined;
  readonly intervalMs?: number | undefined;
  /** 输入流。**只用来听"它结束了"**——按键由界面自己收。 */
  readonly stdin?: NodeJS.ReadableStream | undefined;
}
