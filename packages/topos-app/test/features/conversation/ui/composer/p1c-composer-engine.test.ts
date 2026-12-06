/**
 * P1-c：输入区对整会话引擎的判据。只用中性夹具（示例插件甲 / 乙、示例引擎甲）。
 * 断言的是选择身份、收起判据与「要不要另开会话」，不断言任何文案。
 */
import { describe, expect, it } from 'vitest';
import {
  composerEngineOf,
  effectiveModelSelection,
  engineSelectionOfBinding,
  nativeControlsCollapsed,
  selectionStartsNewSession,
} from '@/features/conversation/ui/composer/composer-engine.js';
import { composerModelReady } from '@/features/conversation/ui/composer/composer-model-readiness.js';
import {
  addressedOwnerOf,
  annotationsFor,
} from '@/features/conversation/ui/composer/composer-address.js';
import { sessionEngineModelsOf } from '@/platform/host/contracts/session-engine-listings.js';

const binding = {
  owner: '示例插件甲',
  engineId: 'engine-a',
  ref: 'model-1',
  label: '示例引擎甲',
  permission: 'ask-outside' as const,
};
const engine = {
  kind: 'engine',
  owner: '示例插件甲',
  engineId: 'engine-a',
  ref: 'model-1',
} as const;

describe('引擎选择与会话绑定', () => {
  it('会话绑定恢复成引擎选择；没有绑定即没有', () => {
    expect(engineSelectionOfBinding(binding)).toEqual(engine);
    expect(engineSelectionOfBinding(undefined)).toBeUndefined();
  });

  it('没有记忆时按绑定恢复成引擎行；记住了别的选择（含换回主模型）以记忆为准', () => {
    expect(effectiveModelSelection(undefined, binding)).toEqual(engine);
    expect(effectiveModelSelection(undefined, undefined)).toBeUndefined();
    const profile = { kind: 'profile', profileId: 'p' } as const;
    expect(effectiveModelSelection(profile, binding)).toEqual(profile);
    const other = { ...engine, ref: 'model-2' };
    expect(effectiveModelSelection(other, binding)).toEqual(other);
    const otherEngine = { ...engine, engineId: 'engine-b' };
    expect(effectiveModelSelection(otherEngine, binding)).toEqual(otherEngine);
    expect(effectiveModelSelection(profile, undefined)).toEqual(profile);
  });

  it('只有引擎选择才写进输入区的引擎事实', () => {
    expect(composerEngineOf(engine)).toEqual({
      owner: '示例插件甲',
      engineId: 'engine-a',
      ref: 'model-1',
    });
    expect(composerEngineOf({ kind: 'profile', profileId: 'p' })).toBeUndefined();
    expect(composerEngineOf(undefined)).toBeUndefined();
  });

  it('引擎事实带上该行可用档位与会话绑定记下的档位；换了引擎就不沿用绑定档位', () => {
    const row = {
      owner: '示例插件甲',
      engineId: 'engine-a',
      ref: 'model-1',
      displayName: '示例模型一',
      engineTitle: '示例引擎甲',
      sourceId: 'source-a',
      sourceTitle: '示例来源甲',
      ready: true,
      permissionLevels: ['read-only', 'ask-outside'],
    };
    expect(composerEngineOf(engine, [row], binding)).toEqual({
      owner: '示例插件甲',
      engineId: 'engine-a',
      ref: 'model-1',
      permissionLevels: ['read-only', 'ask-outside'],
      permission: 'ask-outside',
    });
    expect(composerEngineOf(engine, [{ ...row, defaultPermission: 'read-only' }])).toEqual({
      owner: '示例插件甲',
      engineId: 'engine-a',
      ref: 'model-1',
      permissionLevels: ['read-only', 'ask-outside'],
      defaultPermission: 'read-only',
    });
    const other = { ...engine, engineId: 'engine-b' };
    expect(composerEngineOf(other, [row], binding)).toEqual({
      owner: '示例插件甲',
      engineId: 'engine-b',
      ref: 'model-1',
    });
  });

  it('这一句交给谁：没有收件人时先看引擎选择，再看会话归属；附注只带给它', () => {
    const fact = composerEngineOf(engine);
    expect(addressedOwnerOf({ engine: fact })).toBe('示例插件甲');
    expect(addressedOwnerOf({ engine: fact, holder: '示例插件乙' })).toBe('示例插件甲');
    expect(addressedOwnerOf({ holder: '示例插件乙' })).toBe('示例插件乙');
    const notes = new Map([
      ['示例插件甲', { a: 1 }],
      ['示例插件乙', { b: 2 }],
    ]);
    expect(annotationsFor({ engine: fact }, notes)).toEqual({ 示例插件甲: { a: 1 } });
  });

  it('模型与权限控件：模型优先绑定的会话不收起；只有归属没有绑定时照旧收起', () => {
    expect(nativeControlsCollapsed({ holder: '示例插件甲', engineHeld: true })).toBe(false);
    expect(nativeControlsCollapsed({ holder: '示例插件甲', engineHeld: false })).toBe(true);
    expect(nativeControlsCollapsed({ holder: '示例插件甲' })).toBe(true);
    expect(nativeControlsCollapsed({})).toBe(false);
  });

  it('无归属的会话（含已有对话、有最近一轮引擎绑定的）怎么换都留在原会话', () => {
    const base = { sessionId: 's1' } as const;
    expect(selectionStartsNewSession(engine, base)).toBe(false);
    expect(selectionStartsNewSession({ kind: 'profile', profileId: 'p' }, base)).toBe(false);
    expect(selectionStartsNewSession(engine, { sessionId: null })).toBe(false);
    const perTurn = { ...base, binding };
    expect(selectionStartsNewSession({ kind: 'profile', profileId: 'p' }, perTurn)).toBe(false);
    expect(selectionStartsNewSession({ ...engine, engineId: 'engine-b' }, perTurn)).toBe(false);
    expect(selectionStartsNewSession({ ...engine, owner: '示例插件乙' }, perTurn)).toBe(false);
  });

  it('归属已写定的会话：归别的插件时选引擎行另开；旧的持有引擎会话换出该引擎另开', () => {
    const base = { sessionId: 's1' } as const;
    expect(selectionStartsNewSession(engine, { ...base, holder: '示例插件乙' })).toBe(true);
    expect(selectionStartsNewSession(engine, { ...base, holder: '示例插件甲' })).toBe(false);
    expect(
      selectionStartsNewSession(
        { kind: 'profile', profileId: 'p' },
        { ...base, holder: '示例插件乙' },
      ),
    ).toBe(false);
    // 引擎会话的归属不转让：换主模型或换别的引擎都另开，同一引擎换模型留在原会话。
    const held = { ...base, binding, holder: '示例插件甲' };
    expect(selectionStartsNewSession({ ...engine, ref: 'model-2' }, held)).toBe(false);
    expect(selectionStartsNewSession({ ...engine, engineId: 'engine-b' }, held)).toBe(true);
    expect(selectionStartsNewSession({ ...engine, owner: '示例插件乙' }, held)).toBe(true);
    expect(selectionStartsNewSession({ kind: 'profile', profileId: 'p' }, held)).toBe(true);
    expect(selectionStartsNewSession({ kind: 'group', groupId: 'g' }, held)).toBe(true);
  });

  it('引擎选择不要求主模型已配置', () => {
    expect(composerModelReady([], null, engine)).toBe(true);
  });
});

describe('引擎模型列表的控制面解析', () => {
  const row = {
    owner: '示例插件甲',
    engineId: 'engine-a',
    ref: 'model-1',
    displayName: '示例模型一',
    engineTitle: '示例引擎甲',
    brandIcon: 'seed-a',
    sourceId: 'source-a',
    sourceTitle: '示例来源甲',
    ready: true,
    permissionLevels: ['read-only', 'ask-outside'],
  };

  it('收合法行，丢掉缺字段、错型与重复的行，多余字段不进界面状态', () => {
    const parsed = sessionEngineModelsOf({
      models: [
        { ...row, extra: 'x', capabilities: { thinking: true, inputModalities: ['image'] } },
        { ...row },
        { ...row, ref: '' },
        { ...row, ref: 'model-2', ready: 'yes' },
        { ...row, ref: 'model-3', permissionLevels: ['unknown-level'] },
        'not-an-object',
      ],
    });
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({ ...row, thinking: true, inputModalities: ['image'] });
    expect(parsed[0]).not.toHaveProperty('extra');
  });

  it('新任务默认档只在该行可用档之内才收，否则当没声明', () => {
    const parsed = sessionEngineModelsOf({
      models: [
        { ...row, defaultPermission: 'ask-outside' },
        { ...row, ref: 'model-2', defaultPermission: 'full' },
        { ...row, ref: 'model-3', defaultPermission: 'unknown-level' },
      ],
    });
    expect(parsed.map((one) => one.defaultPermission)).toEqual([
      'ask-outside',
      undefined,
      undefined,
    ]);
  });

  it('答复不是预期形状（旧宿主、出错）即没有引擎行', () => {
    expect(sessionEngineModelsOf(undefined)).toEqual([]);
    expect(sessionEngineModelsOf({ models: 'x' })).toEqual([]);
    expect(sessionEngineModelsOf([row])).toEqual([]);
  });
});
