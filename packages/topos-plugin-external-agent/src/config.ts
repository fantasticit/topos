import { mutateSystemConfig, readSystemConfig, type DocStore } from '@topos/core';
import type { AgentProfile } from './ports.js';
import { record } from './providers/shared.js';

export const EXTERNAL_AGENT_NAMESPACE = 'topos.external-agent';
export interface ExternalAgentConfig {
  readonly version: 1;
  readonly profiles: readonly AgentProfile[];
}

const DEFAULTS: ExternalAgentConfig = {
  version: 1,
  profiles: [
    {
      id: 'codex',
      name: 'Codex',
      provider: 'codex',
      command: 'codex',
      model: 'gpt-6-astra',
      enabled: true,
    },
    { id: 'claude', name: 'Claude Code', provider: 'claude', command: 'claude', enabled: true },
    { id: 'gemini', name: 'Gemini CLI', provider: 'gemini', command: 'gemini', enabled: true },
  ],
};

export function externalConfigOf(
  extensions: Readonly<Record<string, unknown>>,
): ExternalAgentConfig {
  const raw = extensions[EXTERNAL_AGENT_NAMESPACE];
  if (raw === undefined) {
    return structuredClone(DEFAULTS);
  }
  const value = record(raw);
  if (value.version !== 1 || !Array.isArray(value.profiles)) {
    throw new Error('外部 Agent 配置版本或档案列表无效。');
  }
  const profiles = value.profiles.map(profileOf);
  if (new Set(profiles.map((profile) => profile.id)).size !== profiles.length) {
    throw new Error('外部 Agent 档案标识不得重复。');
  }
  return { version: 1, profiles };
}

export function profileOf(raw: unknown): AgentProfile {
  const value = record(raw);
  if (typeof value.id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,31}$/u.test(value.id)) {
    throw new Error('档案标识必须是 1 至 32 位小写字母、数字或连字符。');
  }
  if (value.provider !== 'codex' && value.provider !== 'claude' && value.provider !== 'gemini') {
    throw new Error('不支持指定的外部 Agent 类型。');
  }
  if (typeof value.enabled !== 'boolean') {
    throw new Error('档案启停设置无效。');
  }
  const name = requiredText(value.name, '显示名称');
  const command = requiredText(value.command, '程序路径');
  const model = value.model === undefined ? undefined : requiredText(value.model, '模型');
  return {
    id: value.id,
    provider: value.provider,
    enabled: value.enabled,
    name,
    command,
    ...(model === undefined ? {} : { model }),
  };
}

export function requiredText(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim() === '' || value.includes('\0')) {
    throw new Error(`${label}必须是非空文本。`);
  }
  return value;
}

export async function readExternalConfig(docs: DocStore): Promise<ExternalAgentConfig> {
  return externalConfigOf((await readSystemConfig(docs)).extensions ?? {});
}

export async function updateExternalConfig(
  docs: DocStore,
  update: (config: ExternalAgentConfig) => ExternalAgentConfig,
): Promise<ExternalAgentConfig> {
  return mutateSystemConfig(docs, (system) => {
    const next = externalConfigOf({
      [EXTERNAL_AGENT_NAMESPACE]: update(externalConfigOf(system.extensions ?? {})),
    });
    return {
      config: { ...system, extensions: { ...system.extensions, [EXTERNAL_AGENT_NAMESPACE]: next } },
      result: next,
    };
  });
}

export async function upsertExternalProfile(
  docs: DocStore,
  raw: unknown,
): Promise<ExternalAgentConfig> {
  const profile = profileOf(raw);
  return updateExternalConfig(docs, (config) => ({
    version: 1,
    profiles: [...config.profiles.filter((item) => item.id !== profile.id), profile],
  }));
}

export async function removeExternalProfile(
  docs: DocStore,
  id: string,
): Promise<ExternalAgentConfig> {
  return updateExternalConfig(docs, (config) => ({
    version: 1,
    profiles: config.profiles.filter((item) => item.id !== id),
  }));
}
