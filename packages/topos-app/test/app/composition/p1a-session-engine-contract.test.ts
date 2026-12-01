/**
 * P1-a 在界面一侧的契约：控制面闭合解析会话的引擎绑定；`composer.draft` 只把引擎选择答给它的
 * 拥有者插件。没有任何插件声明引擎时，答复里这一格恒为空，其余各格与今天一致。
 */
import { describe, expect, it } from 'vitest';

import { draftAnswerOf, type ComposerAddress } from '@/features/conversation/index.js';
import { sessionPresentationOf } from '@/platform/host/contracts/session-presentation.js';

const BINDING = {
  owner: '@fixture/plugin-a',
  engineId: 'engine-a',
  ref: 'opaque-ref-1',
  label: '示例引擎甲',
  permission: 'full',
} as const;

describe('控制面解析会话引擎绑定', () => {
  it('合法绑定原样进入界面状态', () => {
    expect(sessionPresentationOf({ engineBinding: BINDING })?.engineBinding).toEqual(BINDING);
  });

  it('无效绑定不进入界面状态', () => {
    expect(sessionPresentationOf({ engineBinding: { ...BINDING, owner: '' } })).toBeUndefined();
    expect(
      sessionPresentationOf({ title: '示例会话', engineBinding: { ...BINDING, ref: 7 } }),
    ).toEqual({ title: '示例会话' });
  });
});

describe('composer.draft 的引擎选择', () => {
  const base: ComposerAddress = { annotate: () => undefined };
  const engine = { owner: '@fixture/plugin-a', engineId: 'engine-a', ref: 'opaque-ref-1' };

  it('只答给拥有者，别家读不到', () => {
    const address: ComposerAddress = { ...base, engine };
    expect(draftAnswerOf(address, '@fixture/plugin-a').engine).toEqual({
      engineId: 'engine-a',
      ref: 'opaque-ref-1',
    });
    expect(draftAnswerOf(address, '@fixture/plugin-b').engine).toBeNull();
  });

  it('没有引擎选择时恒为空，其余格与今天一致', () => {
    const address: ComposerAddress = { ...base, holder: '@fixture/plugin-a' };
    expect(draftAnswerOf(address, '@fixture/plugin-a')).toEqual({
      addressed: true,
      recipient: null,
      modelMenu: false,
      engine: null,
    });
  });
});
