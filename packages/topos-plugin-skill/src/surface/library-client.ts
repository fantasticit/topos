import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import type {
  CatalogItem,
  SkillResourceRef,
  SkillFile,
  SkillCopyReceipt,
} from '../library-types.js';

export interface LibraryItem {
  readonly source?: CatalogItem;
  readonly name: string;
  readonly displayName: string;
  readonly resource: SkillResourceRef;
  readonly description?: string;
  readonly icon?: string;
  readonly author?: string;
  readonly version?: string;
  readonly updatedAt?: string;
  readonly categories?: readonly string[];
  readonly enabled?: boolean;
}
export interface DocumentReply {
  readonly path: string;
  readonly revision?: string;
  readonly body?: string;
  readonly editable: boolean;
  readonly unavailable?: 'binary' | 'too-large';
}
export interface ReaderState {
  readonly draft?: {
    readonly body: string;
    readonly baseRevision: string;
    readonly recovery: string;
  };
  readonly position?: { readonly revision: string; readonly offset: number };
}
export interface FileListing {
  readonly main: string;
  readonly files: readonly SkillFile[];
  readonly truncated: boolean;
}
export interface ImportPreview {
  readonly previewId: string;
  readonly kind: 'catalog' | 'skill';
  readonly items: readonly CatalogItem[];
  readonly expiresAt: number;
}
export type LibraryCall = <T>(method: string, params?: Record<string, unknown>) => Promise<T>;
export function libraryCall(client: PluginSurfaceClient): LibraryCall {
  return async <T>(method: string, params = {}) => (await client.callControl(method, params)) as T;
}
export function copyRequest(item: LibraryItem, scope: 'user' | 'workspace', workspaceId: string) {
  const id = crypto.randomUUID();
  return {
    resource: item.resource,
    operationId: id,
    name: `copy-${id}`,
    displayName: item.displayName,
    scope: scope === 'workspace' ? { kind: scope, workspaceId } : { kind: scope },
  };
}
/** 同一意图重试保持操作身份；通信失败时核对已提交回执。 */
export async function createCopy(call: LibraryCall, params: Record<string, unknown>) {
  try {
    return await call<SkillCopyReceipt>('skill.copy.create', params);
  } catch (error) {
    const status = await call<{ status: string; receipt?: SkillCopyReceipt }>(
      'skill.operation.status',
      { operationId: params.operationId },
    ).catch(() => undefined);
    if (status?.status === 'committed' && status.receipt !== undefined) {
      return status.receipt;
    }
    throw error;
  }
}
export const CATEGORY_LABELS: Readonly<Record<string, string>> = {
  all: '全部',
  integration: '集成',
  automation: '自动化',
  research: '研究',
  development: '开发',
  productivity: '效率',
  communication: '沟通',
  creative: '创意',
  knowledge: '知识',
  agent: '智能体',
  operations: '运维',
  security: '安全',
  finance: '财务',
  life: '生活',
};
