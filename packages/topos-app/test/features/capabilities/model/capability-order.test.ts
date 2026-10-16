/**
 * 「内置插件」排序：一级键（需要配置 → 可以配置 → 无配置项）× 二级键（可开关 → 固定启用），
 * 同档保持清单原序。只断言顺序，不断言文案。
 */
import { describe, expect, it } from 'vitest';

import { orderedCapabilitiesOf } from '@/features/capabilities/model/capability-order.js';
import type { CapabilityRow } from '@/platform/host/contracts/capability-listings.js';

function row(id: string, extra: Partial<CapabilityRow> = {}): CapabilityRow {
  return { id, packageName: `@fixture/${id}`, enabled: true, selfEnabled: true, ...extra };
}

const CONFIGURABLE = new Set(['cfg-a', 'cfg-fixed', 'cfg-b', 'need-fixed-cfg', 'need-cfg']);

function order(rows: CapabilityRow[]): string[] {
  return orderedCapabilitiesOf(rows, (block) => CONFIGURABLE.has(block.id)).map((one) => one.id);
}

describe('orderedCapabilitiesOf', () => {
  it('需要配置在最前，其次可以配置，最后无配置项；各档内先可开关后固定启用', () => {
    const rows = [
      row('plain-fixed', { pinned: 'x' }),
      row('plain-a'),
      row('cfg-fixed', { requiredBy: ['@fixture/plain-a'] }),
      row('need-fixed', { pinned: 'x', needsConfig: 'y' }),
      row('cfg-a'),
      row('plain-c'),
      row('need-cfg', { needsConfig: 'y' }),
      row('need-fixed-cfg', { lockedBy: 'ENV', needsConfig: 'y' }),
      row('cfg-b'),
      row('plain-b'),
    ];
    expect(order(rows)).toEqual([
      'need-cfg',
      'need-fixed',
      'need-fixed-cfg',
      'cfg-a',
      'cfg-b',
      'cfg-fixed',
      'plain-a',
      'plain-c',
      'plain-b',
      'plain-fixed',
    ]);
  });

  it('需要配置的两档：可开关在前、固定启用在后，同档保持原序', () => {
    const rows = [
      row('n-fixed', { pinned: 'x', needsConfig: 'y' }),
      row('n-2', { needsConfig: 'y' }),
      row('n-1', { needsConfig: 'y' }),
    ];
    expect(order(rows)).toEqual(['n-2', 'n-1', 'n-fixed']);
  });

  it('没有配置入口的待配置项仍排在「可以配置」之前', () => {
    expect(order([row('cfg-a'), row('stray', { needsConfig: 'y' })])).toEqual(['stray', 'cfg-a']);
  });
});
