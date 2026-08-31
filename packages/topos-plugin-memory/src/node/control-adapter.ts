import type { PluginControlContext, WorkspaceContext } from '@topos/core';

export class MemoryControlError extends Error {
  readonly rpcCode: number;
  constructor(
    readonly code: string,
    message: string,
    options: { readonly rpcCode?: number } = {},
  ) {
    super(message);
    this.name = 'MemoryControlError';
    this.rpcCode = options.rpcCode ?? -32000;
  }
}

export interface MemoryControlTarget {
  readonly process: PluginControlContext['process'];
  readonly userId: string;
  readonly selectedWorkspaceId: string | null;
  workspaceOf(id: string): Promise<WorkspaceContext>;
}

interface Facts {
  readonly userId: string;
  readonly selectedWorkspaceId?: string | null;
  openWorkspace?(id: string): Promise<WorkspaceContext>;
  configuration?(namespace: string): Promise<Readonly<Record<string, unknown>> | undefined>;
  updateConfiguration?(namespace: string, patch: Readonly<Record<string, unknown>>): Promise<void>;
}

function factsOf(context: PluginControlContext): Facts {
  const raw = context.adapters.host;
  if (
    typeof raw !== 'object' ||
    raw === null ||
    !('userId' in raw) ||
    typeof raw.userId !== 'string'
  ) {
    throw new MemoryControlError(
      'PLUGIN_ADAPTER_MISSING',
      '当前宿主未提供用户上下文。请重启后台服务后重试。',
    );
  }
  return raw as Facts;
}

export function memoryControlTarget(context: PluginControlContext): MemoryControlTarget {
  const facts = factsOf(context);
  return {
    process: context.process,
    userId: facts.userId,
    selectedWorkspaceId: facts.selectedWorkspaceId ?? null,
    workspaceOf: (id) => {
      if (facts.openWorkspace === undefined) {
        throw new MemoryControlError(
          'PLUGIN_ADAPTER_MISSING',
          '当前宿主未提供工作区服务。请重启后台服务后重试。',
        );
      }
      return facts.openWorkspace(id);
    },
  };
}

export function failWorkspace(): never {
  throw new MemoryControlError('NO_WORKSPACE', '请先选择工作空间，再管理工作区记忆。');
}

export function requiredString(params: Readonly<Record<string, unknown>>, field: string): string {
  const value = params[field];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new MemoryControlError('INVALID_PARAMS', `${field} 必须是非空字符串。`, {
      rpcCode: -32602,
    });
  }
  return value;
}

export function optionalString(
  params: Readonly<Record<string, unknown>>,
  field: string,
): string | undefined {
  return params[field] === undefined ? undefined : requiredString(params, field);
}

export async function proposalSettings(
  context: PluginControlContext,
  method: string,
  params: Readonly<Record<string, unknown>>,
): Promise<{ readonly memoryProposals: boolean }> {
  const facts = factsOf(context);
  if (method === 'set-proposal-settings') {
    if (typeof params.enabled !== 'boolean') {
      throw new MemoryControlError('INVALID_PARAMS', 'enabled 必须是布尔值。', { rpcCode: -32602 });
    }
    if (facts.updateConfiguration === undefined) {
      throw new MemoryControlError(
        'PLUGIN_ADAPTER_MISSING',
        '当前宿主未提供配置写入服务。请重启后台服务后重试。',
      );
    }
    await facts.updateConfiguration('topos.memory', { memoryProposals: params.enabled });
    return { memoryProposals: params.enabled };
  }
  const own = await facts.configuration?.('topos.memory');
  const legacy =
    own?.memoryProposals === undefined ? await facts.configuration?.('desktop') : undefined;
  return { memoryProposals: (own?.memoryProposals ?? legacy?.memoryProposals) === true };
}
