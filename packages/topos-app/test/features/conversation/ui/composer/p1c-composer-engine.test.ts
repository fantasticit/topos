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

  it('打开绑定会话时选择恢复为绑定，不回落主模型；同引擎换行以内存选择为准', () => {
    expect(effectiveModelSelection(undefined, binding)).toEqual(engine);
    expect(effectiveModelSelection({ kind: 'profile', profileId: 'p' }, binding)).toEqual(engine);
    const other = { ...engine, ref: 'model-2' };
    expect(effectiveModelSelection(other, binding)).toEqual(other);
    expect(effectiveModelSelection({ ...engine, engineId: 'engine-b' }, binding)).toEqual(engine);
    expect(effectiveModelSelection({ kind: 'profile', profileId: 'p' }, undefined)).toEqual({
      kind: 'profile',
      profileId: 'p',
    });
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

  it('模型与权限控件：模型优先绑定的会话不收起；只有归属没有绑定、或有收件人时照旧收起', () => {
    expect(nativeControlsCollapsed({ holder: '示例插件甲', engineHeld: true })).toBe(false);
    expect(nativeControlsCollapsed({ holder: '示例插件甲', engineHeld: false })).toBe(true);
    expect(nativeControlsCollapsed({ holder: '示例插件甲' })).toBe(true);
    expect(nativeControlsCollapsed({ recipient: { id: 'r' }, engineHeld: true })).toBe(true);
    expect(nativeControlsCollapsed({})).toBe(false);
  });

  it('已有对话的会话里选引擎行要另开会话；空会话、同一引擎换行不另开', () => {
    const base = { sessionId: 's1', hasConversation: true } as const;
    expect(selectionStartsNewSession(engine, base)).toBe(true);
    expect(selectionStartsNewSession({ kind: 'profile', profileId: 'p' }, base)).toBe(false);
    expect(selectionStartsNewSession(engine, { ...base, hasConversation: false })).toBe(false);
    expect(selectionStartsNewSession(engine, { sessionId: null, hasConversation: false })).toBe(
      false,
    );
    // 空会话但已归别的插件：同样另开；归同一插件则留在原会话。
    const empty = { sessionId: 's1', hasConversation: false } as const;
    expect(selectionStartsNewSession(engine, { ...empty, holder: '示例插件乙' })).toBe(true);
    expect(selectionStartsNewSession(engine, { ...empty, holder: '示例插件甲' })).toBe(false);
    // 引擎会话的归属不转让：换主模型或换别的引擎都另开，同一引擎换模型留在原会话。
    const held = { ...base, binding };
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

  it('答复不是预期形状（旧宿主、出错）即没有引擎行', () => {
    expect(sessionEngineModelsOf(undefined)).toEqual([]);
    expect(sessionEngineModelsOf({ models: 'x' })).toEqual([]);
    expect(sessionEngineModelsOf([row])).toEqual([]);
  });
});
