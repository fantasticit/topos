import { isSafePathSegment } from '@topos/core';

export const LOCAL_AGENT_PROVIDERS = ['claude-code', 'codex'] as const;
export type LocalAgentProvider = (typeof LOCAL_AGENT_PROVIDERS)[number];

export interface ToposAgentRuntime {
  readonly kind: 'topos';
}

export interface LocalAgentRuntime {
  readonly kind: 'local-cli';
  readonly provider: LocalAgentProvider;
  readonly command: string;
  readonly version?: string | undefined;
}

export interface A2aAgentRuntime {
  readonly kind: 'a2a';
  readonly agentCardUrl: string;
  /** 只保存环境变量名；长期令牌不进入工作区文档。 */
  readonly bearerTokenEnv?: string | undefined;
}

export type AgentRuntime = ToposAgentRuntime | LocalAgentRuntime | A2aAgentRuntime;

export interface AgentProfile {
  readonly id: string;
  readonly displayName: string;
  readonly description: string;
  readonly instructions: string;
  /** 复用现有专家配置，决定内部运行时的工具边界。 */
  readonly expert: string;
  readonly tools: readonly string[];
  readonly runtime: AgentRuntime;
}

function recordOf(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${label} 必须是对象`);
  }
  return value as Record<string, unknown>;
}

function requiredText(raw: Record<string, unknown>, key: string): string {
  const value = raw[key];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${key} 缺失或为空`);
  }
  return value.trim();
}

function optionalText(raw: Record<string, unknown>, key: string): string | undefined {
  const value = raw[key];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${key} 必须是非空字符串`);
  }
  return value.trim();
}

function stringList(raw: Record<string, unknown>, key: string): readonly string[] {
  const value = raw[key];
  if (!Array.isArray(value) || !value.every((entry) => typeof entry === 'string' && entry !== '')) {
    throw new Error(`${key} 必须是字符串数组`);
  }
  return [...new Set(value)];
}

function runtimeOf(value: unknown): AgentRuntime {
  const raw = recordOf(value, 'runtime');
  const kind = requiredText(raw, 'kind');
  if (kind === 'topos') {
    return { kind };
  }
  if (kind === 'local-cli') {
    const provider = requiredText(raw, 'provider');
    if (!(LOCAL_AGENT_PROVIDERS as readonly string[]).includes(provider)) {
      throw new Error(`不支持的本机 Agent：${provider}`);
    }
    const version = optionalText(raw, 'version');
    return {
      kind,
      provider: provider as LocalAgentProvider,
      command: requiredText(raw, 'command'),
      ...(version === undefined ? {} : { version }),
    };
  }
  if (kind === 'a2a') {
    if ('token' in raw || 'apiKey' in raw || 'secret' in raw) {
      throw new Error('远程 Agent 的凭据必须使用环境变量引用，不能写入档案');
    }
    const agentCardUrl = requiredText(raw, 'agentCardUrl');
    let parsed: URL;
    try {
      parsed = new URL(agentCardUrl);
    } catch {
      throw new Error('agentCardUrl 必须是有效 URL');
    }
    if (
      parsed.protocol !== 'https:' &&
      !/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\//.test(agentCardUrl)
    ) {
      throw new Error('远程 Agent 必须使用 HTTPS；仅本机地址允许 HTTP');
    }
    const bearerTokenEnv = optionalText(raw, 'bearerTokenEnv');
    return { kind, agentCardUrl, ...(bearerTokenEnv === undefined ? {} : { bearerTokenEnv }) };
  }
  throw new Error(`不支持的 Agent 运行方式：${kind}`);
}

export function parseAgentProfile(text: string, expectedId: string): AgentProfile {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new Error('Agent 档案不是有效 JSON', { cause: error });
  }
  const raw = recordOf(value, 'Agent 档案');
  const id = requiredText(raw, 'id');
  if (!isSafePathSegment(id) || id !== expectedId) {
    throw new Error(`Agent 标识必须与文件名一致且不含路径分隔符：${expectedId}`);
  }
  const expert = requiredText(raw, 'expert');
  if (!isSafePathSegment(expert)) {
    throw new Error('expert 必须是不含路径分隔符的名称');
  }
  return {
    id,
    displayName: requiredText(raw, 'displayName'),
    description: requiredText(raw, 'description'),
    instructions: requiredText(raw, 'instructions'),
    expert,
    tools: stringList(raw, 'tools'),
    runtime: runtimeOf(raw.runtime),
  };
}

export function serializeAgentProfile(profile: AgentProfile): string {
  return `${JSON.stringify(profile, null, 2)}\n`;
}
