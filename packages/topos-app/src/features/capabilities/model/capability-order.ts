import type { CapabilityRow } from '@/platform/host/contracts/capability-listings.js';

/**
 * 「内置插件」一组的排序（topos-plugin-config-subpage design，用户 2026-10-15 裁决，取代 #238 的四档）。
 *
 * 一级键只看声明与状态：需要配置（已启用但缺配置，卡上有「待配置」提示）→ 可以配置（有
 * 「配置」入口）→ 无配置项。二级键沿用「可开关 → 固定启用」。同档只比较原始下标，
 * 插件清单仍然拥有自己的内部顺序，App 不另造一张插件表。不含任何插件特判。
 */
export function orderedCapabilitiesOf(
  capabilities: readonly CapabilityRow[],
  hasConfigEntry: (block: CapabilityRow) => boolean,
): CapabilityRow[] {
  return capabilities
    .map((block, index) => ({ block, index, rank: rankOf(block, hasConfigEntry(block)) }))
    .sort((left, right) => left.rank - right.rank || left.index - right.index)
    .map(({ block }) => block);
}

function rankOf(block: CapabilityRow, configurable: boolean): number {
  const fixed =
    block.pinned !== undefined || block.requiredBy !== undefined || block.lockedBy !== undefined;
  let tier = 2;
  if (block.needsConfig !== undefined) {
    tier = 0;
  } else if (configurable) {
    tier = 1;
  }
  return tier * 2 + (fixed ? 1 : 0);
}
