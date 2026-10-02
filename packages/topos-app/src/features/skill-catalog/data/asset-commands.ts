import { type AssetKind } from '@/features/skill-catalog/model/asset-types.js';
import type { HostBridge } from '../../../platform/host/host-bridge.js';

function callAsset(
  bridge: HostBridge,
  kind: AssetKind,
  action: 'read' | 'write' | 'remove',
  params: Record<string, unknown>,
): Promise<unknown> {
  const method = `${kind}.${action}`;
  return bridge.call(method, params);
}

/**
 * 取一份资产的正文。
 *
 * **读到的可能不是工作区里那一份**：专家支持多层来源，宿主读的与模型看到的是
 * 同一份，因此这里拿回来的可能是内置版本。
 *
 * **读不到时给不出正文，而不是一个空串**：空串会被下游当成"这份资产是空的"，
 * 保存一下就把它真的清空了。
 */
export async function readAsset(
  bridge: HostBridge,
  kind: AssetKind,
  name: string,
  workspaceId: string,
): Promise<string | undefined> {
  const raw = await callAsset(bridge, kind, 'read', { name, ...scopeOf(workspaceId) }).catch(
    () => undefined,
  );
  if (typeof raw !== 'object' || raw === null) {
    return undefined;
  }
  const body = (raw as { body?: unknown }).body;
  return typeof body === 'string' ? body : undefined;
}

/**
 * 写一份资产。**只落在工作区那一层**，因此编辑内置资产会在当前工作区建立同名覆盖。
 *
 * 成不成如实回答：冒充成功会让用户以为改动落了盘，而下次打开还是原样。
 */
export async function writeAsset(
  bridge: HostBridge,
  kind: AssetKind,
  name: string,
  body: string,
  workspaceId: string,
): Promise<boolean> {
  return callAsset(bridge, kind, 'write', { name, body, ...scopeOf(workspaceId) })
    .then(() => true)
    .catch(() => false);
}

/** 删除一份宿主已标记为可删除的资产。失败必须由上层说出口。 */
export async function removeAsset(
  bridge: HostBridge,
  kind: AssetKind,
  name: string,
  workspaceId: string,
): Promise<void> {
  await callAsset(bridge, kind, 'remove', { name, ...scopeOf(workspaceId) });
}

/** 没有工作区标识时不带这个字段——那表示"用宿主选中的那个"，带个空串会被当成点名了一个不存在的空间。 */
function scopeOf(workspaceId: string): { workspaceId?: string } {
  return workspaceId === '' ? {} : { workspaceId };
}
