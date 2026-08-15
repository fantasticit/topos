/**
 * 插件宿主：**三方代码跑在别的进程里**（design §14 的 T2 层）。
 *
 * 本模块存在的全部理由只有一句：进程内跑三方代码，等于三方拥有你的全部权限——
 * 它能读凭证、能改注册表、能让整个运行时随它一起崩。因此这里**没有**、将来也不该有
 * 任何 `import()` / `require()` / `eval`：把插件代码拉进本进程的入口一个都不留。
 * 本模块只做四件事，一件都不能少——**起得来、数得清、杀得掉、死了有交代**
 * （与 `work/job.ts`、`subagent/registry.ts` 同一副骨架，理由也是同一条）。
 *
 * 四条边界：
 *
 *  1. **经 `subprocess` 接缝起进程**，本模块不认识 `node:child_process`。
 *  2. **环境逐条给，不隐式继承宿主**（`topos-sandbox` D10）。合并等于把宿主的一切
 *     （含模型端点凭证）默认交给三方进程，而这条泄漏路径不会有任何测试变红——
 *     它只能靠"本文件根本不读 `process.env`"来挡。
 *  3. **能力声明即限制策略**。清单解析出的 `PluginPolicy` 是唯一来源：文件效果经
 *     `sandbox` 接缝、出站网络经 `egress` 接缝，两条都在**起进程那一步**生效，
 *     而不是停在一个配置对象里。两份配置必然漂移，漂移的方向永远是更松。
 *  4. **不做自动重启**。一个反复崩溃的插件被自动拉起，只会把一次可见的故障
 *     变成一串没人看的日志；且"崩了就重来"会让带副作用的插件把副作用做两遍。
 *     崩溃是终态，重新拉起要由激活事件（即一次真实的使用）驱动。
 */
import path from 'node:path';

import type { SandboxSeam } from '../exec/index.js';
import {
  decodeServerFrame,
  isRequestFrame,
  type DecodeError,
  type ServerFrame,
} from '../protocol/index.js';
import type { ProcessRunResult, ProcessRunner } from '../tools/ports.js';

import {
  PluginError,
  type PluginActivation,
  type PluginContribution,
  type PluginId,
  type PluginManifest,
  type PluginPolicy,
  type PluginState,
} from './types.js';

/** 已装好、已审计过的一个插件。清单与策略都是**解析好的**，本模块不解析清单。 */
export interface InstalledPlugin {
  readonly manifest: PluginManifest;
  /** 与清单同源的限制策略。本模块只消费，不推导——推导在 `manifest.ts`。 */
  readonly policy: PluginPolicy;
  /** 包根的绝对路径。`manifest.entry` 相对它解析，且**不得越出它**。 */
  readonly root: string;
}

/**
 * 出站网络的限制接缝。
 *
 * **单独一个接缝，不并进 `sandbox`**：沙箱的模式词汇表只描述文件效果，网络与进程
 * 可见性按 design §10 是各自独立的接缝。做成**必填**是有意的——给不出限制手段却照样
 * 把一个"声明不碰网络"的插件起起来，就是静默的不受限透传，与 fail-closed 直接冲突。
 */
export interface EgressConfinement {
  /** 把命令行包装成"没有出站网络"的形态。做不到就抛，别原样还回来。 */
  confineEgress(argv: readonly string[]): readonly string[];
}

/**
 * 账本上的一条插件记录。
 *
 * 比 `PluginState` 多一个持有者标识：**没有它，一条重启后仍写着 running 的记录
 * 没有任何办法自证**。与作业、子代理的孤儿判定同一形状。
 */
export interface PluginRecord extends PluginState {
  /** 持有它的运行时实例。**没记就是没记**——判不出孤儿时不许猜。 */
  readonly lifecycleId?: string | undefined;
}

export interface PluginHostOptions {
  /** 已装好的插件。**造出宿主不等于起进程**——起不起由激活事件说了算。 */
  readonly plugins: readonly InstalledPlugin[];
  readonly runner: ProcessRunner;
  readonly sandbox: SandboxSeam;
  readonly egress: EgressConfinement;
  /** 插件进程的工作目录，同时是沙箱策略里的工作区根。 */
  readonly workspaceRoot: string;
  /**
   * 插件进程的**完整**环境变量表。不隐式继承宿主（`topos-sandbox` D10）。
   */
  readonly env: Readonly<Record<string, string>>;
  /** 运行时实例标识。孤儿判定靠它。 */
  readonly lifecycleId: string;
  /**
   * 怎么把一个插件变成一条命令行。缺省是"把入口当可执行文件"。
   *
   * 做成接缝而不是在这里猜解释器：Node 插件是 `[node, entry]`，二进制插件是 `[entry]`，
   * 而"该用哪个解释器"是宿主的部署事实，不是清单能说清的事。
   */
  readonly argvOf?: ((plugin: InstalledPlugin) => readonly string[]) | undefined;
  /** 插件发来的帧往哪转。**与界面同构**，本模块不解释载荷。 */
  readonly onFrame?: ((id: PluginId, frame: ServerFrame) => void) | undefined;
  /** 帧因越权没被转发的出口。静默丢弃等于让越权尝试查无实据。 */
  readonly onReject?: ((id: PluginId, error: PluginError, line: string) => void) | undefined;
  /** 帧解不出来的出口。复用协议自己的错误词汇表，不另造一套。 */
  readonly onFrameError?: ((id: PluginId, error: DecodeError, line: string) => void) | undefined;
  readonly timeoutMs?: number | undefined;
  readonly now?: (() => number) | undefined;
}

export interface PluginHost {
  /**
   * 一个激活事件到了：把命中的插件拉起来。返回**本次真的起了**哪些。
   *
   * 幂等：已经在跑的不会被起第二次。起不来的记成 `failed` 而**不抛**——
   * 一个装坏了的插件不该让整轮对话炸掉，但它必须在账本上看得见。
   */
  activate(activation: PluginActivation): readonly PluginId[];
  /** 全部插件的当前状态，按安装顺序。**没激活过的也在里面**（`idle`）。 */
  list(): readonly PluginRecord[];
  /**
   * 当前**可用**的贡献点 → 插件。
   *
   * 崩掉的插件从这里消失——这就是"该插件贡献的能力标记为不可用"的落点。
   * `idle` 仍算可用：按需拉起的插件在被用到之前本来就没有进程。
   */
  contributions(): ReadonlyMap<PluginContribution, readonly PluginId[]>;
  /** 停一个插件。**真的杀掉进程**，不是把记录标一下。返回是否真有它在跑。 */
  stop(id: PluginId): Promise<boolean>;
  stopAll(): Promise<void>;
}

/** 插件进程的墙钟上限。比作业宽松：常驻型插件本来就该活得比一条命令久。 */
export const DEFAULT_PLUGIN_TIMEOUT_MS = 60 * 60_000;

/**
 * 缺省的入口解析：把 `entry` 当相对包根的可执行文件。
 *
 * **越界即拒**：一个写着 `../../../bin/sh` 的入口等于拿别人的可执行文件冒充插件，
 * 而它此后享受的是这个插件被审批过的那份策略。
 */
export function pluginEntryArgv(plugin: InstalledPlugin): readonly string[] {
  const root = path.resolve(plugin.root);
  const entry = path.resolve(root, plugin.manifest.entry);
  if (entry !== root && !entry.startsWith(root + path.sep)) {
    throw new PluginError(
      'manifest-invalid',
      `插件 ${plugin.manifest.id} 的入口 ${plugin.manifest.entry} 落在包根之外（解析为 ${entry}）；` +
        '拿包外的可执行文件冒充入口，等于让它套用这个插件被审批过的策略。',
    );
  }
  return [entry];
}

/**
 * 孤儿插件：写着 running、但持有者不是当前运行时实例。
 *
 * 与作业、子代理的孤儿判定同一个形状。**纯函数**——进程重启后重新读账本，
 * 结论逐条相同。
 */
export function orphanPluginsOf(
  records: readonly PluginRecord[],
  lifecycleId: string,
): readonly PluginRecord[] {
  return records.filter(
    (record) =>
      record.status === 'running' &&
      record.lifecycleId !== undefined &&
      record.lifecycleId !== lifecycleId,
  );
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 一次进程结局对应的插件终态。
 *
 * **`stopped` 与 `failed` 必须分开**：被叫停不是一次失败（与作业同规矩），
 * 把它记成失败会让重试策略、失败预算与人看账本时的判断全建在一个假事实上。
 */
function terminalOf(
  cancelled: boolean,
  result: ProcessRunResult,
): { status: PluginState['status']; reason?: string } {
  if (cancelled) {
    return { status: 'stopped', reason: '已取消' };
  }
  if (result.spawnError !== undefined) {
    return { status: 'failed', reason: `插件没能启动：${result.spawnError}` };
  }
  if (result.timedOut) {
    return { status: 'failed', reason: '插件进程超时，已被收走' };
  }
  if (result.exitCode === 0) {
    return { status: 'stopped' };
  }
  return { status: 'failed', reason: `插件进程以退出码 ${String(result.exitCode)} 结束` };
}

interface Entry {
  readonly controller: AbortController;
  cancelled: boolean;
  finished: Promise<void>;
}

interface Ctx {
  readonly plugins: readonly InstalledPlugin[];
  readonly options: PluginHostOptions;
  readonly argvOf: (plugin: InstalledPlugin) => readonly string[];
  readonly now: () => number;
  readonly records: Map<PluginId, PluginRecord>;
  readonly running: Map<PluginId, Entry>;
}

/**
 * 一行文本该不该、能不能变成一帧。
 *
 * 三种结局都要有出口：**转发** / **越权被拒** / **解不出来**。而不以 `{` 开头的行
 * 一律当作插件自己的日志放过——插件往 stdout 写点人话是常态，把它算成协议错误，
 * 只会让真正的协议错误淹没在噪音里。
 */
function handleLine(ctx: Ctx, plugin: InstalledPlugin, line: string): void {
  const text = line.trim();
  if (text === '' || !text.startsWith('{')) {
    return;
  }
  const decoded = decodeServerFrame(text);
  if (!decoded.ok) {
    ctx.options.onFrameError?.(plugin.manifest.id, decoded.error, text);
    return;
  }
  const denial = denialOf(plugin, decoded.frame);
  if (denial !== undefined) {
    ctx.options.onReject?.(plugin.manifest.id, denial, text);
    return;
  }
  ctx.options.onFrame?.(plugin.manifest.id, decoded.frame);
}

/**
 * 越权判定：**声明什么才做得了什么**。
 *
 * 只挡提问一类——审批请求是宿主自己在替插件问，不该被插件的能力声明挡住；
 * 事件是单向告知，挡了也没有意义。
 */
function denialOf(plugin: InstalledPlugin, frame: ServerFrame): PluginError | undefined {
  if (!isRequestFrame(frame) || frame.request.type !== 'input' || plugin.policy.askUser) {
    return undefined;
  }
  return new PluginError(
    'capability-denied',
    `插件 ${plugin.manifest.id} 未声明 ask-user 能力，它发出的提问请求不予转发；` +
      '要向用户提问，请在清单里声明该能力并重新审批。',
  );
}

/** 把 `onOutput` 的分片切成行，尾巴留到下一次；进程收场时再冲一次。 */
function createLineSink(deliver: (line: string) => void): {
  push: (chunk: string) => void;
  flush: () => void;
} {
  let buffer = '';
  return {
    push(chunk: string): void {
      buffer += chunk;
      let index = buffer.indexOf('\n');
      while (index >= 0) {
        deliver(buffer.slice(0, index));
        buffer = buffer.slice(index + 1);
        index = buffer.indexOf('\n');
      }
    },
    flush(): void {
      // 没有换行收尾的最后一帧照样要转发：进程写完就退出是插件的常态，
      // 少一个换行就把最后一帧吞掉，等于让"它到底说没说"取决于它有没有加换行。
      const tail = buffer;
      buffer = '';
      if (tail !== '') {
        deliver(tail);
      }
    },
  };
}

/**
 * 把一条原始命令行套上这个插件被审批过的那两层限制。
 *
 * 顺序是有意的：**出网限制在最外层**——它要罩住的是整棵进程树，包括沙箱包装器自己。
 */
function confineFor(ctx: Ctx, plugin: InstalledPlugin): readonly string[] {
  const confined = ctx.options.sandbox.confine(ctx.argvOf(plugin), {
    mode: plugin.policy.mode,
    workspaceRoot: ctx.options.workspaceRoot,
  });
  return plugin.policy.network ? confined.argv : ctx.options.egress.confineEgress(confined.argv);
}

function settle(ctx: Ctx, id: PluginId, status: PluginState['status'], reason?: string): void {
  const startedAt = ctx.records.get(id)?.startedAt;
  ctx.records.set(id, {
    id,
    status,
    ...(reason === undefined ? {} : { reason }),
    ...(startedAt === undefined ? {} : { startedAt }),
    lifecycleId: ctx.options.lifecycleId,
  });
}

function startOne(ctx: Ctx, plugin: InstalledPlugin): boolean {
  const id = plugin.manifest.id;
  let argv: readonly string[];
  try {
    argv = confineFor(ctx, plugin);
  } catch (error) {
    // 限制手段拿不到就**不起**（fail-closed），但要留痕：静默跳过等于这个插件
    // 从此人间蒸发，而用户以为它装上了。
    settle(ctx, id, 'failed', `插件没能启动：${messageOf(error)}`);
    return false;
  }

  const controller = new AbortController();
  const entry: Entry = { controller, cancelled: false, finished: Promise.resolve() };
  ctx.running.set(id, entry);
  ctx.records.set(id, {
    id,
    status: 'running',
    startedAt: ctx.now(),
    lifecycleId: ctx.options.lifecycleId,
  });

  const sink = createLineSink((line) => handleLine(ctx, plugin, line));
  // **不 await**：拉起插件这件事本身要立刻返回，否则激活事件会卡住整轮推进。
  entry.finished = (async () => {
    try {
      const result = await ctx.options.runner.run({
        argv,
        cwd: ctx.options.workspaceRoot,
        env: ctx.options.env,
        timeoutMs: ctx.options.timeoutMs ?? DEFAULT_PLUGIN_TIMEOUT_MS,
        signal: controller.signal,
        onOutput: (chunk) => sink.push(chunk),
      });
      sink.flush();
      const terminal = terminalOf(entry.cancelled, result);
      settle(ctx, id, terminal.status, terminal.reason);
    } catch (error) {
      // 端口本身炸了（而不是插件失败）。**仍然要给它一个交代**：不给的话这条记录
      // 会永远停在 running，而进程早就没了——僵尸正是这么来的。
      sink.flush();
      settle(ctx, id, 'failed', `插件运行器异常：${messageOf(error)}`);
    } finally {
      ctx.running.delete(id);
    }
  })();
  return true;
}

async function stopOne(ctx: Ctx, id: PluginId): Promise<boolean> {
  const entry = ctx.running.get(id);
  if (entry === undefined) {
    // 已收尾 / 没起过 / 根本没这个插件，都是**幂等的假，不是错误**。
    return false;
  }
  // 先置标志再中止：结局据它把 `failed` 与 `stopped` 分开，顺序反了会撞上
  // "进程已经死了但标志还没置"的窗口。
  entry.cancelled = true;
  entry.controller.abort();
  await entry.finished;
  return true;
}

export function createPluginHost(options: PluginHostOptions): PluginHost {
  const ctx: Ctx = {
    plugins: [...options.plugins],
    options,
    argvOf: options.argvOf ?? pluginEntryArgv,
    now: options.now ?? ((): number => Date.now()),
    records: new Map<PluginId, PluginRecord>(),
    running: new Map<PluginId, Entry>(),
  };
  for (const plugin of ctx.plugins) {
    ctx.records.set(plugin.manifest.id, { id: plugin.manifest.id, status: 'idle' });
  }

  return Object.freeze({
    activate(activation: PluginActivation): readonly PluginId[] {
      const started: PluginId[] = [];
      for (const plugin of ctx.plugins) {
        const id = plugin.manifest.id;
        if (!plugin.manifest.activation.includes(activation) || ctx.running.has(id)) {
          continue;
        }
        if (startOne(ctx, plugin)) {
          started.push(id);
        }
      }
      return started;
    },

    list(): readonly PluginRecord[] {
      return ctx.plugins.map(
        (plugin) =>
          ctx.records.get(plugin.manifest.id) ?? { id: plugin.manifest.id, status: 'idle' },
      );
    },

    contributions(): ReadonlyMap<PluginContribution, readonly PluginId[]> {
      const map = new Map<PluginContribution, PluginId[]>();
      for (const plugin of ctx.plugins) {
        if (ctx.records.get(plugin.manifest.id)?.status === 'failed') {
          continue;
        }
        for (const contribution of plugin.manifest.contributions) {
          const ids = map.get(contribution) ?? [];
          ids.push(plugin.manifest.id);
          map.set(contribution, ids);
        }
      }
      return map;
    },

    stop: (id: PluginId): Promise<boolean> => stopOne(ctx, id),

    async stopAll(): Promise<void> {
      for (const id of [...ctx.running.keys()]) {
        await stopOne(ctx, id);
      }
    },
  });
}
