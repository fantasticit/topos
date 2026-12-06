import { rm, stat } from 'node:fs/promises';
import path from 'node:path';

import { isSafePathSegment, openWorkspaceContext, type WorkspaceContext } from '@topos/core';
import {
  cliCommandContribution,
  type PluginCliCommandContext,
  type PluginCliCommandContribution,
} from '@topos/plugin-node-api';

import { SkillAlreadyInstalledError, installSkills } from './install.js';
import type { SkillSource } from './ports.js';
import { skillSurvivesRemoval } from './residual.js';
import { workspaceSkillSource } from './runtime.js';
import { userSkillsDirOf } from './user-skills.js';
import { forgetDisabledSkill, readSkillState, setSkillEnabled } from './state.js';

const EXIT_CODES = { OK: 0, USAGE: 2 } as const;

export type SkillCommandInput =
  | { readonly action: 'list' }
  | {
      readonly action: 'add';
      readonly source: string;
      readonly as: string | undefined;
      readonly force: boolean;
    }
  | { readonly action: 'remove' | 'enable' | 'disable'; readonly name: string };

export type SkillCommandParseResult =
  { readonly input: SkillCommandInput } | { readonly error: string };

function valueAt(argv: readonly string[], index: number): string | undefined {
  const value = argv[index];
  return value === undefined || value.startsWith('-') ? undefined : value;
}

/** 插件自己拥有命令语法；宿主只按顶层命令名路由。 */
export function parseSkillCommand(argv: readonly string[]): SkillCommandParseResult {
  const action = argv[0];
  if (action === 'list') {
    return argv.length === 1 ? { input: { action: 'list' } } : { error: `未知参数：${argv[1]}` };
  }
  if (action === 'remove' || action === 'enable' || action === 'disable') {
    const name = valueAt(argv, 1);
    if (name === undefined) {
      return { error: `skill ${action} 需要一个技能名` };
    }
    return argv.length === 2 ? { input: { action, name } } : { error: `未知参数：${argv[2]}` };
  }
  if (action !== 'add') {
    return {
      error: `skill 只有 list / add / remove / enable / disable 五个子命令，收到：${action ?? '（空）'}`,
    };
  }
  const source = valueAt(argv, 1);
  if (source === undefined) {
    return { error: 'skill add 需要一个目录或 git 地址' };
  }
  let as: string | undefined;
  let force = false;
  let index = 2;
  while (index < argv.length) {
    const token = argv[index];
    if (token === '--force') {
      force = true;
      index += 1;
      continue;
    }
    if (token !== '--as') {
      return { error: `未知参数：${String(token)}` };
    }
    as = valueAt(argv, index + 1);
    if (as === undefined) {
      return { error: '--as 需要一个技能名' };
    }
    index += 2;
  }
  return { input: { action: 'add', source, as, force } };
}

async function isDirectory(target: string): Promise<boolean> {
  try {
    return (await stat(target)).isDirectory();
  } catch {
    return false;
  }
}

function assertName(name: string): void {
  if (!isSafePathSegment(name)) {
    throw new Error(`技能名不合法：${name}；不得为空、不得是 . 或 ..、不得含路径分隔符。`);
  }
}

interface Target {
  readonly skillsDir: string;
  readonly skills: SkillSource;
  readonly workspace: WorkspaceContext;
}

async function openTarget(context: PluginCliCommandContext): Promise<Target> {
  const workspace = await openWorkspaceContext(context.runtime, {
    userId: context.userId,
    workspaceId: context.workspaceId,
    createIfMissing: true,
  });
  return {
    skillsDir: userSkillsDirOf(context.runtime, context.userId),
    skills: workspaceSkillSource(workspace),
    workspace,
  };
}

async function addCommand(
  context: PluginCliCommandContext,
  input: Extract<SkillCommandInput, { action: 'add' }>,
): Promise<number> {
  const target = await openTarget(context);
  try {
    const installed = await installSkills({ ...input, skillsDir: target.skillsDir });
    context.io.out(`已装：${installed.join('、')}`);
    context.io.out('技能正文会原样进入模型的上下文，装之前请自己读一遍。');
    return EXIT_CODES.OK;
  } finally {
    target.workspace.dispose();
  }
}

async function listCommand(context: PluginCliCommandContext): Promise<number> {
  const target = await openTarget(context);
  try {
    const names = [...(await target.skills.list())];
    if (names.length === 0) {
      context.io.out('当前没有可用技能；请使用 topos skill add <目录或 git 地址> 安装。');
      return EXIT_CODES.OK;
    }
    const { disabled } = await readSkillState(context.runtime.docs, context.userId);
    for (const name of names.sort()) {
      context.io.out(disabled.has(name) ? `${name}（已停用）` : name);
    }
    return EXIT_CODES.OK;
  } finally {
    target.workspace.dispose();
  }
}

async function removeCommand(context: PluginCliCommandContext, name: string): Promise<number> {
  assertName(name);
  const target = await openTarget(context);
  try {
    const destination = path.join(target.skillsDir, name);
    if (!(await isDirectory(destination))) {
      const known = [...(await target.skills.list())].includes(name);
      context.io.err(
        known
          ? `${name} 不在用户级目录里，本命令只移除该层；它可能是内置技能或工作区技能。`
          : `没有安装过 ${name}。`,
      );
      return EXIT_CODES.USAGE;
    }
    await rm(destination, { recursive: true, force: true });
    if (
      !(await skillSurvivesRemoval(
        {
          home: context.runtime.home,
          layout: context.runtime.layout,
          userId: context.userId,
          homedir: context.runtime.homedir,
        },
        context.workspace,
        name,
      ))
    ) {
      await forgetDisabledSkill(context.runtime.docs, context.userId, name);
    }
    context.io.out(`已移除：${name}`);
    return EXIT_CODES.OK;
  } finally {
    target.workspace.dispose();
  }
}

async function setEnabledCommand(
  context: PluginCliCommandContext,
  name: string,
  enabled: boolean,
): Promise<number> {
  assertName(name);
  const target = await openTarget(context);
  try {
    if (enabled || (await target.skills.list()).includes(name)) {
      await setSkillEnabled(context.runtime.docs, context.userId, name, enabled);
      context.io.out(
        enabled
          ? `已启用：${name}。自下一轮对话起生效。`
          : `已停用：${name}。自下一轮对话起，模型不再看到该技能；进行中的对话不受影响。`,
      );
      return EXIT_CODES.OK;
    }
    context.io.err(`没有名为 ${name} 的技能。请先用 topos skill list 查看已有技能。`);
    return EXIT_CODES.USAGE;
  } finally {
    target.workspace.dispose();
  }
}

export const SKILL_NOT_WRITABLE_CODE = 'topos.skill.not-writable';

function explainFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof SkillAlreadyInstalledError) {
    return `${message}要换成这一份，加 --force。`;
  }
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  if (code !== 'EPERM' && code !== 'EACCES' && code !== 'EROFS') {
    return message;
  }
  return (
    `${SKILL_NOT_WRITABLE_CODE}：${message}\n` +
    '技能安装在用户数据根的 skills/ 目录，而 agent 的工作区沙箱不包含该目录。\n' +
    '请将这条命令交给用户，由用户在自己的终端中执行。'
  );
}

function runInput(context: PluginCliCommandContext, input: SkillCommandInput): Promise<number> {
  switch (input.action) {
    case 'list':
      return listCommand(context);
    case 'remove':
      return removeCommand(context, input.name);
    case 'enable':
    case 'disable':
      return setEnabledCommand(context, input.name, input.action === 'enable');
    case 'add':
      return addCommand(context, input);
  }
}

async function executeSkillCommand(context: PluginCliCommandContext): Promise<number> {
  const parsed = parseSkillCommand(context.argv);
  if ('error' in parsed) {
    context.io.err(parsed.error);
    return EXIT_CODES.USAGE;
  }
  try {
    return await runInput(context, parsed.input);
  } catch (error) {
    context.io.err(explainFailure(error));
    return EXIT_CODES.USAGE;
  }
}

/** 由统一 catalog 激活的顶层命令贡献。 */
export const skillCliCommand: PluginCliCommandContribution = cliCommandContribution({
  execute: executeSkillCommand,
});
