/**
 * P2-8：来源额度快照只在模型菜单的引擎来源组头（Q01）出现；输入区底部的额度摘要（Q02）已移除
 * （2026-12-02 用户）。
 *
 * 中性夹具：示例插件甲、示例引擎甲 / 乙、示例来源甲 / 乙。只断言数据属性、状态判据与宿主调用，
 * 不断言文案与颜色。不变量：
 * - 菜单关着时不问宿主、页面上没有任何额度元素；
 * - 菜单打开即问一次，百分比只在有有效快照的那个来源组头；没有快照的来源不摆；
 * - 尚未更新、暂不可用、不提供订阅额度与重置时刻已过时组头不摆；读取失败时旧值转尚未更新、不摆；
 * - 真实输入坞（含引擎绑定的会话）底部不出现任何额度元素，也不为它问宿主。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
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
    engineListCalls: () => call.mock.calls.filter(([m]) => m === 'session.engines.list').length,
    quotaCalls: () => call.mock.calls.filter(([m]) => m === 'session.engines.quota').length,
  };
}

function Harness() {
  const scope = useTaskModelChoice('w', 's');
  return (
    <TaskModelScope value={scope}>
      <SourceQuotaScope>
        <ComposerModel
          models={[model]}
          currentModelId="p"
          onSelect={() => undefined}
          onConfigure={() => undefined}
        />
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

function mount(answers: QuotaAnswer[]) {
  const harness = bridgeWith(answers);
  rememberTaskModel(harness.bridge, 'w', 's', SELECTED);
  render(withRuntime(harness.bridge, <Harness />));
  return harness;
}

const QUOTA_ELEMENTS =
  '[data-source-quota], [data-quota-percent], [data-quota-bar], [data-quota-state]';
const quotaElements = () => document.querySelectorAll(QUOTA_ELEMENTS);
const headerQuota = (sourceId: string) =>
  document.querySelector(`[data-engine-source-group="${sourceId}"] h3 [data-source-quota]`);

async function openModelMenu() {
  const user = userEvent.setup();
  await user.click(document.querySelector('[data-composer-model]')!);
  await waitFor(() =>
    expect(document.querySelector('[data-engine-source-group="source-a"]')).not.toBeNull(),
  );
  return user;
}

/** 等额度读取落账并让界面画完，再断言「不摆」，免得断言跑在渲染之前而假绿。 */
async function quotaSettled(harness: { readonly quotaCalls: () => number }, calls = 1) {
  await waitFor(() => expect(harness.quotaCalls()).toBe(calls));
  await act(async () => {
    await new Promise<void>((resolve) => queueMicrotask(resolve));
  });
}

function fakeNow(now = NOW) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);
}

describe('来源额度：只在模型菜单组头', () => {
  it('菜单关着：不问宿主，页面上没有任何额度元素', async () => {
    fakeNow();
    const harness = mount([{ quotas: [AVAILABLE], failures: [] }]);
    await waitFor(() => expect(harness.engineListCalls()).toBeGreaterThan(0));
    await act(async () => undefined);
    expect(harness.quotaCalls()).toBe(0);
    expect(quotaElements()).toHaveLength(0);
  });

  it('菜单打开：问一次，百分比只在有快照的来源组头，额度条随数字出现；别的来源不摆', async () => {
    fakeNow();
    const harness = mount([{ quotas: [AVAILABLE], failures: [] }]);
    await openModelMenu();
    await waitFor(() => expect(headerQuota('source-a')).not.toBeNull());
    expect(harness.quotaCalls()).toBe(1);
    const percents = document.querySelectorAll('[data-quota-percent]');
    expect(percents).toHaveLength(1);
    expect(headerQuota('source-a')?.contains(percents[0]!)).toBe(true);
    expect(percents[0]?.getAttribute('data-quota-percent')).toBe('64');
    expect(headerQuota('source-a')?.querySelector('[data-quota-bar]')).not.toBeNull();
    expect(headerQuota('source-b')).toBeNull();
  });

  it('每打开一次菜单问一次宿主，关着不问', async () => {
    fakeNow();
    const harness = mount([{ quotas: [AVAILABLE], failures: [] }]);
    const user = await openModelMenu();
    await quotaSettled(harness, 1);
    await user.keyboard('{Escape}');
    await act(async () => undefined);
    expect(harness.quotaCalls()).toBe(1);
    await openModelMenu();
    await quotaSettled(harness, 2);
  });
});

/** 替代态只摆一句状态（N11–N13），不画条、不带百分比与重置时长。 */
function expectStateOnly(state: string) {
  expect(headerQuota('source-a')?.getAttribute('data-quota-state')).toBe(state);
  expect(document.querySelectorAll('[data-source-quota]')).toHaveLength(1);
  expect(document.querySelector('[data-quota-bar], [data-quota-percent]')).toBeNull();
}

describe('来源额度：替代态组头只摆状态句', () => {
  it.each(['stale', 'unavailable', 'not-subscription'])(
    '%s：组头只摆该状态，没有额度条与百分比',
    async (state) => {
      fakeNow();
      const harness = mount([
        { quotas: [{ owner: OWNER, engineId: 'engine-a', sourceId: 'source-a', state }] },
      ]);
      await openModelMenu();
      await quotaSettled(harness);
      await waitFor(() => expect(headerQuota('source-a')).not.toBeNull());
      expectStateOnly(state);
    },
  );

  it('重置时刻已过：有效快照判为尚未更新，组头只摆尚未更新', async () => {
    fakeNow(AVAILABLE.resetsAt + 1);
    const harness = mount([{ quotas: [AVAILABLE], failures: [] }]);
    await openModelMenu();
    await quotaSettled(harness);
    await waitFor(() => expect(headerQuota('source-a')).not.toBeNull());
    expectStateOnly('stale');
  });

  it('读取失败：上一次的数字转尚未更新，再打开菜单时组头只摆尚未更新', async () => {
    fakeNow();
    const failed = { quotas: [], failures: [{ owner: OWNER, engineId: 'engine-a', code: 'X' }] };
    const harness = mount([{ quotas: [AVAILABLE], failures: [] }, failed]);
    const user = await openModelMenu();
    await waitFor(() => expect(headerQuota('source-a')).not.toBeNull());
    await user.keyboard('{Escape}');
    await openModelMenu();
    await quotaSettled(harness, 2);
    await waitFor(() =>
      expect(headerQuota('source-a')?.getAttribute('data-quota-state')).toBe('stale'),
    );
    expectStateOnly('stale');
  });

  it('有效且有重置时刻：同一行带重置时长；提供方没给重置时刻时不带', async () => {
    fakeNow();
    const withoutReset = { ...AVAILABLE, resetsAt: undefined };
    const harness = mount([{ quotas: [AVAILABLE], failures: [] }, { quotas: [withoutReset] }]);
    const user = await openModelMenu();
    await waitFor(() => expect(headerQuota('source-a')).not.toBeNull());
    expect(headerQuota('source-a')?.querySelector('[data-quota-reset]')).not.toBeNull();
    await user.keyboard('{Escape}');
    await openModelMenu();
    await quotaSettled(harness, 2);
    await waitFor(() =>
      expect(headerQuota('source-a')?.querySelector('[data-quota-reset]')).toBeNull(),
    );
    expect(headerQuota('source-a')?.querySelector('[data-quota-percent]')).not.toBeNull();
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
  it('引擎绑定的会话：真实输入坞底部不出现任何额度元素，也不为它问宿主', async () => {
    fakeNow();
    const harness = bridgeWith([{ quotas: [AVAILABLE], failures: [] }]);
    const binding = { ...SELECTED, label: '示例引擎 engine-a', permission: 'ask-outside' } as const;
    render(
      withRuntime(
        harness.bridge,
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
    // 引擎行已经读到：若底部还挂着额度摘要，此刻它会问宿主并画出来。
    await waitFor(() => expect(harness.engineListCalls()).toBeGreaterThan(0));
    await act(async () => {
      await new Promise<void>((resolve) => queueMicrotask(resolve));
    });
    expect(harness.quotaCalls()).toBe(0);
    expect(quotaElements()).toHaveLength(0);
    expect(document.querySelector('[data-quota-summary], [data-quota-trigger]')).toBeNull();
  });
});
