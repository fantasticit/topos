import type { HostBridge } from '@/platform/host/host-bridge.js';
import { callPluginControl } from '@/platform/host/plugin-control.js';
import { explanationOf, type ArtifactExplanation } from '../model/library-explain.js';

/**
 * 问宿主一句：这个标识的结局是什么。
 *
 * **老宿主不认这个方法时给不出解释，而不是让整页崩掉**——代价至多是点下去仍然
 * 没有反应，那正是接线之前的样子。
 */
export async function explainArtifact(
  bridge: HostBridge,
  id: string,
  workspaceId?: string,
): Promise<ArtifactExplanation | undefined> {
  const raw = await callPluginControl(bridge, 'library.explain', {
    id,
    ...(workspaceId === undefined || workspaceId === '' ? {} : { workspaceId }),
  }).catch(() => undefined);
  return explanationOf(id, raw);
}
