/**
 * 实时卡的生产者：唯一且有序，开始与收尾各一张完整卡；吸收工具卡要的调用标识由执行前拦截点
 * 按入参对象记下。
 */
import { describe, expect, it } from 'vitest';

import type { AgentEvent } from '@core/protocol/events';

import { createSubagentPresenter } from '@/presenter';

import { cardsOf } from '../support/cards';

function presenterWith(seen: AgentEvent[]) {
  return createSubagentPresenter({
    emit: (event) => seen.push(event),
    childSessionIdOf: (id) => `parent--sub-${id}`,
  });
}

describe('子代理实时卡的生产者', () => {
  it('开始与收尾各一张，同键、收尾那张保留开始时的任务与派出调用', () => {
    const seen: AgentEvent[] = [];
    const presenter = presenterWith(seen);
    const input = { expert: 'scout', task: '查超时' };

    presenter.noteCall(input, 'c9');
    presenter.dispatched('s-1', presenter.callIdOf(input));
    presenter.started({ id: 's-1', expert: 'scout', task: '查超时' }, '侦察员');
    presenter.settled({ id: 's-1', expert: 'scout', status: 'completed', summary: '30 秒' });

    const cards = cardsOf(seen);
    expect(cards.map((card) => [card.key, card.activity?.status, card.absorbsToolCallId])).toEqual([
      ['s-1', 'running', 'c9'],
      ['s-1', 'done', 'c9'],
    ]);
    expect(cards[1]?.summary).toBe('30 秒');
    expect(presenter.titleOf('s-1')).toBe('侦察员');
  });

  it('入参不是同一个对象时取不到调用标识——卡照发，只是不吸收', () => {
    const seen: AgentEvent[] = [];
    const presenter = presenterWith(seen);

    presenter.noteCall({ expert: 'scout' }, 'c1');
    expect(presenter.callIdOf({ expert: 'scout' })).toBeUndefined();
    expect(presenter.callIdOf('scout')).toBeUndefined();
  });

  it('没起来就收尾：照发一张收尾卡，称呼退到专家标识、带原因与执行记录入口', () => {
    const seen: AgentEvent[] = [];
    const presenter = presenterWith(seen);

    presenter.settled({
      id: 's-2',
      expert: 'scout',
      status: 'failed',
      summary: '',
      reason: '没有这个专家',
    });

    const card = cardsOf(seen)[0];
    expect(card).toMatchObject({ title: 'scout', state: '失败', key: 's-2' });
    expect(card?.summary).toBeUndefined();
    expect(card?.blocks?.map((block) => block.kind)).toEqual(['text', 'derived-session']);
  });

  it('出口炸了不连坐：照样记下事实', () => {
    const presenter = createSubagentPresenter({
      emit: () => {
        throw new Error('出口坏了');
      },
      childSessionIdOf: (id) => `p--sub-${id}`,
    });

    expect(() => {
      presenter.started({ id: 's-3', expert: 'scout', task: '查' }, '侦察员');
    }).not.toThrow();
    expect(presenter.titleOf('s-3')).toBe('侦察员');
  });
});
