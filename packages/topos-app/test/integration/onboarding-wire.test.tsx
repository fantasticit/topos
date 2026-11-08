/**
 * **接线**：引导页要真的出现在缺数据的那台机器上，也要真的在数据齐了之后消失。
 *
 * `missingSteps` 全绿不代表任何人看得见它——那会是又一个"有实现、有用例、零调用者"。
 * 判据落在 `App` 渲染出来的东西上，以及"填完之后走的是哪条 RPC"。
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { createFakeHost } from '../fake-host.js';

afterEach(cleanup);

interface Calls {
  readonly method: string;
  readonly params: Record<string, unknown> | undefined;
}

/**
 * 假宿主 + 一张"这几个方法答什么"的表。走的仍是 `createFakeHost` 那一份订阅与
 * 附着逻辑——引导页要判的是 `workspace.list` / `model.list` / `desktop.settings`
 * 这三个答案，不是连接本身。
 */
function fakeBridge(answers: Record<string, unknown>, calls: Calls[]): HostBridge {
  const host = createFakeHost();
  const inner = host.call.bind(host);
  return {
    ...host,
    async call(method: string, params?: Record<string, unknown>) {
      calls.push({ method, params });
      return method in answers ? answers[method] : inner(method, params);
    },
  } as unknown as HostBridge;
}

/** 与 v2 sidecar 的形状一致：渠道与模型配置分层返回。 */
const FULL = {
  'workspace.list': [{ id: 'ws1', name: 'ws1' }],
  'model.list': {
    channels: [
      {
        id: 'c1',
        displayName: '本地渠道',
        baseUrl: 'http://127.0.0.1:11434/v1',
        protocol: 'openai-compatible',
        auth: 'none',
        apiKeySet: false,
      },
    ],
    profiles: [
      {
        id: 'm1',
        channelId: 'c1',
        channelDisplayName: '本地渠道',
        displayName: 'm1',
        remoteModelId: 'y',
        purpose: 'chat',
        inputModalities: ['text'],
        outputModalities: ['text'],
        defaults: { purpose: 'chat' },
        references: ['默认对话模型'],
      },
    ],
    currentId: 'm1',
  },
  'desktop.settings': { displayName: '老赵', workspaceId: 'ws1' },
};

function renderApp(answers: Record<string, unknown>, calls: Calls[] = []) {
  render(<App initial={initialState()} bridge={fakeBridge(answers, calls)} />);
}

describe('引导页的接线', () => {
  it('三样都知道时一个字都不出现', async () => {
    renderApp(FULL);

    await waitFor(() => {
      expect(document.querySelector('[data-view]')).not.toBeNull();
    });
    expect(document.querySelector('[data-onboarding]')).toBeNull();
  });

  it('没填过称呼时先问称呼，答完走 desktop.remember-name', async () => {
    const calls: Calls[] = [];
    renderApp({ ...FULL, 'desktop.settings': { workspaceId: 'ws1' } }, calls);

    /*
     * **按 `data-onboarding-name` 找，不按 placeholder 找。**
     *
     * 这一行原来写的是 `findByPlaceholderText('比如：老赵')`——那是在断言文案
     * （`topos/no-presentation-assertion` 与 `control/rules/user-facing-copy.md` 都禁它）。
     * 结果是一次正常的措辞改进（引导页统一用「您」）把这条接线用例打红，而接线
     * 本身一个字都没动。要守的是「那个输入框在，填进去的东西走 remember-name」，
     * 不是它此刻的提示语写着什么。
     */
    await waitFor(() => {
      expect(document.querySelector('[data-onboarding-name="true"]')).not.toBeNull();
    });
    const input = document.querySelector('[data-onboarding-name="true"]') as HTMLElement;
    await userEvent.type(input, '老赵');
    await userEvent.click(
      document.querySelector<HTMLButtonElement>('[data-onboarding-next=name]')!,
    );

    await waitFor(() => {
      const remembered = calls.find((one) => one.method === 'desktop.remember-name');
      expect(remembered?.params).toEqual({ displayName: '老赵' });
    });
  });

  it('跳过称呼之后不再问它——用户说了不要', async () => {
    renderApp({ ...FULL, 'desktop.settings': { workspaceId: 'ws1' } });

    await userEvent.click(await screen.findByText('先跳过'));

    await waitFor(() => {
      expect(document.querySelector('[data-onboarding]')).toBeNull();
    });
  });

  it('「先跳过」要**落盘**，不是只活在这一次启动里', async () => {
    /*
     * 它此前是个 `useState`。于是：跳过 → 配完工作区和模型 → 下次开机 `missingSteps`
     * 照样说缺称呼 → 又是一整屏引导，唯一出口还是「先跳过」——永远如此。
     * 判据落在**发出去的那条 RPC** 上：不发这一条，下次启动就没人记得他表过态。
     */
    const calls: Calls[] = [];
    renderApp({ ...FULL, 'desktop.settings': { workspaceId: 'ws1' } }, calls);

    await userEvent.click(await screen.findByText('先跳过'));

    await waitFor(() => {
      const remembered = calls.find((one) => one.method === 'desktop.remember-name');
      // 空串就是那句"不用称呼我"：宿主据此连 `nameSkipped` 一起记下。
      expect(remembered?.params).toEqual({ displayName: '' });
    });
  });

  it('上次跳过了的机器**重开也不再问**——这才是"落盘"要兑现的东西', async () => {
    renderApp({ ...FULL, 'desktop.settings': { workspaceId: 'ws1', nameSkipped: true } });

    await waitFor(() => {
      expect(document.querySelector('[data-view]')).not.toBeNull();
    });
    // 没有 displayName，但用户早就说过不用称呼——一个字都不该再问。
    expect(document.querySelector('[data-onboarding]')).toBeNull();
  });

  it('标记坏掉时方向是"再问一遍"，不是"永远不问"', async () => {
    renderApp({ ...FULL, 'desktop.settings': { workspaceId: 'ws1', nameSkipped: 'yes' } });

    await waitFor(() => {
      expect(document.querySelector('[data-onboarding="name"]')).not.toBeNull();
    });
  });

  it('没有工作区时问工作区，而且这一步没有跳过的出口', async () => {
    renderApp({ ...FULL, 'workspace.list': [] });

    await waitFor(() => {
      expect(document.querySelector('[data-onboarding="workspace"]')).not.toBeNull();
    });
    expect(screen.queryByText('先跳过')).toBeNull();
  });

  it('没有模型时问模型，摆的是产品里那套模型中心', async () => {
    renderApp({ ...FULL, 'model.list': { profiles: [], currentId: null } });

    await waitFor(() => {
      expect(document.querySelector('[data-onboarding="model"]')).not.toBeNull();
    });
    expect(document.querySelector('[data-model-center]')).not.toBeNull();
  });

  it('填过称呼之后，起始页用它打招呼——引导问的那一句要有回报', async () => {
    renderApp(FULL);

    await waitFor(() => {
      expect(
        document
          .querySelector('[data-launchpad-greeting]')
          ?.getAttribute('data-launchpad-greeting'),
      ).toBe('老赵');
    });
  });

  it('没填过（或跳过了）就退回产品名，不编一个称呼出来', async () => {
    renderApp({ ...FULL, 'desktop.settings': { workspaceId: 'ws1' } });

    await userEvent.click(await screen.findByText('先跳过'));

    await waitFor(() => {
      expect(
        document
          .querySelector('[data-launchpad-greeting]')
          ?.getAttribute('data-launchpad-greeting'),
      ).toBe('none');
    });
  });

  it('没连上宿主时不引导——那是掉线，不是"你还没配过东西"', async () => {
    render(<App initial={initialState()} />);

    expect(document.querySelector('[data-onboarding]')).toBeNull();
  });
});
