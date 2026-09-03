/**
 * **保存失败要在弹窗里看得见。**
 *
 * 用户实测报的形态：在「设置 → 模型」里改完配置，点「保存」——**能点，但点了没反应**。
 * 三处叠在一起造出这个现象：
 *
 *  1. 组合根那条 `onSaveModel` 在后台服务没连上时**直接 `return`**，一个字都不说；
 *  2. 连上了但 RPC 失败时，错误只写进全局 `lastError`，而它唯一的呈现位置是输入框
 *     上方那条 `SubmitError`——设置弹窗的遮罩正好盖住它；
 *  3. `AppSettings` 收着 `lastError` 这个 prop，却从头到尾没渲染过它。
 *
 * 于是失败与成功在屏幕上长得一模一样：编辑器关掉，列表不变。判据因此落在两件事上
 * ——**失败时编辑器不许关**，以及**弹窗里得有一条说得出下一步的错误**。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { ModelCenter } from '@/ModelCenter.js';
import { modelSaverOf } from '@/app-flows.js';
import type { HostBridge } from '@/host-bridge.js';
import type { LiveAction } from '@/live-state.js';

afterEach(cleanup);

const SAVED = {
  id: 'p1',
  displayName: '本地模型',
  baseUrl: 'http://127.0.0.1:11434/v1',
  model: 'qwen3',
  apiKeySet: false,
};

async function editAndSave(onSaveModel: (draft: Record<string, unknown>) => void | Promise<void>) {
  const user = userEvent.setup();
  render(<ModelCenter models={[SAVED]} onSaveModel={onSaveModel} />);
  await user.click(document.querySelector('[data-model-edit="p1"]') as HTMLElement);
  const name = document.querySelector('[data-model-name]') as HTMLInputElement;
  await user.clear(name);
  await user.keyboard('qwen3-coder');
  await user.click(document.querySelector('[data-model-save]') as HTMLElement);
}

describe('保存模型档案的成败反馈', () => {
  it('保存失败时编辑器留在原地，并摆出那条失败', async () => {
    await editAndSave(() => Promise.reject(new Error('尚未连接到后台服务，无法保存模型配置。')));

    await waitFor(() => {
      expect(document.querySelector('[data-model-save-error]')).not.toBeNull();
    });
    // 关掉编辑器等于把用户刚填的东西一起丢掉，而他并不知道自己白填了。
    expect(document.querySelector('[data-model-editor]')).not.toBeNull();
  });

  it('保存成功时编辑器关掉——上一条不是"编辑器再也关不上了"', async () => {
    await editAndSave(() => Promise.resolve());

    await waitFor(() => {
      expect(document.querySelector('[data-model-editor]')).toBeNull();
    });
    expect(document.querySelector('[data-model-save-error]')).toBeNull();
  });

  /**
   * **保存在飞行中时不许再点一次。**
   *
   * 这条路以前是同步的（点了就 fire-and-forget），改成 await 之后多出了一段飞行窗口：
   * 用户连点两下就是两次 `model.upsert`，而第二次带的还是同一份草稿。
   */
  it('保存还在路上时，按钮点不动', async () => {
    const user = userEvent.setup();
    let resolveSave: (() => void) | undefined;
    const calls: number[] = [];
    render(
      <ModelCenter
        models={[SAVED]}
        onSaveModel={() => {
          calls.push(1);
          return new Promise<void>((resolve) => {
            resolveSave = resolve;
          });
        }}
      />,
    );
    await user.click(document.querySelector('[data-model-edit="p1"]') as HTMLElement);
    const save = document.querySelector('[data-model-save]') as HTMLButtonElement;

    await user.click(save);
    await user.click(save);

    expect(calls).toHaveLength(1);
    expect(save.disabled).toBe(true);
    resolveSave?.();
  });

  /** 同步回调照旧走成功那条路。 */
  it('回调不返回 Promise 时按成功处理', async () => {
    await editAndSave(() => undefined);

    await waitFor(() => {
      expect(document.querySelector('[data-model-editor]')).toBeNull();
    });
  });
});

/**
 * **组合根那一侧：没连上后台服务时也得说话。**
 *
 * 此前它在 `bridge === undefined` 时直接 `return`——按钮点得动、弹窗关掉、配置一个
 * 字节都没写下去，而屏幕上没有任何区别。工作区那条路早就给的是一句明确的离线提示。
 */
describe('modelSaverOf', () => {
  it('后台服务没连上时报出来，而不是静默地什么都不做', async () => {
    const said: LiveAction[] = [];

    const save = modelSaverOf(undefined, (action) => said.push(action));

    await expect(save({ id: 'p1' })).rejects.toThrow();
    /*
     * **断的是"说了话"，不是"说了哪句话"**（CLAUDE.md：测行为不测表现层）。
     * 那句话本身归 `offlineMessageOf` 自己的用例守——措辞按 `rules/user-facing-copy.md`
     * 改一次，断在这里的文案就会红，而那时行为一个字都没变。
     */
    expect(said.map((one) => one.type)).toEqual(['error']);
    expect(said.every((one) => 'message' in one && one.message.trim() !== '')).toBe(true);
  });

  it('连上了就照常走保存那条路', async () => {
    const calls: string[] = [];
    const bridge = {
      call: async (method: string) => {
        calls.push(method);
        return method === 'model.list' ? { currentId: 'p1', profiles: [] } : {};
      },
      attach: () => undefined,
      detach: () => undefined,
    } as unknown as HostBridge;

    await modelSaverOf(bridge, () => undefined)({ id: 'p1' });

    expect(calls).toContain('model.upsert');
  });

  it('宿主拒了这次保存时把失败交出去，不吞掉', async () => {
    const bridge = {
      call: async () => {
        throw new Error('「上下文窗口」需填写正整数 token 数；留空表示不限制。');
      },
      attach: () => undefined,
      detach: () => undefined,
    } as unknown as HostBridge;

    await expect(modelSaverOf(bridge, () => undefined)({ id: 'p1' })).rejects.toThrow();
  });
});
