/**
 * P2-8：来源额度快照的界面（Q01 组头、Q02 底部摘要与锚定详情）与刷新时机。
 *
 * 中性夹具：示例插件甲、示例引擎甲 / 乙、示例来源甲 / 乙。只断言数据属性、状态判据与宿主调用，
 * 不断言文案与颜色。不变量：
 * - 同一时刻剩余百分比只出现一处（菜单开时在组头、关时在摘要、详情开时在详情）；
 * - 尚未更新时替代文字代替数字，任何地方都不出现百分比；暂不可用与不提供订阅额度时底部摘要
 *   与组头都不摆（2026-12-02 收尾修正）；
 * - 重置时刻已过即判尚未更新；读取失败时旧值转尚未更新、没有旧值即暂不可用；
 * - 没有快照的来源不摆任何额度元素；拉取只在摘要出现、菜单打开、回合结算后发生。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { BrandIconProvider } from '@topos/ui/shared/ui/BrandIcon.js';
import { ComposerModel } from '@/features/models/ui/ComposerModel.js';
import {
  ModelRuntimeProvider,
  TaskModelScope,
  rememberTaskModel,
  useTaskModelChoice,
} from '@/features/models/application/task-model-choice.js';
import { SourceQuotaScope } from '@/features/models/application/source-quota-scope.js';
import { ComposerSourceQuota } from '@/features/conversation/ui/composer/ComposerSourceQuota.js';
import { ComposerDock } from '@/features/conversation/ui/composer/ComposerDock.js';
import { initialState } from '@/app/composition/app-state.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { ListedModel } from '@/platform/host/contracts/model-listings.js';
import type { UiSession } from '@/features/conversation/model/session.js';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const OWNER = '示例插件甲';
const NOW = Date.UTC(2026, 0, 10, 3, 30);
const model: ListedModel = {
  id: 'p',
  channelId: 'c',
  channelDisplayName: '示例来源丙',
  displayName: '示例模型零',
  remoteModelId: 'remote',
  purpose: 'chat',
  inputModalities: ['text'],
  outputModalities: ['text'],
  defaults: { purpose: 'chat' },
  available: true,
  references: [],
};
const rowOf = (engineId: string, ref: string, sourceId: string) => ({
  owner: OWNER,
  engineId,
  ref,
  displayName: `示例模型 ${ref}`,
  engineTitle: `示例引擎 ${engineId}`,
  brandIcon: 'seed-a',
  sourceId,
  sourceTitle: `示例来源 ${sourceId}`,
  ready: true,
  permissionLevels: ['ask-outside'],
});
const ROWS = [rowOf('engine-a', 'model-1', 'source-a'), rowOf('engine-b', 'model-2', 'source-b')];
const SELECTED = { kind: 'engine', owner: OWNER, engineId: 'engine-a', ref: 'model-1' } as const;
const AVAILABLE = {
  owner: OWNER,
  engineId: 'engine-a',
  sourceId: 'source-a',
  state: 'available',
  window: 'week',
  remainingPercent: 64,
  resetsAt: NOW + 3 * 86_400_000,
  capturedAt: NOW - 60_000,
};
const icons = new Map([
  [
    'seed-a',
    { src: `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg"/>')}` },
  ],
]);

type QuotaAnswer = unknown | Error;

function bridgeWith(answers: QuotaAnswer[]) {
  let quotaCalls = 0;
  const call = vi.fn(async (method: string) => {
    if (method === 'session.engines.list') {
      return { models: ROWS, failures: [] };
    }
    if (method === 'session.engines.quota') {
      const answer = answers[Math.min(quotaCalls, answers.length - 1)];
      quotaCalls += 1;
      if (answer instanceof Error) {
        throw answer;
      }
      return answer;
    }
    return method === 'model.presentation.get'
      ? { revision: 1, grouping: 'provider', sourceOrder: [], hiddenProfileIds: [], groups: [] }
      : {};
  });
  const bridge: HostBridge = {
    call,
    attach: () => undefined,
    subscribe: () => () => undefined,
    close: () => undefined,
    closed: Promise.resolve(),
  };
  return {
    bridge,
    quotaCalls: () => call.mock.calls.filter(([m]) => m === 'session.engines.quota').length,
  };
}

function Harness(props: { readonly busy?: boolean }) {
  const scope = useTaskModelChoice('w', 's');
  return (
    <TaskModelScope value={scope}>
      <SourceQuotaScope busy={props.busy === true}>
        <ComposerModel
          models={[model]}
          currentModelId="p"
          onSelect={() => undefined}
          onConfigure={() => undefined}
        />
        <ComposerSourceQuota />
      </SourceQuotaScope>
    </TaskModelScope>
  );
}

function withRuntime(bridge: HostBridge, children: ReactNode) {
  return (
    <ModelRuntimeProvider bridge={bridge}>
      <BrandIconProvider icons={icons}>{children}</BrandIconProvider>
    </ModelRuntimeProvider>
  );
}

function mount(answers: QuotaAnswer[], selected = true) {
  const harness = bridgeWith(answers);
  if (selected) {
    rememberTaskModel(harness.bridge, 'w', 's', SELECTED);
  }
  const view = render(withRuntime(harness.bridge, <Harness />));
  const rerender = (busy: boolean) =>
    view.rerender(withRuntime(harness.bridge, <Harness busy={busy} />));
  return { ...harness, rerender };
}

const percents = () =>
  [...document.querySelectorAll<HTMLElement>('[data-quota-percent]')].filter(
    (node) => node.closest('[hidden]') === null,
  );
const trigger = () => document.querySelector<HTMLElement>('[data-quota-trigger]');
const stateOfTrigger = () => trigger()?.getAttribute('data-quota-state');

async function summaryState(expected: string) {
  await waitFor(() => expect(stateOfTrigger()).toBe(expected));
}

async function openModelMenu() {
  const user = userEvent.setup();
  await user.click(document.querySelector('[data-composer-model]')!);
  await waitFor(() =>
    expect(document.querySelector('[data-engine-source-group="source-a"]')).not.toBeNull(),
  );
  return user;
}

function fakeNow(now = NOW) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);
}

describe('来源额度：三处互斥', () => {
  it('菜单关闭：只有底部摘要给出百分比，组头不在场', async () => {
    fakeNow();
    mount([{ quotas: [AVAILABLE], failures: [] }]);
    await summaryState('available');
    expect(percents()).toHaveLength(1);
    expect(
      trigger()?.querySelector('[data-quota-percent]')?.getAttribute('data-quota-percent'),
    ).toBe('64');
  });

  it('菜单打开：百分比只在该来源组头；摘要让位；没有快照的来源不摆任何额度元素', async () => {
    fakeNow();
    mount([{ quotas: [AVAILABLE], failures: [] }]);
    await summaryState('available');
    await openModelMenu();
    await waitFor(() => expect(percents()).toHaveLength(1));
    const header = document.querySelector('[data-engine-source-group="source-a"] h3');
    expect(header?.querySelector('[data-source-quota]')?.getAttribute('data-quota-state')).toBe(
      'available',
    );
    expect(header?.querySelector('[data-quota-percent]')).toBe(percents()[0]);
    expect(
      document.querySelector('[data-engine-source-group="source-b"] [data-source-quota]'),
    ).toBeNull();
    expect(trigger()).toBeNull();
  });

  it('详情打开：触发器不再带百分比，详情给出剩余、重置与采集时点；Esc 关闭且焦点回到触发器', async () => {
    fakeNow();
    mount([{ quotas: [AVAILABLE], failures: [] }]);
    await summaryState('available');
    const user = userEvent.setup();
    trigger()!.focus();
    await user.keyboard('{Enter}');
    const detail = await waitFor(() => {
      const node = document.querySelector<HTMLElement>('[data-quota-detail]');
      expect(node).not.toBeNull();
      return node!;
    });
    expect(trigger()?.getAttribute('aria-expanded')).toBe('true');
    expect(trigger()?.querySelector('[data-quota-percent]')).toBeNull();
    expect(percents()).toHaveLength(1);
    expect(detail.querySelector('[data-quota-percent]')).toBe(percents()[0]);
    expect(detail.querySelector('[data-quota-reset]')).not.toBeNull();
    expect(detail.querySelector('[data-quota-captured]')).not.toBeNull();
    fireEvent.keyDown(trigger()!, { key: 'Escape' });
    await waitFor(() => expect(trigger()?.getAttribute('aria-expanded')).toBe('false'));
    expect(document.activeElement).toBe(trigger());
  });
});

/** 等额度读取落账并让界面画完，再断言「不摆」，免得断言跑在渲染之前而假绿。 */
async function quotaSettled(harness: { readonly quotaCalls: () => number }, calls = 1) {
  await waitFor(() => expect(harness.quotaCalls()).toBe(calls));
  await act(async () => {
    await new Promise<void>((resolve) => queueMicrotask(resolve));
  });
}

describe('来源额度：替代态', () => {
  it('尚未更新：摘要与详情给出该状态，任何地方都没有百分比，组头不摆额度', async () => {
    fakeNow();
    const state = 'stale';
    mount([{ quotas: [{ owner: OWNER, engineId: 'engine-a', sourceId: 'source-a', state }] }]);
    await summaryState(state);
    expect(percents()).toHaveLength(0);
    fireEvent.click(trigger()!);
    await waitFor(() =>
      expect(document.querySelector('[data-quota-detail]')?.getAttribute('data-quota-state')).toBe(
        state,
      ),
    );
    expect(percents()).toHaveLength(0);
    fireEvent.click(trigger()!);
    await openModelMenu();
    expect(document.querySelector('[data-source-quota]')).toBeNull();
  });

  it.each(['unavailable', 'not-subscription'])(
    '%s：底部摘要与组头都不摆任何额度元素',
    async (state) => {
      fakeNow();
      const harness = mount([
        { quotas: [{ owner: OWNER, engineId: 'engine-a', sourceId: 'source-a', state }] },
      ]);
      await quotaSettled(harness);
      expect(document.querySelector('[data-quota-summary]')).toBeNull();
      await openModelMenu();
      expect(document.querySelector('[data-source-quota]')).toBeNull();
      await userEvent.setup().keyboard('{Escape}');
      await quotaSettled(harness, 2);
      expect(document.querySelector('[data-quota-summary]')).toBeNull();
    },
  );

  it('重置时刻已过：有效快照判为尚未更新', async () => {
    fakeNow(AVAILABLE.resetsAt + 1);
    mount([{ quotas: [AVAILABLE], failures: [] }]);
    await summaryState('stale');
    expect(percents()).toHaveLength(0);
  });

  it('读取失败：有旧值转尚未更新；从未成功则暂不可用，底部不摆摘要', async () => {
    fakeNow();
    const failed = { quotas: [], failures: [{ owner: OWNER, engineId: 'engine-a', code: 'X' }] };
    const after = mount([{ quotas: [AVAILABLE], failures: [] }, failed]);
    await summaryState('available');
    await openModelMenu();
    await waitFor(() => expect(after.quotaCalls()).toBe(2));
    await userEvent.setup().keyboard('{Escape}');
    await summaryState('stale');
    cleanup();
    const never = mount([failed]);
    await quotaSettled(never);
    expect(document.querySelector('[data-quota-summary]')).toBeNull();
  });

  it('没有快照也没有失败（引擎未声明额度）或没选引擎：不摆摘要', async () => {
    fakeNow();
    const none = mount([{ quotas: [], failures: [] }]);
    await waitFor(() => expect(none.quotaCalls()).toBe(1));
    expect(document.querySelector('[data-quota-summary]')).toBeNull();
    cleanup();
    const unselected = mount([{ quotas: [AVAILABLE], failures: [] }], false);
    await act(async () => undefined);
    expect(unselected.quotaCalls()).toBe(0);
    expect(document.querySelector('[data-quota-summary]')).toBeNull();
  });
});

describe('来源额度：拉取时机', () => {
  it('摘要出现拉一次、菜单打开再拉一次、回合结算后再拉一次；运行中不拉', async () => {
    fakeNow();
    const harness = mount([{ quotas: [AVAILABLE], failures: [] }]);
    await summaryState('available');
    expect(harness.quotaCalls()).toBe(1);
    await openModelMenu();
    await waitFor(() => expect(harness.quotaCalls()).toBe(2));
    await userEvent.setup().keyboard('{Escape}');
    harness.rerender(true);
    await act(async () => undefined);
    expect(harness.quotaCalls()).toBe(2);
    harness.rerender(false);
    await waitFor(() => expect(harness.quotaCalls()).toBe(3));
  });
});

function session(presentation?: UiSession['presentation']): UiSession {
  return {
    sessionId: 's1',
    workspaceId: 'w',
    phase: 'idle',
    pendingRequests: [],
    ...(presentation === undefined ? {} : { presentation }),
  };
}

describe('输入坞接线', () => {
  it('引擎绑定的会话：真实输入坞底部出现当前来源的额度摘要', async () => {
    fakeNow();
    const { bridge } = bridgeWith([{ quotas: [AVAILABLE], failures: [] }]);
    const binding = { ...SELECTED, label: '示例引擎 engine-a', permission: 'ask-outside' } as const;
    render(
      withRuntime(
        bridge,
        <ComposerDock
          state={{ ...initialState(), workspaceId: 'w', currentSessionId: 's1' }}
          dispatch={vi.fn()}
          placement="transcript"
          workspaces={[{ id: 'w', name: '工作区' }]}
          files={[]}
          models={[model]}
          currentModelId="p"
          current={session({ engineBinding: binding })}
          lastError=""
          onSend={vi.fn()}
          onStop={vi.fn()}
          onAnswer={vi.fn()}
          onSelectWorkspace={vi.fn()}
          onCreateWorkspace={vi.fn()}
          onSelectModel={vi.fn()}
          holderId={OWNER}
          thinking={{ value: undefined, onChange: vi.fn() }}
        />,
      ),
    );
    await summaryState('available');
    expect(percents()).toHaveLength(1);
  });
});
