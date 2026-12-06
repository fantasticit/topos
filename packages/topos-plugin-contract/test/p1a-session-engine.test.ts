/**
 * P1-a 契约：插件可声明「整会话执行引擎」（`declares.sessionEngines`，协议 1.13 起），
 * 会话展示可附引擎绑定事实（`engineBinding`），会话输入可带引擎选择（`engine`）。
 * 平台只校验结构与清单内交叉引用，不认识任何具体引擎；夹具一律中性。
 */
import { describe, expect, it } from 'vitest';

import {
  PluginManifestError,
  SESSION_ENGINES_MIN_PROTOCOL,
  SESSION_ENGINE_PERMISSIONS,
  parseToposPluginManifest,
  sessionEngineBindingOf,
  sessionEngineSelectionOf,
} from '@/index.js';

const CURRENT = `${String(SESSION_ENGINES_MIN_PROTOCOL.major)}.${String(SESSION_ENGINES_MIN_PROTOCOL.minor)}`;
const ICON = 'data:image/svg+xml;base64,PHN2Zy8+';

function manifestWith(declares: Record<string, unknown>, protocol = CURRENT): string {
  return JSON.stringify({
    name: '@fixture/plugin-a',
    version: '1.0.0',
    toposPlugin: {
      protocol,
      runtime: { entry: 'dist/plugin.js' },
      capability: {
        key: 'fixture-a',
        title: '示例能力甲',
        description: '用于验证引擎声明。',
        defaultEnabled: true,
        dependencies: [],
        requires: [],
        modelSlots: [],
      },
      declares: {
        tools: [],
        prompts: [],
        controls: ['fixture.engines.models'],
        surfaces: [],
        appActions: [],
        events: [],
        interceptors: [],
        backgroundServices: [],
        providedSlots: [],
        consumedSlots: [],
        brandIcons: [{ id: 'seed-a', src: ICON }],
        ...declares,
      },
    },
  });
}

const ENGINE = {
  id: 'engine-a',
  title: '示例引擎甲',
  brandIcon: 'seed-a',
  models: 'fixture.engines.models',
  permissionLevels: ['ask-outside', 'full'],
};

function rejected(declares: Record<string, unknown>, protocol?: string): boolean {
  try {
    parseToposPluginManifest(manifestWith(declares, protocol));
  } catch (error) {
    expect(error).toBeInstanceOf(PluginManifestError);
    return true;
  }
  return false;
}

describe('sessionEngines 清单声明', () => {
  it('合法声明物化并冻结', () => {
    const manifest = parseToposPluginManifest(
      manifestWith({ sessionEngines: [ENGINE, { ...ENGINE, id: 'engine-b' }] }),
    );
    expect(manifest.declares.sessionEngines).toEqual([ENGINE, { ...ENGINE, id: 'engine-b' }]);
    expect(Object.isFrozen(manifest.declares.sessionEngines)).toBe(true);
    expect(Object.isFrozen(manifest.declares.sessionEngines?.[0]?.permissionLevels)).toBe(true);
  });

  it('没有声明时不出现该键（与今天的清单完全一致）', () => {
    const manifest = parseToposPluginManifest(manifestWith({}));
    expect('sessionEngines' in manifest.declares).toBe(false);
  });

  it('四档权限全部是合法取值', () => {
    const manifest = parseToposPluginManifest(
      manifestWith({
        sessionEngines: [{ ...ENGINE, permissionLevels: SESSION_ENGINE_PERMISSIONS }],
      }),
    );
    expect(manifest.declares.sessionEngines?.[0]?.permissionLevels).toEqual(
      SESSION_ENGINE_PERMISSIONS,
    );
  });

  it.each([
    ['图标种子不在本清单 brandIcons 里', { ...ENGINE, brandIcon: 'seed-z' }],
    ['列模型的 control 未登记', { ...ENGINE, models: 'fixture.unknown' }],
    ['档位越界', { ...ENGINE, permissionLevels: ['ask-outside', 'everything'] }],
    ['档位为空', { ...ENGINE, permissionLevels: [] }],
    ['档位重复', { ...ENGINE, permissionLevels: ['full', 'full'] }],
    ['id 不合文法', { ...ENGINE, id: 'Engine A' }],
    ['显示名为空', { ...ENGINE, title: '  ' }],
    ['多余字段', { ...ENGINE, owner: '@fixture/plugin-b' }],
    ['不是对象', 'engine-a'],
  ])('拒收：%s', (_case, engine) => {
    expect(rejected({ sessionEngines: [engine] })).toBe(true);
  });

  it('id 重复拒收', () => {
    expect(rejected({ sessionEngines: [ENGINE, { ...ENGINE }] })).toBe(true);
  });

  it('清单没有 brandIcons 时任何引擎声明都拒收', () => {
    expect(rejected({ brandIcons: undefined, sessionEngines: [ENGINE] })).toBe(true);
  });

  it('不是数组拒收', () => {
    expect(rejected({ sessionEngines: ENGINE })).toBe(true);
  });

  it('协议低于 1.13 却用了新键：当场拒收；同一清单不用新键时 1.12 照常解析', () => {
    expect(rejected({ sessionEngines: [ENGINE] }, '1.12')).toBe(true);
    expect(rejected({ sessionEngines: [ENGINE] }, '1.9')).toBe(true);
    expect(rejected({}, '1.12')).toBe(false);
    expect(rejected({ sessionEngines: [ENGINE] }, '2.0')).toBe(false);
  });
});

describe('会话展示的引擎绑定事实', () => {
  const BINDING = {
    owner: '@fixture/plugin-a',
    engineId: 'engine-a',
    ref: 'opaque-ref-1',
    label: '示例引擎甲',
    permission: 'ask-outside',
  };

  it('闭合解析：五格齐全才收，多余字段丢弃', () => {
    expect(sessionEngineBindingOf(BINDING)).toEqual(BINDING);
    expect(sessionEngineBindingOf({ ...BINDING, script: 'x' })).toEqual(BINDING);
  });

  it.each([
    null,
    'engine-a',
    { ...BINDING, owner: '' },
    { ...BINDING, engineId: undefined },
    { ...BINDING, ref: '' },
    { ...BINDING, ref: 'x'.repeat(1025) },
    { ...BINDING, label: '   ' },
    { ...BINDING, permission: 'everything' },
    { ...BINDING, permission: undefined },
  ])('拒收无效绑定 %#', (value) => {
    expect(sessionEngineBindingOf(value)).toBeUndefined();
  });
});

describe('会话输入的引擎选择', () => {
  const SELECTION = { engineId: 'engine-a', ref: 'opaque-ref-1', permission: 'native-auto' };

  it('闭合解析：三格齐全才收，多余字段丢弃', () => {
    expect(sessionEngineSelectionOf(SELECTION)).toEqual(SELECTION);
    expect(sessionEngineSelectionOf({ ...SELECTION, owner: '@fixture/plugin-b' })).toEqual(
      SELECTION,
    );
  });

  it('思考档位可选：短串原样带上，非法值当没给、不拒整条选择', () => {
    expect(sessionEngineSelectionOf({ ...SELECTION, thinking: 'xhigh' })).toEqual({
      ...SELECTION,
      thinking: 'xhigh',
    });
    expect(sessionEngineSelectionOf({ ...SELECTION, thinking: 'x'.repeat(65) })).toEqual(SELECTION);
    expect(sessionEngineSelectionOf({ ...SELECTION, thinking: 3 })).toEqual(SELECTION);
  });

  it.each([
    undefined,
    { ...SELECTION, engineId: '' },
    { ...SELECTION, ref: 7 },
    { ...SELECTION, permission: 'danger-full-access' },
    { engineId: 'engine-a', ref: 'opaque-ref-1' },
  ])('拒收无效选择 %#', (value) => {
    expect(sessionEngineSelectionOf(value)).toBeUndefined();
  });
});
