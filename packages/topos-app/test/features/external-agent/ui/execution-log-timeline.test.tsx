/**
 * **执行日志这一屏的行为。**
 *
 * 断的是结构与状态：有几步、每步什么结果、哪些默认展开、点一下有没有翻转、
 * 原始记录那一段在不在。一句文案、一个颜色都不断（`topos/no-presentation-assertion`）。
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ExecutionLogTimeline } from '@/features/external-agent/ui/ExecutionLogTimeline.js';
import { ExternalTaskDetails } from '@/features/external-agent/ui/ExternalTaskDetails.js';
import { createExternalAgentPort } from '@/features/external-agent/data/port.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { ExternalLog, ExternalTaskView } from '@/features/external-agent/model/types.js';

afterEach(cleanup);

let seq = 0;
function log(kind: string, extra: Record<string, unknown> = {}): ExternalLog {
  seq += 1;
  return { seq, event: { kind, at: 1_000 + seq * 1_000, ...extra } };
}
function tool(id: string, failed: boolean): readonly ExternalLog[] {
  return [
    log('provider', {
      data: {
        kind: 'observation',
        data: { type: 'tool_use', id, name: 'Bash', input: { command: `run ${id}` } },
      },
    }),
    log('provider', {
      data: {
        kind: 'observation',
        data: {
          type: 'user',
          message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: failed }] },
        },
      },
    }),
  ];
}
function show(logs: readonly ExternalLog[], onLoadMore?: () => void) {
  seq = 0;
  return render(
    <ExecutionLogTimeline
      logs={logs}
      provider="claude"
      taskStatus="completed"
      {...(onLoadMore === undefined ? {} : { onLoadMore })}
    />,
  );
}
function steps(container: HTMLElement): readonly HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>('[data-execution-step]')];
}

describe('执行日志时间线', () => {
  it('没有记录时给出空态，而不是一个空白框', () => {
    const { container } = show([]);

    expect(container.querySelectorAll('[data-execution-log-empty]')).toHaveLength(1);
    expect(steps(container)).toHaveLength(0);
  });

  it('一步一张卡，序号连续，结果逐步可读', () => {
    seq = 0;
    const { container } = show([
      log('submitted', { text: '你好' }),
      log('authorization', { data: { source: 'direct-user-mention', fingerprint: 'f' } }),
      log('authorization', { data: { fingerprint: 'f', allowed: true } }),
      ...tool('t1', false),
      log('result', { data: { status: 'completed' } }),
    ]);

    const rendered = steps(container);
    expect(rendered.map((node) => node.dataset.executionStep)).toEqual(['1', '2', '3', '4']);
    expect(rendered.map((node) => node.dataset.stepKind)).toEqual([
      'submitted',
      'authorization',
      'tool',
      'result',
    ]);
    expect(rendered.map((node) => node.dataset.stepOutcome)).toEqual(['info', 'ok', 'ok', 'ok']);
  });

  /**
   * **砸了的那一步默认展开。**打开这扇窗就是为了看它；让用户再点一次才看得到等于没做。
   */
  it('失败的那一步默认展开，其余默认折叠', () => {
    const { container } = show([...tool('ok1', false), ...tool('bad', true)]);

    expect(steps(container).map((node) => node.dataset.stepOpen)).toEqual(['false', 'true']);
  });

  it('点标题行翻转展开状态，两个方向都成立', () => {
    const { container } = show(tool('t1', false));
    const step = steps(container)[0]!;
    const toggle = step.querySelector<HTMLElement>('[data-step-toggle]')!;

    expect(step.dataset.stepOpen).toBe('false');
    fireEvent.click(toggle);
    expect(step.dataset.stepOpen).toBe('true');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(toggle);
    expect(step.dataset.stepOpen).toBe('false');
  });

  /** 默认展开只是默认：用户收起失败那一步之后，它得留在收起状态。 */
  it('用户的收起压过默认展开', () => {
    const { container } = show(tool('bad', true));
    const step = steps(container)[0]!;

    fireEvent.click(step.querySelector<HTMLElement>('[data-step-toggle]')!);
    expect(step.dataset.stepOpen).toBe('false');
  });

  /**
   * **机器对账用的字段没被删，只是退到次级。**指纹、进程号、生命周期标识全在这一段里。
   */
  it('每一步都带原始记录段', () => {
    const { container } = show([
      log('authorization', { data: { source: 'direct-user-mention', fingerprint: 'fp-1' } }),
      log('authorization', { data: { fingerprint: 'fp-1', allowed: true } }),
    ]);

    const evidence = container.querySelector<HTMLElement>('[data-step-evidence]')!;
    expect(evidence.querySelectorAll('[data-evidence-seq]')).toHaveLength(2);
    expect(evidence.textContent?.includes('fp-1')).toBe(true);
  });

  it('步骤很多时只摆最近一屏，点了才展开全部', () => {
    const many = Array.from({ length: 40 }, (_, index) => tool(`t${index}`, false)).flat();
    const { container } = show(many);

    expect(steps(container)).toHaveLength(30);
    expect(steps(container)[0]?.dataset.executionStep).toBe('11');
    fireEvent.click(container.querySelector<HTMLElement>('[data-execution-log-more]')!);
    expect(steps(container)).toHaveLength(40);
  });

  /**
   * **成功是缺省，缺省不摆标记。**
   *
   * 用户报的现象：一屏十六行，十四行摆着同一枚绿胶囊。当一个字段在十五行里有十四行
   * 取同一个值时，它已经不携带信息了——只是在制造十四个视觉锚点，把真正该看的那一行
   * 压下去。
   */
  it('成功的行不摆状态标记，偏离缺省的才摆', () => {
    const { container } = show([
      ...tool('ok1', false),
      ...tool('ok2', false),
      ...tool('bad', true),
    ]);

    const rendered = steps(container);
    expect(rendered.map((node) => node.dataset.stepNotable)).toEqual(['false', 'false', 'true']);
    expect(container.querySelectorAll('[data-step-pill]')).toHaveLength(1);
  });

  it('顶部摘要答得出总步数、失败数与用时', () => {
    const { container } = show([...tool('ok1', false), ...tool('bad', true)]);

    const bar = container.querySelector<HTMLElement>('[data-execution-log-summary]')!;
    expect(bar.querySelector<HTMLElement>('[data-summary-total]')?.dataset.summaryTotal).toBe('2');
    expect(bar.querySelector<HTMLElement>('[data-summary-failed]')?.dataset.summaryFailed).toBe(
      '1',
    );
    expect(bar.querySelectorAll('[data-summary-duration]')).toHaveLength(1);
  });

  /** 被收走的那几步既没砸也没跑完；摆成"全部完成"是替用户下了一个错结论。 */
  it('任务被停止时，摘要说得出有几步没跑完', () => {
    seq = 0;
    const { container } = render(
      <ExecutionLogTimeline
        logs={[
          ...tool('done', false),
          log('provider', {
            data: {
              kind: 'observation',
              data: { type: 'tool_use', id: 'open', name: 'Bash', input: { command: 'x' } },
            },
          }),
        ]}
        provider="claude"
        taskStatus="cancelled"
      />,
    );

    expect(
      container.querySelector<HTMLElement>('[data-summary-unfinished]')?.dataset.summaryUnfinished,
    ).toBe('1');
  });

  it('摘要里点得到失败那一步，并把它展开', () => {
    seq = 0;
    const many = Array.from({ length: 40 }, (_, index) => tool(`t${index}`, index === 0)).flat();
    const { container } = show(many);

    // 失败那一步落在被截断的那一段里，点了要先摊开全部。
    expect(steps(container)).toHaveLength(30);
    fireEvent.click(container.querySelector<HTMLElement>('[data-summary-jump="1"]')!);
    expect(steps(container)).toHaveLength(40);
    expect(steps(container)[0]?.dataset.stepOpen).toBe('true');
  });

  it('被合并的流式分片报得出数目', () => {
    const { container } = show([
      log('submitted', { text: '你好' }),
      log('provider', { data: { kind: 'observation', data: { type: 'message_stop' } } }),
      log('provider', { data: { kind: 'observation', data: { type: 'message_stop' } } }),
    ]);

    expect(
      container.querySelector<HTMLElement>('[data-execution-log-merged]')?.dataset
        .executionLogMerged,
    ).toBe('2');
  });

  it('给了续读入口才摆按钮，点击把加载交回上层', () => {
    const load = vi.fn();
    const { container } = show(tool('t1', false), load);

    fireEvent.click(container.querySelector<HTMLElement>('[data-execution-log-next]')!);
    expect(load).toHaveBeenCalledTimes(1);
  });
});

/**
 * **Wire：这一屏真的接在执行详情的「执行日志」页上。**
 *
 * 这一条守的是 `rules/tdd-workflow.md` 那个 Wire 步骤——本仓真出现过实现、用例、导出
 * 三样俱全而全仓零调用者的形态。
 */
describe('执行详情接线', () => {
  const task: ExternalTaskView = {
    id: 'task-1',
    sessionId: 'external',
    ownerSessionId: 'owner',
    task: '你好',
    status: 'completed',
    revision: 3,
    profile: {
      id: 'claude',
      name: 'Claude Code',
      provider: 'claude',
      command: 'claude',
      enabled: true,
    },
    directory: { project: '/ws', cwd: '/ws' },
    queue: [],
  };

  it('切到「执行日志」后拿到的是时间线，不是原始记录转储', async () => {
    seq = 0;
    const rows = [log('submitted', { text: '你好' }), ...tool('t1', false)];
    const call = vi.fn(async (method: string) => (method === 'external-agent.logs' ? rows : {}));
    const port = createExternalAgentPort({ call } as unknown as HostBridge)!;
    render(<ExternalTaskDetails port={port} task={task} sessionId="owner" onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole('tab', { name: '执行日志' }));
    await waitFor(() =>
      expect(document.querySelectorAll('[data-execution-step]').length).toBeGreaterThan(0),
    );
    const pane = document.querySelector<HTMLElement>('[data-external-logs]')!;
    expect(pane.querySelectorAll('[data-execution-step]')).toHaveLength(2);
    expect(pane.querySelectorAll('[data-step-evidence]')).toHaveLength(2);
  });
});
