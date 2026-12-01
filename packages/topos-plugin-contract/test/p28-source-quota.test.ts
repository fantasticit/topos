/**
 * P2-8 契约：来源额度快照（来源、窗口、剩余、重置、采集时点、有效性）。
 *
 * - 清单：`sessionEngines[].quota` 可选，指向本清单已登记的 control；用它须声明协议 1.14 起。
 * - 快照：闭合解析。未知有效性按「暂不可用」（向前兼容）；声称有效却没有可比的周窗口时
 *   按「不提供订阅额度」，不做假换算；剩余只在有效时保留，夹到 0–100 并取整。
 * 夹具一律中性。
 */
import { describe, expect, it } from 'vitest';

import {
  PluginManifestError,
  SOURCE_QUOTA_MIN_PROTOCOL,
  SOURCE_QUOTA_STATES,
  parseToposPluginManifest,
  sourceQuotaSnapshotOf,
} from '@/index.js';

const ICON = 'data:image/svg+xml;base64,PHN2Zy8+';
const QUOTA_PROTOCOL = `${String(SOURCE_QUOTA_MIN_PROTOCOL.major)}.${String(SOURCE_QUOTA_MIN_PROTOCOL.minor)}`;

function manifestWith(engine: Record<string, unknown>, protocol = QUOTA_PROTOCOL): string {
  return JSON.stringify({
    name: '@fixture/plugin-a',
    version: '1.0.0',
    toposPlugin: {
      protocol,
      runtime: { entry: 'dist/plugin.js' },
      capability: {
        key: 'fixture-a',
        title: '示例能力甲',
        description: '用于验证来源额度声明。',
        defaultEnabled: true,
        dependencies: [],
        requires: [],
        modelSlots: [],
      },
      declares: {
        tools: [],
        prompts: [],
        controls: ['fixture.engines.models', 'fixture.engines.quota'],
        surfaces: [],
        appActions: [],
        events: [],
        interceptors: [],
        backgroundServices: [],
        providedSlots: [],
        consumedSlots: [],
        brandIcons: [{ id: 'seed-a', src: ICON }],
        sessionEngines: [engine],
      },
    },
  });
}

const ENGINE = {
  id: 'engine-a',
  title: '示例引擎甲',
  brandIcon: 'seed-a',
  models: 'fixture.engines.models',
  permissionLevels: ['ask-outside'],
};

function rejected(engine: Record<string, unknown>, protocol?: string): boolean {
  try {
    parseToposPluginManifest(manifestWith(engine, protocol));
  } catch (error) {
    expect(error).toBeInstanceOf(PluginManifestError);
    return true;
  }
  return false;
}

describe('sessionEngines[].quota 清单声明', () => {
  it('声明了已登记的 control 即物化；没声明时不出现该键', () => {
    const declared = parseToposPluginManifest(
      manifestWith({ ...ENGINE, quota: 'fixture.engines.quota' }),
    );
    expect(declared.declares.sessionEngines?.[0]?.quota).toBe('fixture.engines.quota');
    const plain = parseToposPluginManifest(manifestWith(ENGINE));
    expect('quota' in (plain.declares.sessionEngines?.[0] ?? {})).toBe(false);
  });

  it('拒收：control 未登记、不是字符串', () => {
    expect(rejected({ ...ENGINE, quota: 'fixture.unknown' })).toBe(true);
    expect(rejected({ ...ENGINE, quota: 7 })).toBe(true);
  });

  it('用了 quota 却声称低于 1.14：当场拒收；不用 quota 时 1.13 照常解析', () => {
    expect(SOURCE_QUOTA_MIN_PROTOCOL).toEqual({ major: 1, minor: 14 });
    expect(rejected({ ...ENGINE, quota: 'fixture.engines.quota' }, '1.13')).toBe(true);
    expect(rejected(ENGINE, '1.13')).toBe(false);
    expect(rejected({ ...ENGINE, quota: 'fixture.engines.quota' }, '2.0')).toBe(false);
  });
});

describe('来源额度快照的闭合解析', () => {
  const AVAILABLE = {
    sourceId: 'source-a',
    state: 'available',
    window: 'week',
    remainingPercent: 64,
    resetsAt: 1_700_000_000_000,
    capturedAt: 1_699_000_000_000,
  };

  it('有效快照六格原样收下，多余字段丢弃', () => {
    expect(sourceQuotaSnapshotOf({ ...AVAILABLE, account: 'x' })).toEqual(AVAILABLE);
  });

  it('剩余夹到 0–100 并向下取整', () => {
    expect(sourceQuotaSnapshotOf({ ...AVAILABLE, remainingPercent: 64.9 })?.remainingPercent).toBe(
      64,
    );
    expect(sourceQuotaSnapshotOf({ ...AVAILABLE, remainingPercent: 140 })?.remainingPercent).toBe(
      100,
    );
    expect(sourceQuotaSnapshotOf({ ...AVAILABLE, remainingPercent: -3 })?.remainingPercent).toBe(0);
  });

  it('声称有效却缺剩余：按暂不可用，不显示 0%', () => {
    const parsed = sourceQuotaSnapshotOf({ ...AVAILABLE, remainingPercent: undefined });
    expect(parsed?.state).toBe('unavailable');
    expect(parsed?.remainingPercent).toBeUndefined();
  });

  it('没有可比的周窗口：按不提供订阅额度，不做假换算', () => {
    for (const window of [undefined, 'day', 7]) {
      const parsed = sourceQuotaSnapshotOf({ ...AVAILABLE, window });
      expect(parsed?.state).toBe('not-subscription');
      expect(parsed?.remainingPercent).toBeUndefined();
    }
  });

  it('未知有效性按暂不可用（向前兼容）；非有效态不带剩余', () => {
    expect(sourceQuotaSnapshotOf({ ...AVAILABLE, state: 'future-state' })).toEqual({
      sourceId: 'source-a',
      state: 'unavailable',
      resetsAt: AVAILABLE.resetsAt,
      capturedAt: AVAILABLE.capturedAt,
    });
    expect(sourceQuotaSnapshotOf({ ...AVAILABLE, state: 'stale' })?.remainingPercent).toBe(
      undefined,
    );
    expect(SOURCE_QUOTA_STATES).toEqual(['available', 'unavailable', 'stale', 'not-subscription']);
  });

  it('时间不是正的有限数时丢掉该格', () => {
    const parsed = sourceQuotaSnapshotOf({ ...AVAILABLE, resetsAt: 'soon', capturedAt: -1 });
    expect(parsed).toEqual({
      sourceId: 'source-a',
      state: 'available',
      window: 'week',
      remainingPercent: 64,
    });
  });

  it.each([null, 'source-a', { ...AVAILABLE, sourceId: '' }, { ...AVAILABLE, sourceId: 3 }])(
    '没有来源标识即整条不收：%j',
    (value) => {
      expect(sourceQuotaSnapshotOf(value)).toBeUndefined();
    },
  );
});
