import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionReplay } from '@topos/core/observability';
import { TrajectoryPane } from '@/surface/ui/TrajectoryPane.js';

const replay: SessionReplay = {
  events: 4,
  runs: [
    {
      runId: 'run-1',
      status: 'ok',
      turns: 1,
      steps: 1,
      durationMs: 820,
      warnings: [],
      entries: [
        { kind: 'user', seq: 1, text: '检查项目', attachments: 0 },
        {
          kind: 'assistant',
          seq: 2,
          text: '开始检查',
          toolCalls: [
            {
              callId: 'call-1',
              name: 'read',
              seq: 2,
              input: { path: 'README.md' },
              outcome: 'error',
              code: 'file-not-read',
              outputPreview: 'README.md 不存在',
              outputTruncated: false,
              outputChars: 18,
              resultSeq: 3,
            },
          ],
        },
      ],
    },
  ],
};

const CodePreview = ({ name, text }: { name: string; text: string }) => (
  <output data-code-name={name}>{text}</output>
);

async function findLedgerButton(name: string | RegExp) {
  const ledger = await waitFor(() => {
    const node = document.querySelector<HTMLElement>('[data-trajectory-ledger]');
    if (node === null) {
      throw new Error('轨迹账本尚未就绪');
    }
    return node;
  });
  return within(ledger).findByRole('button', { name });
}

afterEach(cleanup);

describe('轨迹工作面', () => {
  it('未激活时不读取，激活后才拉取回放并画出三条泳道', async () => {
    const load = vi.fn(async () => replay);
    const view = render(
      <TrajectoryPane
        active={false}
        codePreview={CodePreview}
        sessionId="session-1"
        pulse={1}
        load={load}
      />,
    );

    expect(load).not.toHaveBeenCalled();
    view.rerender(
      <TrajectoryPane
        active
        codePreview={CodePreview}
        sessionId="session-1"
        pulse={1}
        load={load}
      />,
    );
    await waitFor(() => expect(load).toHaveBeenCalledTimes(1));

    expect(document.querySelectorAll('[data-trajectory-lane]')).toHaveLength(3);
  });

  it('选择工具记录后展示已有参数和结果摘要，未知耗时明确标为未记录', async () => {
    render(
      <TrajectoryPane
        active
        codePreview={CodePreview}
        sessionId="session-1"
        pulse={1}
        load={async () => replay}
      />,
    );
    fireEvent.click(await findLedgerButton(/read/));

    expect(document.querySelector('[data-trajectory-detail]')).not.toBeNull();
    expect(document.querySelector('[data-detail-duration]')?.getAttribute('data-known')).toBe(
      'false',
    );
    expect(
      document.querySelector('[data-detail-duration]')?.getAttribute('data-timing-state'),
    ).toBe('unknown');
    expect(screen.getByRole('tab', { name: '参数' })).not.toBeNull();
    expect(screen.getByRole('tab', { name: '结果' })).not.toBeNull();
  });

  it('从时间线选择记录时复用账本详情与选中态，关闭后焦点返回标记', async () => {
    render(
      <TrajectoryPane
        active
        codePreview={CodePreview}
        sessionId="session-1"
        pulse={1}
        load={async () => replay}
      />,
    );
    const row = await findLedgerButton(/read/);
    const marker = await waitFor(() => {
      const node = document.querySelector<HTMLElement>(
        '[data-trajectory-lane] [data-record-id="run-1:tool:call-1"]',
      );
      if (node === null) {
        throw new Error('时间线标记尚未就绪');
      }
      return node;
    });

    marker.focus();
    fireEvent.click(marker);

    expect(document.querySelector('[data-trajectory-detail]')).not.toBeNull();
    expect(marker.getAttribute('aria-current')).toBe('true');
    expect(row.getAttribute('data-selected')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: '关闭详情' }));
    await waitFor(() => expect(document.activeElement).toBe(marker));
  });

  it('只有发生时刻的新记录在详情中标记为瞬时事实', async () => {
    const instantReplay: SessionReplay = {
      events: 1,
      runs: [
        {
          turns: 0,
          warnings: [],
          entries: [{ kind: 'user', seq: 1, text: '新记录', attachments: 0, at: 500 }],
        },
      ],
    };
    render(
      <TrajectoryPane
        active
        codePreview={CodePreview}
        sessionId="session-1"
        pulse={1}
        load={async () => instantReplay}
      />,
    );
    fireEvent.click(await findLedgerButton(/新记录/));

    expect(
      document.querySelector('[data-detail-duration]')?.getAttribute('data-timing-state'),
    ).toBe('instant');
  });

  it('用户输入中的提及在账本、详情标题与内容中都复用产品芯片', async () => {
    const mentionReplay: SessionReplay = {
      events: 1,
      runs: [
        {
          turns: 1,
          warnings: [],
          entries: [
            {
              kind: 'user',
              seq: 1,
              text: '@skill{ai-nslide-headless-v1} 制作个人养老金政策解读 ppt',
              attachments: 0,
            },
          ],
        },
      ],
    };
    render(
      <TrajectoryPane
        active
        codePreview={CodePreview}
        sessionId="session-mention"
        pulse={1}
        load={async () => mentionReplay}
      />,
    );

    const row = await findLedgerButton(/ai-nslide-headless-v1/);
    expect(row.querySelector('[data-mention-kind="skill"]')).not.toBeNull();
    expect(row.getAttribute('aria-label')).not.toContain('@skill{');
    fireEvent.click(row);

    const detail = document.querySelector('[data-trajectory-detail]');
    expect(detail?.querySelector('header [data-mention-kind="skill"]')).not.toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: '内容' }));
    expect(detail?.querySelector('[role="tabpanel"] [data-mention-kind="skill"]')).not.toBeNull();
    expect(detail?.querySelector('[role="tabpanel"]')?.textContent).not.toContain('@skill{');
  });

  it('通过宿主提供的代码预览组件展示结构化参数与结果', async () => {
    render(
      <TrajectoryPane
        active
        codePreview={CodePreview}
        sessionId="session-1"
        pulse={1}
        load={async () => replay}
      />,
    );
    fireEvent.click(await findLedgerButton(/read/));
    fireEvent.click(screen.getByRole('tab', { name: '结果' }));

    expect(document.querySelector('[data-code-name="trajectory-result.json"]')).not.toBeNull();
    expect(screen.getByText(/"outputChars": 18/)).not.toBeNull();
    expect(screen.getByText(/"outputPreview": "README.md 不存在"/)).not.toBeNull();
  });

  it('助手有思考记录时使用代码预览展示，不与正文混在一起', async () => {
    const reasoningReplay: SessionReplay = {
      events: 1,
      runs: [
        {
          runId: 'reasoning',
          turns: 1,
          warnings: [],
          entries: [
            {
              kind: 'assistant',
              seq: 1,
              text: '开始处理。',
              reasoning: '先核对约束，再读取文件。',
              toolCalls: [],
            },
          ],
        },
      ],
    };
    render(
      <TrajectoryPane
        active
        codePreview={CodePreview}
        sessionId="session-reasoning"
        pulse={1}
        load={async () => reasoningReplay}
      />,
    );
    fireEvent.click(await findLedgerButton(/助手消息/));
    fireEvent.click(screen.getByRole('tab', { name: '思考' }));

    expect(document.querySelector('[data-code-name="trajectory-reasoning.md"]')).not.toBeNull();
    expect(screen.getByText('先核对约束，再读取文件。')).not.toBeNull();
  });

  it('畸形工具参数展示原始内容，不误报为未记录参数', async () => {
    const malformedReplay: SessionReplay = {
      events: 1,
      runs: [
        {
          runId: 'malformed',
          turns: 1,
          warnings: [],
          entries: [
            {
              kind: 'assistant',
              seq: 1,
              toolCalls: [{ callId: 'bad', name: 'Bash', seq: 1, malformedInput: '{"command":' }],
            },
          ],
        },
      ],
    };
    render(
      <TrajectoryPane
        active
        codePreview={CodePreview}
        sessionId="session-malformed"
        pulse={1}
        load={async () => malformedReplay}
      />,
    );
    fireEvent.click(await findLedgerButton('Bash：等待调用结果'));
    fireEvent.click(screen.getByRole('tab', { name: '参数' }));

    expect(document.querySelector('[data-code-name="trajectory-input.txt"]')).not.toBeNull();
    expect(screen.getByText('{"command":')).not.toBeNull();
    expect(document.querySelector('[data-parameters-recorded="false"]')).toBeNull();
  });

  it('选择助手消息后可核验它发起的工具名称与参数', async () => {
    render(
      <TrajectoryPane
        active
        codePreview={CodePreview}
        sessionId="session-1"
        pulse={1}
        load={async () => replay}
      />,
    );
    fireEvent.click(await findLedgerButton(/助手消息：开始检查/));
    fireEvent.click(screen.getByRole('tab', { name: '调用' }));

    expect(document.querySelector('[data-code-name="trajectory-calls.json"]')).not.toBeNull();
    expect(screen.getByText(/"name": "read"/)).not.toBeNull();
    expect(screen.getByText(/"path": "README.md"/)).not.toBeNull();
  });

  it('选择审批请求后可核验操作内容与关联的工具参数', async () => {
    const approvalReplay: SessionReplay = {
      events: 1,
      runs: [
        {
          runId: 'run-approval',
          turns: 1,
          warnings: [],
          entries: [
            {
              kind: 'approval-requested',
              seq: 1,
              approvalId: 'approval-1',
              callId: 'call-approval',
              toolName: 'Bash',
              actionSummary: '执行项目测试',
              mode: 'standard',
              modeSource: 'user-default',
              input: { command: 'pnpm test' },
            },
          ],
        },
      ],
    };
    render(
      <TrajectoryPane
        active
        codePreview={CodePreview}
        sessionId="session-approval"
        pulse={1}
        load={async () => approvalReplay}
      />,
    );
    fireEvent.click(await findLedgerButton(/审批请求.*Bash/));
    fireEvent.click(screen.getByRole('tab', { name: '参数' }));

    expect(document.querySelector('[data-code-name="trajectory-input.json"]')).not.toBeNull();
    expect(screen.getByText(/"command": "pnpm test"/)).not.toBeNull();
  });

  it('审批请求无法关联参数时显示显式空态，不渲染空对象', async () => {
    const missingInputReplay: SessionReplay = {
      events: 1,
      runs: [
        {
          runId: 'run-approval-missing',
          turns: 1,
          warnings: [],
          entries: [
            {
              kind: 'approval-requested',
              seq: 1,
              approvalId: 'approval-missing',
              callId: 'call-missing',
              toolName: 'Bash',
              actionSummary: '执行项目测试',
              mode: 'standard',
              modeSource: 'user-default',
            },
          ],
        },
      ],
    };
    render(
      <TrajectoryPane
        active
        codePreview={CodePreview}
        sessionId="session-approval-missing"
        pulse={1}
        load={async () => missingInputReplay}
      />,
    );
    fireEvent.click(await findLedgerButton(/审批请求.*Bash/));
    fireEvent.click(screen.getByRole('tab', { name: '参数' }));

    expect(document.querySelector('[data-parameters-recorded="false"]')).not.toBeNull();
    expect(document.querySelector('[data-code-name="trajectory-input.json"]')).toBeNull();
  });

  it('搜索无结果时保留搜索框并提供清除动作', async () => {
    render(
      <TrajectoryPane
        active
        codePreview={CodePreview}
        sessionId="session-1"
        pulse={1}
        load={async () => replay}
      />,
    );
    await findLedgerButton(/read/);
    const search = await screen.findByRole('searchbox');

    fireEvent.change(search, { target: { value: '不存在的内容' } });

    expect(screen.getByRole('button', { name: '清除搜索' })).not.toBeNull();
    expect(screen.getByRole('searchbox')).not.toBeNull();
  });

  it('长会话只渲染可见账本行并限制时间线标记数量', async () => {
    const entries = Array.from({ length: 1_000 }, (_, index) => ({
      kind: 'user' as const,
      seq: index + 1,
      at: index * 100,
      text: `记录 ${String(index + 1)}`,
      attachments: 0,
    }));
    const longReplay: SessionReplay = {
      events: entries.length,
      runs: [{ runId: 'long-run', status: 'ok', turns: 1, warnings: [], entries }],
    };

    render(
      <TrajectoryPane
        active
        codePreview={CodePreview}
        sessionId="session-1"
        pulse={1}
        load={async () => longReplay}
      />,
    );
    await findLedgerButton('用户输入：记录 1');

    expect(
      document.querySelectorAll('[data-trajectory-ledger] button[data-lane]').length,
    ).toBeLessThan(50);
    expect(
      document.querySelectorAll('[data-trajectory-lane] [data-lane]').length,
    ).toBeLessThanOrEqual(180);
  });

  it('可在顺序与已记录时间两种排列方式间切换', async () => {
    render(
      <TrajectoryPane
        active
        codePreview={CodePreview}
        sessionId="session-1"
        pulse={1}
        load={async () => replay}
      />,
    );
    await findLedgerButton(/read/);

    fireEvent.click(screen.getByRole('button', { name: '时间' }));

    expect(screen.getByRole('button', { name: '时间' }).getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('[data-timeline-mode]')?.getAttribute('data-timeline-mode')).toBe(
      'duration',
    );
  });

  it('调用尚无结果事实时不展示结果页签', async () => {
    const runningReplay: SessionReplay = {
      events: 2,
      runs: [
        {
          runId: 'running',
          turns: 1,
          warnings: [],
          entries: [
            {
              kind: 'assistant',
              seq: 1,
              toolCalls: [{ callId: 'pending', name: '等待中的调用', seq: 1, input: {} }],
            },
          ],
        },
      ],
    };
    render(
      <TrajectoryPane
        active
        codePreview={CodePreview}
        sessionId="session-1"
        pulse={1}
        load={async () => runningReplay}
      />,
    );
    fireEvent.click(await findLedgerButton('等待中的调用：等待调用结果'));

    expect(screen.queryByRole('tab', { name: '结果' })).toBeNull();
  });

  it('读取失败后重新加载会发起新请求并恢复内容', async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error('unavailable')).mockResolvedValue(replay);
    render(
      <TrajectoryPane
        active
        codePreview={CodePreview}
        sessionId="session-1"
        pulse={1}
        load={load}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: '重新加载' }));

    await findLedgerButton(/read/);
    expect(load).toHaveBeenCalledTimes(2);
  });
});
