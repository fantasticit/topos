/**
 * 转录里的一组实时卡实例（design §23.22，S-APP-19）：正常态交给 owner 的界面画；平台只画载入中、
 * 未能加载、所属插件已停用三态，后两态落到帧随附的通用卡；端口缺席或界面不在目录时只画通用卡。
 */
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { unknownAgentEvent, type ServerFrame } from '@topos/core/protocol';
import { pluginEventType } from '@topos/plugin-contract';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { LiveInstanceProvider } from '@/features/conversation/ui/transcript/live-instance-context.js';
import type {
  LiveInstancePort,
  LiveInstanceRenderInput,
} from '@/features/conversation/ui/transcript/live-instance-context.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import { activityAnchorOf } from '@/features/conversation/ui/transcript/plugin-card-context.js';
import { navigateToDockTarget } from '@/features/conversation/ui/activity/dock-shell.js';

afterEach(cleanup);

const OWNER = '@fixture/cards';

function frames(): readonly ServerFrame[] {
  const type = pluginEventType(OWNER, 'card');
  return ['m1', 'm2'].map(
    (key, index) =>
      ({
        v: 2,
        runId: 'r1',
        seq: index + 1,
        ts: index + 1,
        kind: 'event',
        event: unknownAgentEvent(type, {
          type,
          display: {
            title: `成员 ${key}`,
            state: '运行中',
            key,
            instance: { surface: 'cards', group: 'g', payload: { key } },
            activity: { kindLabel: '成员', status: 'running', waitingLabel: '等待成员' },
          },
        }),
      }) as unknown as ServerFrame,
  );
}

function pane(port: LiveInstancePort | undefined) {
  return render(
    <LiveInstanceProvider port={port}>
      <TranscriptPane
        transcript={frames().reduce(applyFrame, emptyTranscript())}
        session={{ sessionId: 's1', workspaceId: 'w', phase: 'idle', pendingRequests: [] } as never}
      />
    </LiveInstanceProvider>,
  );
}

function portOf(state: ReturnType<LiveInstancePort['stateOf']>) {
  const renders: LiveInstanceRenderInput[] = [];
  const onManagePlugins = vi.fn();
  const port: LiveInstancePort = {
    stateOf: vi.fn(() => state),
    render: (input) => {
      renders.push(input);
      return <div data-fixture-surface={input.generation} />;
    },
    onManagePlugins,
  };
  return { port, renders, onManagePlugins };
}

describe('一组实时卡实例', () => {
  it('只采纳当前实例键；旧报告与无效快照立即退回组级定位', () => {
    const { port, renders } = portOf({ kind: 'available', title: '示例卡片' });
    const view = pane(port);
    const group = view.container.querySelector<HTMLElement>('[data-live-instance]')!;
    group.scrollIntoView = vi.fn();
    const target = activityAnchorOf(OWNER, 'm2');
    act(() =>
      renders
        .at(-1)
        ?.onReport({ height: 240, revealOffsets: [{ key: 'm2', top: 100, height: 80 }] }),
    );
    expect(navigateToDockTarget(target)).toBe('card');
    expect(group.scrollIntoView).not.toHaveBeenCalled();
    act(() =>
      renders
        .at(-1)
        ?.onReport({ height: 240, revealOffsets: [{ key: 'foreign', top: 100, height: 80 }] }),
    );
    expect(navigateToDockTarget(target)).toBe('card');
    expect(group.scrollIntoView).toHaveBeenCalledTimes(1);
    act(() => renders.at(-1)?.onReport({ height: 240 }));
    expect(navigateToDockTarget(target)).toBe('card');
    expect(group.scrollIntoView).toHaveBeenCalledTimes(2);
  });
  it('同组两张交给 owner 的界面画一次，载荷按转录顺序；就绪前是占位，就绪后不画通用卡', async () => {
    const { port, renders } = portOf({ kind: 'available', title: '示例卡片' });
    const view = pane(port);

    const group = view.container.querySelector('[data-live-instance]');
    expect(group?.getAttribute('data-live-instance')).toBe('loading');
    expect(group?.getAttribute('data-live-owner')).toBe(OWNER);
    expect(
      screen
        .getAllByRole('status')
        .some((node) => node.textContent?.includes('正在载入「示例卡片」')),
    ).toBe(true);
    expect(renders.at(-1)?.instances).toEqual([
      { key: 'm1', payload: { key: 'm1' } },
      { key: 'm2', payload: { key: 'm2' } },
    ]);
    expect(new Set(renders.map((one) => one.owner))).toEqual(new Set([OWNER]));
    act(() => renders.at(-1)?.onReport({ height: 240 }));
    expect(
      view.container.querySelector('[data-live-instance]')?.getAttribute('data-live-instance'),
    ).toBe('ready');
    expect(view.container.querySelector('[data-row="view"]')).toBeNull();
    // 父段胶囊取 owner 写的等待措辞。
    expect(
      view.container.querySelector('[data-turn-state="awaiting-activity"]')?.textContent,
    ).toContain('等待成员');
  });

  it('界面打不开：一行说明 + 重新加载（换新会话），其下是通用卡', async () => {
    const { port, renders } = portOf({ kind: 'available', title: '示例卡片' });
    const view = pane(port);
    act(() => renders.at(-1)?.onFailure());

    const group = view.container.querySelector('[data-live-instance="failed"]');
    expect(group?.textContent).toContain('「示例卡片」未能加载');
    expect(group?.querySelectorAll('[data-row="view"]').length).toBe(2);
    await userEvent.click(view.container.querySelector('[data-live-instance-action="reload"]')!);
    expect(renders.at(-1)?.generation).toBe(1);
    expect(
      view.container.querySelector('[data-live-instance]')?.getAttribute('data-live-instance'),
    ).toBe('loading');
  });

  it('所属插件已停用：说明 + 前往「插件」页，不开界面、只画通用卡', async () => {
    const { port, renders, onManagePlugins } = portOf({ kind: 'disabled', title: '示例卡片' });
    const view = pane(port);

    const group = view.container.querySelector('[data-live-instance="disabled"]');
    expect(group?.textContent).toContain('「示例卡片」所属插件已停用');
    expect(group?.querySelectorAll('[data-row="view"]').length).toBe(2);
    expect(renders).toEqual([]);
    await userEvent.click(view.container.querySelector('[data-live-instance-action="manage"]')!);
    expect(onManagePlugins).toHaveBeenCalled();
  });

  it('界面不在目录、或没有端口：只画通用卡，不摆说明', () => {
    for (const port of [portOf({ kind: 'missing' }).port, undefined]) {
      const view = pane(port);
      expect(view.container.querySelector('[data-live-instance]')).toBeNull();
      expect(view.container.querySelectorAll('[data-row="view"]').length).toBe(2);
      cleanup();
    }
  });

  /*
   * 卡画在 owner 的界面里，平台看不见那一张在 iframe 里的位置：组的外层带着组里每一张卡的锚点
   * （平台按 (owner, key) 生成），活动面板与 `conversation.reveal` 点到其中任一张都滚到这一组。
   */
  it('组的外层带着组里每一张卡的锚点，且按 owner 生成', () => {
    const { port } = portOf({ kind: 'available', title: '示例卡片' });
    const view = pane(port);
    const group = view.container.querySelector('[data-live-instance]');

    expect(JSON.parse(group?.getAttribute('data-dock-card-targets') ?? '[]')).toEqual([
      activityAnchorOf(OWNER, 'm1'),
      activityAnchorOf(OWNER, 'm2'),
    ]);
  });
});
