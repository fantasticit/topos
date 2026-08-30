import path from 'node:path';
import type { SummonRef } from '../protocol/summon.js';
import type { WorkspaceContext } from './workspace.js';

export type SessionAssetSelection =
  | { readonly state: 'missing'; readonly raw: null }
  | { readonly state: 'legacy'; readonly raw: Readonly<Record<string, unknown>> }
  | { readonly state: 'none' }
  | { readonly state: 'selected'; readonly selection: SummonRef };

function selectionKey(workspace: WorkspaceContext, sessionId: string): string {
  // 保留已发行的文档路径；文件名不是资产种类或解析分支。
  return path.join(workspace.scope.paths.sessions, sessionId, 'team.json');
}

function invalidSelection(): Error {
  return Object.assign(new Error('会话资产选择记录无效。请重新选择资产后重试。'), {
    code: 'INVALID_ASSET_SELECTION',
  });
}

export function parseAssetSelectionRef(raw: unknown): SummonRef {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw invalidSelection();
  }
  const { kind, id, provider } = raw as Record<string, unknown>;
  if (typeof kind !== 'string' || !kind.trim() || typeof id !== 'string' || !id.trim()) {
    throw invalidSelection();
  }
  if (provider !== undefined && (typeof provider !== 'string' || !provider.trim())) {
    throw invalidSelection();
  }
  return {
    kind: kind.trim(),
    id: id.trim(),
    ...(typeof provider === 'string' ? { provider: provider.trim() } : {}),
  };
}

/** 只读取基础引用。遗留正文交回提供方解释；显式取消与损坏不能回退成默认选择。 */
export async function readSessionAssetSelection(
  workspace: WorkspaceContext,
  sessionId: string,
): Promise<SessionAssetSelection> {
  const text = await workspace.process.docs.read(selectionKey(workspace, sessionId));
  if (text === null) {
    return { state: 'missing', raw: null };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw invalidSelection();
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw invalidSelection();
  }
  const document = raw as Record<string, unknown>;
  if (!Object.hasOwn(document, 'summoned')) {
    return { state: 'legacy', raw: document };
  }
  return document.summoned === null
    ? { state: 'none' }
    : { state: 'selected', selection: parseAssetSelectionRef(document.summoned) };
}

export async function writeSessionAssetSelection(
  workspace: WorkspaceContext,
  sessionId: string,
  selection: SummonRef | undefined,
): Promise<void> {
  const summoned = selection === undefined ? null : parseAssetSelectionRef(selection);
  await workspace.process.docs.write(
    selectionKey(workspace, sessionId),
    `${JSON.stringify({ summoned }, null, 2)}\n`,
  );
}
