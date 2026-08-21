/**
 * **RPM 额度得填得进去。**
 *
 * 与上下文窗口逐条同构（见 `model-context-window.test.tsx`），起因也一样：运行时
 * 那一整块以这个数为开关，没有它，限流闸压根不装——并发派出去的子代理照旧一起冲，
 * 端点回一句 `{"type":"RPM","quota":15,"used":31}`，而界面上什么都看不出来。
 *
 * 判据落在**交出去的那份草稿**上，那是真正会写进档案的东西。输入框里显示什么不作数：
 * 带着值显示、保存时丢掉，正是 `carriedOver` 当初要防的那类缺陷。
 */
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { ModelCenter } from '@/ModelCenter.js';

afterEach(cleanup);

const SAVED = {
  id: 'p1',
  displayName: 'qwen3',
  baseUrl: 'http://127.0.0.1:11434/v1',
  model: 'qwen3',
  apiKeySet: true,
  rpmLimit: 15,
};

const BARE = {
  id: 'p2',
  displayName: '没配过额度的',
  baseUrl: 'http://127.0.0.1:11434/v1',
  model: 'llama4',
  apiKeySet: true,
};

function rpmInput(): HTMLInputElement {
  return document.querySelector('[data-model-rpm-limit]') as HTMLInputElement;
}

function saveButton(): HTMLButtonElement {
  return document.querySelector('[data-model-save]') as HTMLButtonElement;
}

async function openEditor(
  models: readonly Record<string, unknown>[],
  profileId: string | null,
): Promise<{ saved: Record<string, unknown>[]; user: ReturnType<typeof userEvent.setup> }> {
  const user = userEvent.setup();
  const saved: Record<string, unknown>[] = [];
  render(
    <ModelCenter
      models={models as never}
      onSaveModel={(draft) => {
        saved.push(draft);
      }}
    />,
  );
  const selector = profileId === null ? '[data-model-add]' : `[data-model-edit="${profileId}"]`;
  await user.click(document.querySelector(selector) as HTMLElement);
  return { saved, user };
}

describe('模型编辑器里的每分钟请求数', () => {
  it('编辑时带着已配的那个数，不是一格空白', async () => {
    await openEditor([SAVED], 'p1');

    expect(rpmInput().value).toBe('15');
  });

  it('改得动：交出去的草稿是改过的那个数', async () => {
    const { saved, user } = await openEditor([SAVED], 'p1');

    await user.clear(rpmInput());
    await user.keyboard('30');
    await user.click(saveButton());

    expect(saved[0]?.rpmLimit).toBe(30);
  });

  /** **不填就是不填**：盘上既有档案都没有这个字段，编辑一次不能凭空长出一个 `0`。 */
  it('不填时草稿里压根没有这个字段，而不是带一个 0', async () => {
    const { saved, user } = await openEditor([BARE], 'p2');

    await user.click(saveButton());

    expect('rpmLimit' in (saved[0] ?? {})).toBe(false);
  });

  it('清空即取消限流：字段整个消失，不是留一个空值', async () => {
    const { saved, user } = await openEditor([SAVED], 'p1');

    await user.clear(rpmInput());
    await user.click(saveButton());

    expect('rpmLimit' in (saved[0] ?? {})).toBe(false);
  });

  /**
   * **不合法就别让他存。** `0` 尤其致命：core 那侧对 `< 1` 是装配期抛，而真放进去的话
   * 每个模型请求都会在闸前永远等下去——现象是整个运行毫无理由地卡死。
   */
  it('非正整数存不下去：保存按钮点不动', async () => {
    const { saved, user } = await openEditor([SAVED], 'p1');

    for (const bad of ['0', '-1', '1.5', 'abc']) {
      await user.clear(rpmInput());
      await user.keyboard(bad);
      await user.click(saveButton());
    }

    expect(saved).toHaveLength(0);
  });

  /**
   * **两格互不干扰。** 它们共用同一个「正整数或留空」的判定，合成一个状态或写串一个
   * setter 的话，改额度会顺手把窗口清掉——而那种覆盖在屏幕上看不出任何区别。
   */
  it('填额度不动上下文窗口，反之亦然', async () => {
    const { saved, user } = await openEditor([{ ...SAVED, contextWindow: 128_000 }], 'p1');

    await user.clear(rpmInput());
    await user.keyboard('20');
    await user.click(saveButton());

    expect(saved[0]).toMatchObject({ rpmLimit: 20, contextWindow: 128_000 });
  });
});
