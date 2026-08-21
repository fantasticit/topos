/**
 * 默认工具表（tasks 5.9）。
 *
 * **不含子代理类入口**，且这件事有机检守着。它的意义不在「现在没写」，而在
 * 「将来有人顺手加进来时会变红」——子代理会把审批、边界、预算与可观测性的整套
 * 语义复制一份到一个新的执行面上，那必须是一次显式的设计决定，不是某次装配里
 * 多写的一行。
 *
 * 也不含提问工具：它**仅当宿主提供应答通道时**才注册（design D5 / D7），
 * 一个没有应答通道却在工具表里的提问工具，只会让模型卡在一次永远等不到回答的调用上。
 */
import type { SandboxSeam } from '../exec/sandbox.js';

import type { BackgroundProcesses } from './background.js';
import { createBackgroundTools } from './background-tools.js';
import { createBashTool, createPowerShellTool } from './bash.js';
import type { RuntimeWriteAccess } from './guard.js';
import { createEditTool } from './fs-edit.js';
import { createReadTool } from './fs-read.js';
import { createWriteTool } from './fs-write.js';
import type { ProcessRunner } from './ports.js';
import type { SearchEngine } from './search-fs.js';
import { createGlobTool, createGrepTool, type SearchCommands } from './search.js';
import type { ShellDialect, Tool } from './types.js';

/**
 * 顺序即呈现顺序：读写在前，执行在后。
 *
 * **`Skill` 不在这里了**：它随技能整块搬去了 `@topos/plugin-skill`，由那个包经
 * `toolExtensions` 贡献。它此前是这张表的第一项（"技能在前，它决定怎么干"），
 * 而那个位置的前提是"技能是运行时自带的"——外置之后不再成立：一台没装那个插件的
 * 机器里根本没有这个工具，把名字留在默认表里就是让这张表说假话。
 */
export const DEFAULT_TOOL_NAMES = ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'Bash'] as const;

export type DefaultToolName = (typeof DEFAULT_TOOL_NAMES)[number];

/** 该方言下的默认工具名表。顺序与 `DEFAULT_TOOL_NAMES` 一致，只有最后一项会变。 */
export function defaultToolNamesFor(dialect: ShellDialect): readonly string[] {
  return DEFAULT_TOOL_NAMES.map((name) =>
    name === 'Bash' && dialect === 'powershell' ? 'PowerShell' : name,
  );
}

/*
 * 产物三件套的名字表**搬去了 `@topos/plugin-artifact`**（那里的 `tools/index.ts`）。
 * 它从来就不在 `DEFAULT_TOOL_NAMES` 里——理由与 `CONTEXT_TOOL_NAMES` 一字不差：
 * 只认进程级端口的工具才进默认表。
 */

/**
 * 溢出回读工具的名字。**同样不在 `DEFAULT_TOOL_NAMES` 里**，理由与产物三件套一字不差：
 * 它要一份**会话级**的白名单（本会话日志里出现过哪些定位符），而会话层要到组合根才有。
 * 只认进程级端口的工具才进默认表——这条界线一旦模糊，`createDefaultTools` 就会开始
 * 索要它不该知道的上下文。
 */
export const CONTEXT_TOOL_NAMES = ['blob_read'] as const;

export type ContextToolName = (typeof CONTEXT_TOOL_NAMES)[number];

export interface DefaultToolsOptions {
  readonly sandbox: SandboxSeam;
  /** `Bash` 的子进程端口——**这条路径穿沙箱**。 */
  readonly runner: ProcessRunner;
  /**
   * 查找的子进程端口——**这条路径不穿沙箱**（tasks 5.6）。
   *
   * 单独一个参数而不是复用 `runner`，是为了让「两条独立接缝」在装配点就看得见：
   * 共用一个字段的话，某天有人把查找也包进沙箱都不会有人注意到。
   */
  readonly searchRunner: ProcessRunner;
  readonly requiredEnforcement: unknown;
  readonly shell?: readonly string[] | undefined;
  readonly env?: Readonly<Record<string, string>> | undefined;
  readonly timeoutMs?: number | undefined;
  readonly searchCommands?: SearchCommands | undefined;
  /**
   * 不起进程的查找实现。与 `searchCommands` 并列而不是二选一的类型：
   * 组合根按平台注入本项，宿主的显式命令仍然优先（`topos-windows-runnable` D-W3）。
   */
  readonly searchEngine?: SearchEngine | undefined;
  /**
   * `false` 表示**不装 `Bash`**（`topos-windows-runnable` D-W5）。缺省装。
   *
   * 正当理由只有一个：这台机器上沙箱不可用，装上等于给模型一条必然以
   * `never-ran`（终止整轮）收场的路。不装则模型改用读写与查找继续干活。
   *
   * **这不是 fail-open。** fail-closed 禁止的是「沙箱不可用却照样不受限地执行」；
   * 这里连执行的机会都不给。要不受限地跑命令仍然只能由用户显式选择完全访问模式。
   */
  readonly bashTool?: boolean | undefined;
  /**
   * 命令工具讲哪种方言，缺省 `bash`。
   *
   * **跟着解析出来的壳走，不跟着平台走**：有人在 Windows 上把 `TOPOS_SHELL` 指到
   * `bash.exe`，工具就该叫回 `Bash`；反过来在 macOS 上指到 `pwsh` 也一样。
   */
  readonly shellDialect?: ShellDialect | undefined;
  /**
   * `Read` 的 `scope: 'runtime'` 放行哪些目录（会话日志等），**由组合根从工作区
   * 作用域派生**（`runtimeReadableRoots`）。
   *
   * 缺省为空即那条路一律拒绝。这里刻意只接一份**别人算好的**清单而不自己去推：
   * 默认表认识的只有进程级端口，工作区层的东西要到组合根才有（同 `blob_read`
   * 不在本表里的理由）。
   */
  readonly readableRoots?: readonly string[] | undefined;
  /**
   * `Write` / `Edit` 的 `scope: 'runtime'` 放行哪些目录（主题等），**由组合根从
   * `runtimeWritableRoots` 那一份配置派生**，并在构造期经 `assertRuntimeWriteAccess`
   * 校验——一个把 `<home>/bin` 或会话日志圈进去的配置在这里当场炸。
   *
   * 缺省不给即那条路一律拒绝（fail-closed）。与 `readableRoots` 同样只接一份
   * **别人算好的**清单：默认表认识的只有进程级端口。
   */
  readonly runtimeWrite?: RuntimeWriteAccess | undefined;
  /**
   * 长驻进程的**会话级**注册表。不给即整条后台的路不装：`Bash` 的入参里不出现
   * `runInBackground`，`BackgroundOutput` / `BackgroundKill` 一个都不注册。
   *
   * **它是本表里第一个不属于进程层的东西**，而这条界线（"只认进程级端口的工具才进
   * 默认表"）此前挡住的是 `blob_read` 与产物三件套。放它进来的理由只有一条，但那条
   * 够硬：后台与前台必须共用 `Bash` 的**同一份**启动计划（沙箱包装、完整性核对），
   * 而 `Bash` 就在这张表里。把它挪到 `toolExtensions` 那条路上，就等于让"起一条命令"
   * 长出第二个入口——那正是这个仓反复栽的那件事。
   *
   * 代价用**可选**兑掉：不给就整块不装，`DEFAULT_TOOL_NAMES` 一个字都不变。
   */
  readonly background?: BackgroundProcesses | undefined;
}

export function createDefaultTools(options: DefaultToolsOptions): readonly Tool[] {
  const runtimeWrite =
    options.runtimeWrite === undefined ? {} : { runtimeWrite: options.runtimeWrite };
  const search = {
    ...(options.searchCommands === undefined ? {} : { commands: options.searchCommands }),
    ...(options.searchEngine === undefined ? {} : { engine: options.searchEngine }),
    runner: options.searchRunner,
  };
  return Object.freeze([
    createReadTool(
      options.readableRoots === undefined ? {} : { readableRoots: options.readableRoots },
    ),
    createWriteTool(runtimeWrite),
    createEditTool(runtimeWrite),
    createGlobTool(search),
    createGrepTool(search),
    ...(options.bashTool === false
      ? []
      : [
          (options.shellDialect === 'powershell' ? createPowerShellTool : createBashTool)({
            ...(options.env === undefined ? {} : { env: options.env }),
            ...(options.shell === undefined ? {} : { shell: options.shell }),
            ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
            ...(options.background === undefined ? {} : { background: options.background }),
            requiredEnforcement: options.requiredEnforcement,
            runner: options.runner,
            sandbox: options.sandbox,
          }),
          /*
           * 读输出与收走**跟着 `Bash` 一起装、一起不装**：命令工具都没装的部署里，
           * 一个只能读"没有的进程"的工具是纯噪音，而它每次请求都进上下文。
           */
          ...(options.background === undefined ? [] : createBackgroundTools(options.background)),
        ]),
  ]);
}
