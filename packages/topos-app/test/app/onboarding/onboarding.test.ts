/**
 * **只在不知道的时候才引导。**
 *
 * 引导页的全部风险都在这个判定上：判宽了，老用户每次启动都被问一遍怎么称呼；
 * 判窄了，一台新机器直接掉进一个发消息就报错、而错误与"你还没配模型"之间毫无
 * 联系的界面。
 *
 * 因此三项**各判各的**，只补缺的那几步：有工作区没有模型的人，不该被问名字。
 */
import { describe, expect, it } from 'vitest';

import { missingSteps, stepTitleOf } from '@/app/onboarding/onboarding-steps.js';

const READY = {
  displayName: '老赵',
  workspaces: [{ id: 'ws1', name: 'ws1' }],
  models: [{ id: 'm1' }],
  currentModelId: 'm1',
} as never;

function state(patch: Record<string, unknown>): never {
  return { ...(READY as object), ...patch } as never;
}

describe('引导的触发判定', () => {
  it('三样都知道时一步都不引导', () => {
    expect(missingSteps(READY)).toEqual([]);
  });

  it('只缺称呼就只问称呼', () => {
    expect(missingSteps(state({ displayName: undefined }))).toEqual(['name']);
    expect(missingSteps(state({ displayName: '   ' }))).toEqual(['name']);
  });

  it('只缺工作区就只做工作区', () => {
    expect(missingSteps(state({ workspaces: [] }))).toEqual(['workspace']);
  });

  it('只缺模型就只配模型', () => {
    expect(missingSteps(state({ models: [], currentModelId: null }))).toEqual(['model']);
  });

  it('模型档案仍在但没有可用默认模型时继续引导配置', () => {
    expect(
      missingSteps(
        state({
          currentModelId: null,
          models: [{ id: 'm1', available: false }],
        }),
      ),
    ).toEqual(['model']);
  });

  it('全新的机器按称呼 → 工作区 → 模型的顺序走', () => {
    expect(
      missingSteps(
        state({ displayName: undefined, workspaces: [], models: [], currentModelId: null }),
      ),
    ).toEqual(['name', 'workspace', 'model']);
  });

  it('每一步都有自己的标题——用户要知道自己在第几步、这一步是什么', () => {
    const titles = (['name', 'workspace', 'model'] as const).map((step) => stepTitleOf(step));
    expect(new Set(titles).size).toBe(3);
    expect(titles.every((title) => title.trim() !== '')).toBe(true);
  });
});
