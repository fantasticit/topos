import { readFile } from 'node:fs/promises';

import { parseToposPluginManifest, type ToposPluginManifest } from '@topos/plugin-contract';
import { externalAgentPlugin, type AgentProfile } from '@topos/plugin-external-agent';
import type { PluginCliCommandContribution, PluginRegistrar } from '@topos/plugin-node-api';

import type { CliIo } from '@cli/cli.js';
import type { EnvTable } from '@cli/commands/config.js';
import { openProcess } from '@cli/commands/runtime-scopes.js';
import { resolveHome, resolveSettings } from '@cli/commands/settings.js';

export type ExternalArgs = { readonly kind: 'external-agent' } & (
  | { readonly action: 'list' | 'tasks' }
  | { readonly action: 'check' | 'remove'; readonly id: string }
  | { readonly action: 'upsert'; readonly profile: AgentProfile }
  | {
      readonly action: 'inspect' | 'logs' | 'diff' | 'cancel' | 'merge' | 'resume-pending';
      readonly id: string;
      readonly sessionId: string;
      readonly fingerprint?: string;
      readonly targetBranch?: string;
      readonly instructionId?: string;
    }
);

/** 与真实组合根一致：registrar 携带从发行清单解析出的 manifest 与插件身份。 */
async function pluginManifest(): Promise<ToposPluginManifest> {
  const source = await readFile(
    new URL('../../../../topos-plugin-external-agent/package.json', import.meta.url),
    'utf8',
  );
  return parseToposPluginManifest(source);
}

async function pluginCommand(): Promise<PluginCliCommandContribution> {
  let command: PluginCliCommandContribution | undefined;
  const manifest = await pluginManifest();
  await externalAgentPlugin.activate({
    plugin: { id: manifest.id, version: manifest.version, generation: 1 },
    manifest,
    register(kind: string, id: string, value: unknown) {
      if (kind === 'cli-command' && id === 'external-agent') {
        command = value as PluginCliCommandContribution;
      }
      return undefined;
    },
  } as unknown as PluginRegistrar);
  if (command === undefined) {
    throw new Error('外部 Agent 插件未注册顶层命令。');
  }
  return command;
}

function flag(name: string, value: string | undefined): readonly string[] {
  return value === undefined ? [] : [name, value];
}

function argvOf(command: ExternalArgs): readonly string[] {
  if (command.action === 'list' || command.action === 'tasks') {
    return [command.action];
  }
  if (command.action === 'check' || command.action === 'remove') {
    return [command.action, command.id];
  }
  if (command.action === 'upsert') {
    return [
      'upsert',
      command.profile.id,
      '--provider',
      command.profile.provider,
      '--name',
      command.profile.name,
      '--command',
      command.profile.command,
      '--enabled',
      String(command.profile.enabled),
      ...flag('--model', command.profile.model),
    ];
  }
  if (!('sessionId' in command)) {
    throw new Error('任务命令夹具缺少会话标识。');
  }
  return [
    command.action,
    command.id,
    '--session',
    command.sessionId,
    ...flag('--fingerprint', command.fingerprint),
    ...flag('--target-branch', command.targetBranch),
    ...flag('--instruction', command.instructionId),
  ];
}

/** 旧 CLI 集成用例改走插件命令；这里只负责搭建通用调用上下文。 */
export async function externalAgentCommand(
  command: ExternalArgs,
  deps: { readonly io: CliIo; readonly env: EnvTable; readonly homedir?: string | undefined },
): Promise<number> {
  const runtime = openProcess({
    home: resolveHome(deps.env, { homedir: deps.homedir }),
    env: deps.env,
    homedir: deps.homedir,
  });
  try {
    const settings = await resolveSettings(runtime, deps.env);
    return await (
      await pluginCommand()
    ).execute({
      argv: argvOf(command),
      io: deps.io,
      env: deps.env,
      runtime,
      userId: settings.userId,
      workspaceId: settings.workspaceId,
      now: Date.now,
      isProcessAlive: () => false,
    });
  } finally {
    runtime.dispose();
  }
}
