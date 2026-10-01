import { asAssets } from '@/features/skill-catalog/data/assets-parse.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { callPluginControl } from '@/platform/host/plugin-control.js';
import type { ListedAsset } from '@/platform/host/contracts/asset-listings.js';

/**
 * 运行中刷新不能把畸形响应解释为空目录：那会让原本可见的技能凭空消失。
 * 老宿主的字符串数组仍然是合法协议；对象行至少必须给出非空名称。
 */
function assertSkillRows(value: unknown): asserts value is readonly unknown[] {
  const valid =
    Array.isArray(value) &&
    value.every((row) => {
      if (typeof row === 'string') {
        return row.trim() !== '';
      }
      if (typeof row !== 'object' || row === null) {
        return false;
      }
      const name = (row as { readonly name?: unknown }).name;
      return typeof name === 'string' && name.trim() !== '';
    });
  if (!valid) {
    throw new Error(
      '技能目录未能刷新：后台服务返回了无法识别的数据。现有目录已保留，请稍后重试；若持续出现，请重启应用。',
    );
  }
}

export async function refreshSkills(
  bridge: HostBridge,
  workspaceId: string,
): Promise<readonly ListedAsset[]> {
  const response = await callPluginControl(bridge, 'skill.list', { workspaceId });
  assertSkillRows(response);
  return asAssets(response);
}
