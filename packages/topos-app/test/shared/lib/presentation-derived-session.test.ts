/**
 * 描述符块 `derived-session`（U11）的解码契约：**读不出一个可读入口就整块丢掉**，不摆一个点了
 * 读不到的按钮。会话标识用核心的唯一生成点造；夹具是中性合成描述。
 */
import { describe, expect, it } from 'vitest';

import { derivedSessionIdOf } from '@topos/core/protocol';

import { presentationOf, type PresentationBlock } from '@/shared/lib/presentation.js';

const PARENT = '7f1c0b52-2f2e-4a5b-9d3c-6a0e1b2c3d4e';
const DERIVED = derivedSessionIdOf(PARENT, 'fixture', 'a1');

const GOOD = {
  kind: 'derived-session',
  sessionId: DERIVED,
  label: '查看执行记录',
  title: '执行记录',
  subject: '合成条目',
};

function blocksOf(block: Record<string, unknown>): readonly PresentationBlock[] {
  return presentationOf({ title: '合成卡片', blocks: [block] })?.blocks ?? [];
}

describe('执行记录入口块的解码', () => {
  it('合法的块原样读出，settled 缺席即未收尾', () => {
    expect(blocksOf(GOOD)).toEqual([{ ...GOOD, settled: false }]);
    expect(blocksOf({ ...GOOD, settled: true })).toEqual([{ ...GOOD, settled: true }]);
  });

  it('settled 只认布尔真值，别的一律当未收尾', () => {
    expect(blocksOf({ ...GOOD, settled: 'true' })).toEqual([{ ...GOOD, settled: false }]);
  });

  it('会话标识不是派生会话格式时整块丢掉', () => {
    expect([
      blocksOf({ ...GOOD, sessionId: PARENT }),
      blocksOf({ ...GOOD, sessionId: `${PARENT}--X-a1` }),
      blocksOf({ ...GOOD, sessionId: `${PARENT}--ab-a1` }),
      blocksOf({ ...GOOD, sessionId: 42 }),
      blocksOf({ ...GOOD, sessionId: undefined }),
    ]).toEqual([[], [], [], [], []]);
  });

  it('三段称呼缺一或为空即整块丢掉', () => {
    expect(
      (['label', 'title', 'subject'] as const).flatMap((field) => [
        blocksOf({ ...GOOD, [field]: undefined }),
        blocksOf({ ...GOOD, [field]: '' }),
      ]),
    ).toEqual([[], [], [], [], [], []]);
  });

  it('丢掉一块不连累同卡其它块', () => {
    const view = presentationOf({
      title: '合成卡片',
      blocks: [
        { kind: 'text', text: '结论' },
        { ...GOOD, sessionId: PARENT },
      ],
    });

    expect(view?.blocks.map((block) => block.kind)).toEqual(['text']);
  });
});

describe('身份章种子的解码', () => {
  it('avatar.seed 读成不透明种子；缺席时没有这一项', () => {
    expect(
      presentationOf({ title: '合成卡片', avatar: { seed: 'fixture-agent' } })?.avatarSeed,
    ).toBe('fixture-agent');
    expect(presentationOf({ title: '合成卡片' })?.avatarSeed).toBeUndefined();
  });
});
