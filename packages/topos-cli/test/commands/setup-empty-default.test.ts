/**
 * **一路回车不该写出半份配置。**
 *
 * `advance` 把空提交当"接受默认值"并跳过校验，理由写的是「默认值已在
 * `defaultSetupValues` 里过过一遍校验」。那句话对 `baseUrl` / `model` 不成立——
 * 全新机器上它们是空串。于是六格全回车会写进 `{baseUrl:'', model:''}`，
 * `init` 打印「配置已写入」返回 0，而下一条命令立刻报「缺少模型端点配置」。
 *
 * `setup.ts` 第 2 条纪律的原话：「放弃就什么都不写。半份配置比没有配置更难查」。
 */
import { describe, expect, it } from 'vitest';

import { advance, defaultSetupValues, initialSetupState, isComplete } from '@/commands/setup.js';

describe('全新机器上一路回车', () => {
  it('停在第一个默认值为空的格子上，不往下走', async () => {
    // 前三格（用户名、数据根、工作空间）在全新机器上都有合法默认值，回车放行是对的；
    // 第四格 `baseUrl` 的默认值是空串——那一格才是这条要守的地方。
    let state = initialSetupState(
      defaultSetupValues({ username: '本地用户', homedir: '/tmp/home' }, {}),
    );
    state = advance(state, '');
    state = advance(state, '');
    state = advance(state, '');

    const after = advance(state, '');

    expect(after.index).toBe(state.index);
    expect(after.error ?? '').not.toBe('');
  });

  it('一直回车也走不到"填完了"', async () => {
    let state = initialSetupState(
      defaultSetupValues({ username: '本地用户', homedir: '/tmp/home' }, {}),
    );

    for (let i = 0; i < 12; i += 1) {
      state = advance(state, '');
    }

    expect(isComplete(state)).toBe(false);
  });

  it('真填了值就照常往下走——上一条不是因为它卡死了', async () => {
    const state = initialSetupState(
      defaultSetupValues({ username: '本地用户', homedir: '/tmp/home' }, {}),
    );

    const after = advance(state, '自定义用户');

    expect(after.index).toBe(state.index + 1);
    expect(after.error).toBeUndefined();
  });
});
