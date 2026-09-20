import { asAssets } from '@/features/skill-catalog/data/assets-parse.js';
import type { WorkspaceAssets } from '@/features/skill-catalog/model/skill-catalog-service.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { asStrings } from '@/shared/lib/parse-rows.js';

/**
 * 目录失效后的严格重读：三类结果要么一起落地，要么一类都不改。
 *
 * 开场加载允许老宿主缺少某个方法并把那一栏降级为空；运行中刷新不同——把一次短暂
 * 失败解释成空目录，会让原本可见的技能、专家和工作流同时消失。
 */
export async function refreshWorkspaceAssets(
  bridge: HostBridge,
  workspaceId: string,
): Promise<WorkspaceAssets> {
  const scope = { workspaceId };
  const [skills, experts, workflows] = await Promise.all([
    bridge.call('skill.list', scope),
    bridge.call('expert.list', scope),
    bridge.call('workflow.list', scope),
  ]);
  return {
    skills: asAssets(skills),
    experts: asAssets(experts),
    workflows: asStrings(workflows),
  };
}
