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

import { createBashTool, createPowerShellTool } from './bash.js';
import { createEditTool } from './fs-edit.js';
import { createReadTool } from './fs-read.js';
import { createWriteTool } from './fs-write.js';
import type { ProcessRunner, SkillSource } from './ports.js';
import type { SearchEngine } from './search-fs.js';
import { createGlobTool, createGrepTool, type SearchCommands } from './search.js';
import { createSkillTool } from './skill.js';
import type { ShellDialect, Tool } from './types.js';

/** 顺序即呈现顺序：技能在前（它决定怎么干），执行在后。 */
export const DEFAULT_TOOL_NAMES = [
  'Skill',
  'Read',
  'Write',
  'Edit',
  'Glob',
  'Grep',
  'Bash',
] as const;

export type DefaultToolName = (typeof DEFAULT_TOOL_NAMES)[number];

/** 该方言下的默认工具名表。顺序与 `DEFAULT_TOOL_NAMES` 一致，只有最后一项会变。 */
export function defaultToolNamesFor(dialect: ShellDialect): readonly string[] {
  return DEFAULT_TOOL_NAMES.map((name) =>
    name === 'Bash' && dialect === 'powershell' ? 'PowerShell' : name,
  );
}

/**
 * 产物三件套的名字。**刻意不在 `DEFAULT_TOOL_NAMES` 里**，与 `ask_user` 同一先例：
 * 它们需要一份工作区级的资料库，而那要到组合根的工作区层才装配得出来。
 * 本表只是让「装了哪三个」有个可断言的说法，装配仍在 `composition/tools.ts`。
 */
export const ARTIFACT_TOOL_NAMES = [
  'artifact_publish',
  'artifact_search',
  'artifact_read',
] as const;

export type ArtifactToolName = (typeof ARTIFACT_TOOL_NAMES)[number];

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
  readonly skills: SkillSource;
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
}

export function createDefaultTools(options: DefaultToolsOptions): readonly Tool[] {
  const search = {
    ...(options.searchCommands === undefined ? {} : { commands: options.searchCommands }),
    ...(options.searchEngine === undefined ? {} : { engine: options.searchEngine }),
    runner: options.searchRunner,
  };
  return Object.freeze([
    createSkillTool({ skills: options.skills }),
    createReadTool(),
    createWriteTool(),
    createEditTool(),
    createGlobTool(search),
    createGrepTool(search),
    ...(options.bashTool === false
      ? []
      : [
          (options.shellDialect === 'powershell' ? createPowerShellTool : createBashTool)({
            ...(options.env === undefined ? {} : { env: options.env }),
            ...(options.shell === undefined ? {} : { shell: options.shell }),
            ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
            requiredEnforcement: options.requiredEnforcement,
            runner: options.runner,
            sandbox: options.sandbox,
          }),
        ]),
  ]);
}
