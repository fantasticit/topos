/**
 * **绑定外部运行时之后，输入区仍说得出「这一位是谁」，且不把内部标识抛给用户。**
 *
 * 判据刻意不落在文案上（`topos/no-presentation-assertion`），落在**那一处渲染的值
 * 来自哪个来源**：显示名来自召唤目录那张卡，运行时名来自「Agent 运行时」的档案表；
 * 两个夹具值都由用例自己造，因此把实现换回 `binding.agent` 会立刻红。
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';

import { AppComposerDock } from '@/app/composition/AppComposerDock.js';
import type { SummonPort } from '@/features/launchpad/application/index.js';
import type { SummonCard } from '@/features/launchpad/model/index.js';

/** 绑定上那个**运行时档案标识**。取一串谁也不会顺手写出来的，免得撞上别处的字。 */
const RUNTIME_ID = 'rt-7-internal-key';
/** 用户在「Agent 运行时」里给它起的名字。 */
const RUNTIME_NAME = '审阅用命令行';
/** 这一位自建 Agent 的档案标识与显示名。 */
const AGENT_ID = 'ws-contract-reviewer';
const AGENT_NAME = '接口契约审阅者';

const card: SummonCard = {
  kind: 'expert',
  provider: 'expert-package',
  id: AGENT_ID,
  lead: AGENT_ID,
  members: [],
  displayName: AGENT_NAME,
};

function summonPort(summoned: SummonPort['summoned']): SummonPort {
  return { experts: [card], groups: [], summoned };
}

function dockProps(extra: Record<string, unknown>) {
  return {
    externalBinding: {
      agent: RUNTIME_ID,
      project: '/Users/tester/Documents/code/topos-worktrees/batch',
      sessionId: 's1',
    },
    recipients: {
      options: [
        { id: '', label: '内置' },
        { id: RUNTIME_ID, label: RUNTIME_NAME, provider: 'claude' as const },
      ],
      project: '',
      onProjectChange: vi.fn(),
      onOpen: vi.fn(),
      onConfigure: vi.fn(),
    },
    state: {
      workspaceId: 'w1',
      currentSessionId: 's1',
      sandboxMode: 'workspace-write' as const,
      pendingPrompt: '',
      composerSendShortcut: 'enter' as const,
      appShortcuts: { stopGeneration: 'Escape' },
    },
    current: {
      sessionId: 's1',
      workspaceId: 'w1',
      phase: 'idle' as const,
      pendingRequests: [],
    },
    dispatch: vi.fn(),
    placement: 'transcript' as const,
    workspaces: [],
    library: [],
    models: [],
    currentModelId: null,
    actions: { uploadFile: vi.fn(), uploadFilePath: vi.fn() },
    lastError: '',
    onSend: vi.fn(),
    onStop: vi.fn(),
    onAnswer: vi.fn(),
    onSelectModel: vi.fn(),
    onSelectWorkspace: vi.fn(),
    onCreateWorkspace: vi.fn(),
    ...extra,
  };
}

it('召唤芯片留在外部输入区上，显示名来自召唤目录、运行时名来自档案表', () => {
  const props = dockProps({ summon: summonPort({ provider: 'expert-package', id: AGENT_ID }) });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 这一坞的入参有十几个，夹具只造被测那几格。
  const { container } = render(<AppComposerDock {...(props as any)} />);
  const chip = container.querySelector('[data-summon-chip]');
  expect(chip).not.toBeNull();
  // 这一枚指的是那一位自建 Agent，不是那条运行时档案。
  expect((chip as HTMLElement).dataset.summonId).toBe(AGENT_ID);
  // 后半句那个名字取自档案表里那一行，因此换成 `binding.agent` 会红。
  expect((chip as HTMLElement).dataset.summonRuntime).toBe(RUNTIME_NAME);
  /*
   * **两半都要真的落到屏幕上**，不能只验那个 `data-`：变异检验里"把后半句从渲染里
   * 删掉、只留属性"一条用例都没杀死——属性是从入参直接抄的，它证明不了这行字在场。
   * 两个名字都由用例自己造，因此这两句断的是数据流向，不是产品文案。
   */
  expect(chip!.textContent).toContain(AGENT_NAME);
  expect(chip!.textContent).toContain(RUNTIME_NAME);
  // 运行时档案的内部标识一个字都不许上屏。
  expect(container.textContent).not.toContain(RUNTIME_ID);
});

it('没有召唤那一侧时退到运行时的名字，仍然不摆内部标识', () => {
  const props = dockProps({ summon: summonPort(null) });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 同上。
  const { container } = render(<AppComposerDock {...(props as any)} />);
  const runtime = container.querySelector('[data-external-runtime]');
  expect((runtime as HTMLElement).dataset.externalRuntime).toBe(RUNTIME_NAME);
  expect(container.textContent).not.toContain(RUNTIME_ID);
});

it('档案表里查不到这条绑定时整格不摆，而不是退回内部标识', () => {
  const props = dockProps({
    summon: summonPort(null),
    recipients: {
      options: [{ id: '', label: '内置' }],
      project: '',
      onProjectChange: vi.fn(),
      onOpen: vi.fn(),
      onConfigure: vi.fn(),
    },
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 同上。
  const { container } = render(<AppComposerDock {...(props as any)} />);
  expect(container.querySelector('[data-external-runtime]')).toBeNull();
  expect(container.textContent).not.toContain(RUNTIME_ID);
});

it('工作目录摆短形式，完整路径留在 title 里', () => {
  const props = dockProps({ summon: summonPort({ provider: 'expert-package', id: AGENT_ID }) });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 同上。
  const { container } = render(<AppComposerDock {...(props as any)} />);
  const workdir = container.querySelector('[data-external-workdir]') as HTMLElement;
  expect(workdir.textContent).toBe('~/…/topos-worktrees/batch');
  expect(workdir.title).toBe('/Users/tester/Documents/code/topos-worktrees/batch');
});

it('模型、沙箱档位与工作区这三格在这一档上一个都不摆', () => {
  const props = dockProps({ summon: summonPort({ provider: 'expert-package', id: AGENT_ID }) });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 同上。
  const { container } = render(<AppComposerDock {...(props as any)} />);
  expect(container.querySelector('[data-composer-footer]')).toBeNull();
  expect(screen.queryByLabelText('选择模型')).toBeNull();
});

it('绑定会话保留附件与文件引用输入能力', () => {
  const props = dockProps({ summon: summonPort({ provider: 'expert-package', id: AGENT_ID }) });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 同上。
  const { container } = render(<AppComposerDock {...(props as any)} />);

  expect(container.querySelector('[data-composer-input]')).not.toBeNull();
  expect(container.querySelector('[data-composer-attach]')).not.toBeNull();
});

it('切换绑定会话会销毁上一条会话的草稿与文件芯片', async () => {
  const user = userEvent.setup();
  const first = dockProps({ summon: summonPort({ provider: 'expert-package', id: AGENT_ID }) });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 同上。
  const view = render(<AppComposerDock {...(first as any)} />);
  await user.click(within(view.container).getByLabelText('外部任务指令'));
  await user.keyboard('只属于第一条会话');
  expect(within(view.container).getByLabelText('外部任务指令').textContent).toContain(
    '只属于第一条会话',
  );

  const second = dockProps({
    summon: summonPort({ provider: 'expert-package', id: AGENT_ID }),
    externalBinding: {
      agent: RUNTIME_ID,
      project: '/Users/tester/Documents/code/topos-worktrees/batch',
      sessionId: 's2',
    },
    state: { ...first.state, currentSessionId: 's2' },
    current: { ...first.current, sessionId: 's2' },
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 同上。
  view.rerender(<AppComposerDock {...(second as any)} />);
  await waitFor(() =>
    expect(within(view.container).getByLabelText('外部任务指令').textContent).toBe(''),
  );
});
