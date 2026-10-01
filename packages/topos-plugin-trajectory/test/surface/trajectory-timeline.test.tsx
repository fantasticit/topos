import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { TrajectoryRecord } from '@/model/trajectory-model.js';
import { TrajectoryTimeline } from '@/surface/ui/TrajectoryTimeline.js';

const records: readonly TrajectoryRecord[] = [
  {
    id: 'instant',
    runKey: 'run-1',
    lane: 'input',
    kind: 'user',
    title: '用户输入',
    summary: '开始',
    status: 'completed',
    sourceSeq: 1,
    startedAt: 1_000,
    detail: {},
  },
  {
    id: 'model-span',
    runKey: 'run-1',
    lane: 'model',
    kind: 'assistant',
    title: '助手消息',
    summary: '分析',
    status: 'completed',
    sourceSeq: 2,
    startedAt: 2_000,
    durationMs: 4_000,
    detail: {},
  },
  {
    id: 'tool-span',
    runKey: 'run-1',
    lane: 'tool',
    kind: 'tool',
    title: '检查',
    summary: '失败',
    status: 'error',
    sourceSeq: 3,
    startedAt: 8_000,
    durationMs: 2_000,
    detail: {},
  },
  {
    id: 'untimed',
    runKey: 'run-1',
    lane: 'tool',
    kind: 'tool',
    title: '历史调用',
    summary: '未记录时间',
    status: 'completed',
    sourceSeq: 4,
    detail: {},
  },
];

afterEach(cleanup);

describe('轨迹概览坐标', () => {
  it('顺序模式纳入全部记录并按序号表达位置，不暗示执行跨度', () => {
    render(
      <TrajectoryTimeline
        mode="sequence"
        onSelect={vi.fn()}
        records={records}
        selectedId={undefined}
      />,
    );

    const timeline = document.querySelector('[data-timeline-mode="sequence"]');
    expect(timeline?.getAttribute('data-coordinate-system')).toBe('sequence');
    expect(timeline?.querySelectorAll('[data-timeline-record]')).toHaveLength(4);
    expect(timeline?.querySelectorAll('[data-mark-kind="event"]')).toHaveLength(4);
    expect(timeline?.querySelector('[data-mark-kind="span"]')).toBeNull();
  });

  it('时间模式用发生时刻定位、用真实耗时表达跨度，并排除无时间记录', () => {
    render(
      <TrajectoryTimeline
        mode="duration"
        onSelect={vi.fn()}
        records={records}
        selectedId={undefined}
      />,
    );

    const timeline = document.querySelector('[data-timeline-mode="duration"]');
    expect(timeline?.getAttribute('data-coordinate-system')).toBe('time');
    expect(timeline?.getAttribute('data-time-range-ms')).toBe('9000');
    expect(timeline?.getAttribute('data-omitted-count')).toBe('1');
    expect(timeline?.querySelectorAll('[data-timeline-record]')).toHaveLength(3);
    expect(timeline?.querySelectorAll('[data-mark-kind="span"]')).toHaveLength(2);
    expect(timeline?.querySelectorAll('[data-mark-kind="instant"]')).toHaveLength(1);
    expect(timeline?.querySelectorAll('[data-time-tick]')).toHaveLength(5);

    const model = timeline?.querySelector('[data-record-id="model-span"]');
    expect(model?.getAttribute('data-start-ratio')).toBe('0.111111');
    expect(model?.getAttribute('data-duration-ratio')).toBe('0.444444');
  });

  it('完全没有时间事实时显式降级，不再复制顺序点阵', () => {
    render(
      <TrajectoryTimeline
        mode="duration"
        onSelect={vi.fn()}
        records={[records[3]!]}
        selectedId={undefined}
      />,
    );

    const timeline = document.querySelector('[data-timeline-mode="duration"]');
    expect(timeline?.getAttribute('data-coordinate-system')).toBe('unavailable');
    expect(timeline?.getAttribute('data-omitted-count')).toBe('1');
    expect(timeline?.querySelector('[data-timeline-unavailable]')).not.toBeNull();
    expect(timeline?.querySelector('[data-timeline-record]')).toBeNull();
  });

  it('标记与账本复用记录选择行为，并支持键盘打开', async () => {
    const onSelect = vi.fn();
    const user = userEvent.setup();
    render(
      <TrajectoryTimeline
        mode="sequence"
        onSelect={onSelect}
        records={records}
        selectedId="model-span"
      />,
    );

    const selected = document.querySelector<HTMLElement>('[data-record-id="model-span"]');
    const target = document.querySelector<HTMLElement>('[data-record-id="tool-span"]');
    expect(selected?.getAttribute('aria-current')).toBe('true');
    expect(target?.tagName).toBe('BUTTON');

    target?.focus();
    await user.keyboard('{Enter}');

    expect(onSelect).toHaveBeenCalledOnce();
    expect(onSelect).toHaveBeenCalledWith(records[2], target);
  });
});
