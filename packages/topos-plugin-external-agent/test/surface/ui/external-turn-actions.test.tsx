import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { ExternalTaskDetails } from '@/surface/ui/ExternalTaskDetails.js';
import { ExternalTurnActions } from '@/surface/ui/ExternalTurnActions.js';
import type { ExternalAgentPort, ExternalTaskView } from '@/surface/model/types.js';

/**
 * 脚注与详情的组合（平台面板的替身）：脚注点开即以「用量」页打开这一轮的详情，与插件经平台面板
 * 打开时交的参数一致（design §23.15 v2 修订·裁决 ⑦）。
 */
function TurnWithDetails(props: {
  port: ExternalAgentPort;
  task: ExternalTaskView;
  sessionId: string;
  instructionId: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <ExternalTurnActions
        task={props.task}
        instructionId={props.instructionId}
        onOpenDetails={() => setOpen(true)}
      />
      <ExternalTaskDetails
        port={props.port}
        task={props.task}
        sessionId={props.sessionId}
        instructionId={props.instructionId}
        open={open}
        initialTab="usage"
        onClose={() => setOpen(false)}
      />
    </>
  );
}

afterEach(cleanup);

it('已有用量在脚注按钮上提供四项精确值，悬停时不生成页面浮层', async () => {
  const usage = {
    inputTokens: 1234,
    outputTokens: 5678,
    cachedInputTokens: 91011,
    cacheWriteInputTokens: 121314,
  };
  const task = {
    id: 'task',
    sessionId: 'child',
    ownerSessionId: 'parent',
    revision: 1,
    profile: { id: 'codex', name: 'Codex', provider: 'codex', command: 'codex', enabled: true },
    status: 'completed',
    task: 'TASK',
    directory: { cwd: 'C:/project', project: 'C:/project' },
    queue: [],
    turns: [{ id: 'turn', text: 'TASK', at: 1, status: 'completed', usage }],
  } as ExternalTaskView;
  vi.useFakeTimers();
  try {
    render(<ExternalTurnActions task={task} instructionId="turn" onOpenDetails={vi.fn()} />);
    const button = screen.getByRole('button');
    fireEvent.mouseEnter(button);
    await act(async () => vi.advanceTimersByTime(1000));
    expect(screen.queryByRole('tooltip')).toBeNull();
    const title = button.getAttribute('title');
    for (const value of Object.values(usage)) {
      expect(title).toContain(value.toLocaleString());
    }
  } finally {
    vi.useRealTimers();
  }
});
/*
 * 入口只剩用量读数之后，**"这一轮"这个身份仍要一路带到抽屉里**：从读数进去、切到
 * 发送内容，读的必须是 `old` 那一轮而不是任务最后一轮。带错的下场是屏幕上摆着
 * 另一轮的原话，而没有任何一处会报错。
 */
it('从用量读数进入详情后，发送内容读的是指定轮次而不是最后一轮', async () => {
  const input = vi.fn(async () => 'DELIVERED_HISTORY_AND_INSTRUCTION');
  const logs = vi.fn(async () => []);
  const port = { input, logs } as unknown as ExternalAgentPort;
  const task = {
    id: 'task',
    sessionId: 'child',
    ownerSessionId: 'parent',
    revision: 1,
    profile: { id: 'codex', name: 'Codex', provider: 'codex', command: 'codex', enabled: true },
    status: 'completed',
    task: 'CURRENT',
    directory: { cwd: 'C:/project', project: 'C:/project' },
    queue: [],
    turns: [
      {
        id: 'old',
        text: 'OLD',
        at: 1,
        status: 'completed',
        usage: {
          inputTokens: 1000,
          outputTokens: 20,
          cachedInputTokens: 0,
          cacheWriteInputTokens: 0,
        },
      },
      { id: 'new', text: 'NEW', at: 2, status: 'completed' },
    ],
  } as ExternalTaskView;
  render(<TurnWithDetails port={port} task={task} sessionId="parent" instructionId="old" />);
  await userEvent.click(screen.getByRole('button', { name: '查看本轮 Token 用量' }));
  expect(input).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('tab', { name: '发送内容' }));
  await waitFor(() => expect(input).toHaveBeenCalledWith('parent', 'task', 'old'));
  expect(logs).not.toHaveBeenCalled();
  expect(screen.getByRole('dialog').textContent).toContain('DELIVERED_HISTORY_AND_INSTRUCTION');
});

it('点击紧凑用量直接打开对应轮次的用量页，不加载输入或日志', async () => {
  const input = vi.fn(async () => 'INPUT');
  const logs = vi.fn(async () => []);
  const task = {
    id: 'task',
    sessionId: 'child',
    ownerSessionId: 'parent',
    revision: 1,
    profile: {
      id: 'claude',
      name: 'Claude Code',
      provider: 'claude',
      command: 'claude',
      enabled: true,
    },
    status: 'completed',
    task: 'TASK',
    directory: { cwd: 'C:/project', project: 'C:/project' },
    queue: [],
    turns: [
      {
        id: 'turn',
        text: 'TASK',
        at: 1,
        status: 'completed',
        usage: {
          inputTokens: 10000,
          outputTokens: 20,
          cachedInputTokens: 9000,
          cacheWriteInputTokens: 0,
        },
      },
    ],
  } as ExternalTaskView;
  render(
    <TurnWithDetails
      port={{ input, logs } as unknown as ExternalAgentPort}
      task={task}
      sessionId="parent"
      instructionId="turn"
    />,
  );
  await userEvent.click(screen.getByRole('button', { name: '查看本轮 Token 用量' }));
  expect(screen.getByRole('tab', { selected: true }).textContent).toContain('用量');
  expect(input).not.toHaveBeenCalled();
  expect(logs).not.toHaveBeenCalled();
});

it('用量箭头为输入向上、输出向下，执行中未报告只显示轻量统计中', () => {
  const task = {
    id: 'task',
    sessionId: 'child',
    ownerSessionId: 'parent',
    revision: 1,
    profile: { id: 'codex', name: 'Codex', provider: 'codex', command: 'codex', enabled: true },
    status: 'running',
    task: 'TASK',
    directory: { cwd: 'C:/project', project: 'C:/project' },
    queue: [],
    turns: [{ id: 'turn', text: 'TASK', at: 1, status: 'running' }],
  } as ExternalTaskView;
  render(
    <TurnWithDetails
      port={{} as ExternalAgentPort}
      task={task}
      sessionId="parent"
      instructionId="turn"
    />,
  );
  const pending = screen.getByRole('button', { name: /用量统计中/ });
  expect(pending.getAttribute('data-turn-usage-pending')).toBe('true');
  expect(pending.textContent).toBe('统计中');
});

it('已有用量按输入向上、输出向下呈现', () => {
  const task = {
    id: 'task',
    sessionId: 'child',
    ownerSessionId: 'parent',
    revision: 1,
    profile: { id: 'codex', name: 'Codex', provider: 'codex', command: 'codex', enabled: true },
    status: 'completed',
    task: 'TASK',
    directory: { cwd: 'C:/project', project: 'C:/project' },
    queue: [],
    turns: [
      {
        id: 'turn',
        text: 'TASK',
        at: 1,
        status: 'completed',
        usage: {
          inputTokens: 1000,
          outputTokens: 20,
          cachedInputTokens: 0,
          cacheWriteInputTokens: 0,
        },
      },
    ],
  } as ExternalTaskView;
  render(
    <TurnWithDetails
      port={{} as ExternalAgentPort}
      task={task}
      sessionId="parent"
      instructionId="turn"
    />,
  );
  const usage = screen.getByRole('button', { name: '查看本轮 Token 用量' });
  expect(usage.textContent).toContain('1.0k');
  expect(usage.textContent).toContain('20');
  expect(usage.querySelectorAll('svg')).toHaveLength(2);
  /*
   * 守的是**哪一格是输入、哪一格是输出**，以及两格各自带着自己的图标。
   *
   * 原先按图标的 class 认方向（`lucide-arrow-up`）——那是图标库生成的，换库当场全断，
   * 而且认的是表现层。改看组件自己标的 `data-usage`：它由这一行的语义决定，
   * 换几次图标库都成立。
   */
  const [first, second] = [...usage.querySelectorAll('[data-usage]')];
  expect([first?.getAttribute('data-usage'), second?.getAttribute('data-usage')]).toEqual([
    'input',
    'output',
  ]);
  expect(first?.textContent).toContain('1.0k');
  expect(second?.textContent).toContain('20');
  expect([first?.querySelector('svg'), second?.querySelector('svg')]).not.toContain(null);
});

/*
 * **脚注只留用量读数。** 那一行是"这一轮花了多少"的读数区，不是操作区：多摆一个
 * 常驻按钮，用户每读一次用量都要先把它从旁边那个动作里分辨出来。
 *
 * 断言按钮**总数**而不是"某个名字不在"：后者在按钮改名后会安静地变绿。
 */
it('本轮脚注只留用量读数这一个可点元素，不再摆并排的执行信息按钮', () => {
  const task = {
    id: 'task',
    sessionId: 'child',
    ownerSessionId: 'parent',
    revision: 1,
    profile: { id: 'codex', name: 'Codex', provider: 'codex', command: 'codex', enabled: true },
    status: 'completed',
    task: 'TASK',
    directory: { cwd: 'C:/project', project: 'C:/project' },
    queue: [],
    turns: [
      {
        id: 'turn',
        text: 'TASK',
        at: 1,
        status: 'completed',
        usage: {
          inputTokens: 20000,
          outputTokens: 235,
          cachedInputTokens: 19400,
          cacheWriteInputTokens: 0,
        },
      },
    ],
  } as ExternalTaskView;
  render(
    <TurnWithDetails
      port={{} as ExternalAgentPort}
      task={task}
      sessionId="parent"
      instructionId="turn"
    />,
  );
  const buttons = screen.getAllByRole('button');
  expect(buttons).toHaveLength(1);
  expect(buttons[0]?.getAttribute('data-turn-usage')).toBe('turn');
});

function pendingTask(): ExternalTaskView {
  return {
    id: 'task',
    sessionId: 'child',
    ownerSessionId: 'parent',
    revision: 1,
    profile: { id: 'codex', name: 'Codex', provider: 'codex', command: 'codex', enabled: true },
    status: 'running',
    task: 'TASK',
    directory: { cwd: 'C:/project', project: 'C:/project' },
    queue: [],
    turns: [{ id: 'turn', text: 'TASK', at: 1, status: 'running' }],
  } as ExternalTaskView;
}

/*
 * **用量还没报上来的那一档也必须是入口。**
 *
 * 它此前是个不可点的 `span`：本轮尚未报告用量时，这一轮的详情从转录里根本打不开——
 * 而"还在跑、还没出数"恰恰是用户最想点进去看的时候。入口在不在，不能取决于数字到没到。
 */
it('本轮没有用量时脚注仍有且只有一个可点入口，点进去是同一扇详情', async () => {
  const port = {
    input: vi.fn(async () => 'INPUT'),
    logs: vi.fn(async () => []),
  } as unknown as ExternalAgentPort;
  render(
    <TurnWithDetails port={port} task={pendingTask()} sessionId="parent" instructionId="turn" />,
  );
  const buttons = screen.getAllByRole('button');
  expect(buttons).toHaveLength(1);
  expect(buttons[0]?.getAttribute('data-turn-usage')).toBe('turn');
  expect(buttons[0]?.getAttribute('data-turn-usage-pending')).toBe('true');
  await userEvent.click(buttons[0] as HTMLElement);
  expect(screen.queryAllByRole('dialog')).toHaveLength(1);
  expect(screen.getByRole('tab', { selected: true }).textContent).toContain('用量');
});

/*
 * **看得出可点，也够得着。** 一个从 `span` 变成入口的读数，如果只挂了 `onClick`，
 * 键盘用户与读屏用户拿不到它——屏幕上多了一个入口，对他们等于没多。
 * 这里守的是"能 Tab 到它、能回车打开"，hover 与光标由它确实是个原生按钮来保证。
 */
it('无用量那一档可聚焦、可用键盘打开，且名字说清了点进去是什么', async () => {
  const port = {
    input: vi.fn(async () => 'INPUT'),
    logs: vi.fn(async () => []),
  } as unknown as ExternalAgentPort;
  render(
    <TurnWithDetails port={port} task={pendingTask()} sessionId="parent" instructionId="turn" />,
  );
  await userEvent.tab();
  const focused = document.activeElement as HTMLElement;
  expect(focused.getAttribute('data-turn-usage-pending')).toBe('true');
  expect(focused.getAttribute('aria-label')).toContain('查看本轮用量详情');
  await userEvent.keyboard('{Enter}');
  expect(screen.queryAllByRole('dialog')).toHaveLength(1);
  expect(screen.getByRole('tab', { selected: true }).textContent).toContain('用量');
});
