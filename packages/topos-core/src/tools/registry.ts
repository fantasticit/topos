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

import { createBashTool } from './bash.js';
import { createEditTool } from './fs-edit.js';
import { createReadTool } from './fs-read.js';
import { createWriteTool } from './fs-write.js';
import type { ProcessRunner, SkillSource } from './ports.js';
import { createGlobTool, createGrepTool, type SearchCommands } from './search.js';
import { createSkillTool } from './skill.js';
import type { Tool } from './types.js';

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
}

export function createDefaultTools(options: DefaultToolsOptions): readonly Tool[] {
  const search = {
    ...(options.searchCommands === undefined ? {} : { commands: options.searchCommands }),
    runner: options.searchRunner,
  };
  return Object.freeze([
    createSkillTool({ skills: options.skills }),
    createReadTool(),
    createWriteTool(),
    createEditTool(),
    createGlobTool(search),
    createGrepTool(search),
    createBashTool({
      ...(options.env === undefined ? {} : { env: options.env }),
      ...(options.shell === undefined ? {} : { shell: options.shell }),
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
      requiredEnforcement: options.requiredEnforcement,
      runner: options.runner,
      sandbox: options.sandbox,
    }),
  ]);
}
