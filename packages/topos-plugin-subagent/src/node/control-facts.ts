import type { LoadedExpertPackage, PluginControlContext, WorkspaceContext } from '@topos/core';

export class AssetControlError extends Error {
  readonly rpcCode: number;
  constructor(
    readonly code: string,
    message: string,
    options: { rpcCode?: number; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.rpcCode = options.rpcCode ?? -32000;
  }
}

export interface AssetControlFacts {
  readonly selectedWorkspaceId?: string | null;
  readonly environment?: Readonly<Record<string, string | undefined>>;
  openWorkspace(id: string): Promise<WorkspaceContext>;
  assets(): Promise<{ readonly packages: readonly LoadedExpertPackage[] }>;
  capabilityEnabled?(id: string): Promise<boolean>;
  notifyConfiguration?(namespace: string): void;
  removePlugin?(owner: string): Promise<{ readonly restartRequired: boolean }>;
}

export function assetControlFacts(context: PluginControlContext): AssetControlFacts {
  const raw = context.adapters.host;
  if (
    typeof raw !== 'object' ||
    raw === null ||
    !('openWorkspace' in raw) ||
    typeof raw.openWorkspace !== 'function' ||
    !('assets' in raw) ||
    typeof raw.assets !== 'function'
  ) {
    throw new AssetControlError('PLUGIN_ADAPTER_MISSING', '当前宿主没有提供资产与工作区读取服务。');
  }
  return raw as AssetControlFacts;
}

export function requiredAssetString(
  params: Readonly<Record<string, unknown>>,
  key: string,
): string {
  const value = params[key];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new AssetControlError('INVALID_PARAMS', `${key} 必须是非空字符串。`, { rpcCode: -32602 });
  }
  return value;
}

export async function assetWorkspace(
  context: PluginControlContext,
  params: Readonly<Record<string, unknown>>,
): Promise<WorkspaceContext> {
  const facts = assetControlFacts(context);
  const id =
    params.workspaceId === undefined
      ? facts.selectedWorkspaceId
      : requiredAssetString(params, 'workspaceId');
  if (!id) {
    throw new AssetControlError('NO_WORKSPACE', '请先选择工作空间，再管理专家与团队。');
  }
  return facts.openWorkspace(id);
}
