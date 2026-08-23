/**
 * **上下文窗口得填得进去。**
 *
 * `ModelProfile` 上早就有 `contextWindow`，控制面也一直收，但表单从来不摆这一格——
 * 它只被 `carriedOver` 原样带回去，也就是说**只有手改 `config.json` 的人配得上**。
 * 而运行时的上下文管理（临近上限提醒、自动压缩）整块以它为开关：没有这个数，
 * core 那一整块策略一句话都不会说，长会话照旧一路撞到端点拒收。
 *
 * 判据落在**交出去的那份草稿**上：那是真正会写进档案的东西。输入框里显示什么
 * 不作数——带着值显示、保存时丢掉，正是 `carriedOver` 当初要防的那类缺陷。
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
  contextWindow: 128_000,
};

const BARE = {
  id: 'p2',
  displayName: '没配过窗口的',
  baseUrl: 'http://127.0.0.1:11434/v1',
  model: 'llama4',
  apiKeySet: true,
};

function windowInput(): HTMLInputElement {
  return document.querySelector('[data-model-context-window]') as HTMLInputElement;
}

function saveButton(): HTMLButtonElement {
  return document.querySelector('[data-model-save]') as HTMLButtonElement;
}

/** 打开某条档案的编辑器（`profileId` 给 `null` 即新增），返回交出去的草稿收集器。 */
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

describe('模型编辑器里的上下文窗口', () => {
  it('编辑时带着已配的那个数，不是一格空白', async () => {
    await openEditor([SAVED], 'p1');

    expect(windowInput().value).toBe('128000');
  });

  it('改得动：交出去的草稿是改过的那个数', async () => {
    const { saved, user } = await openEditor([SAVED], 'p1');

    await user.clear(windowInput());
    await user.keyboard('200000');
    await user.click(saveButton());

    expect(saved[0]?.contextWindow).toBe(200_000);
  });

  it('新增时填得上——不是只有既有档案才改得了', async () => {
    const { saved, user } = await openEditor([SAVED], null);

    await user.clear(document.querySelector('[data-model-name]') as HTMLElement);
    await user.keyboard('新模型');
    await user.click(windowInput());
    await user.keyboard('65536');
    await user.click(saveButton());

    expect(saved[0]?.contextWindow).toBe(65_536);
  });

  /**
   * **不填就是不填。** 这一条钉的是「升级之后行为不变」：盘上既有档案都没有这个
   * 字段，编辑一次不能凭空长出一个 `0` 或 `NaN`——那两个值到了运行时要么让
   * 上下文管理装不上（`0`），要么在装配期抛（core 对非正整数是 `RangeError`）。
   */
  it('不填时草稿里压根没有这个字段，而不是带一个 0', async () => {
    const { saved, user } = await openEditor([BARE], 'p2');

    await user.click(saveButton());

    expect('contextWindow' in (saved[0] ?? {})).toBe(false);
  });

  it('清空即取消配置：字段整个消失，不是留一个空值', async () => {
    const { saved, user } = await openEditor([SAVED], 'p1');

    await user.clear(windowInput());
    await user.click(saveButton());

    expect('contextWindow' in (saved[0] ?? {})).toBe(false);
  });

  /**
   * **不合法就别让他存。** 控制面那一侧会拒（`INVALID_PARAMS`），但那时用户拿到的
   * 是一条与他刚做的事毫无联系的报错。这一格自己判得出来，就该当场判。
   */
  it('非正整数存不下去：保存按钮点不动', async () => {
    const { saved, user } = await openEditor([SAVED], 'p1');

    for (const bad of ['0', '-1', '1.5', 'abc']) {
      await user.clear(windowInput());
      await user.keyboard(bad);
      await user.click(saveButton());
    }

    expect(saved).toHaveLength(0);
  });

  it('合法值救得回来——上一条不是把这一格整个焊死了', async () => {
    const { saved, user } = await openEditor([SAVED], 'p1');

    await user.clear(windowInput());
    await user.keyboard('0');
    await user.clear(windowInput());
    await user.keyboard('32000');
    await user.click(saveButton());

    expect(saved[0]?.contextWindow).toBe(32_000);
  });
});
