// @vitest-environment jsdom
import { useState } from 'react';
import { emptyAutomationDraft } from '@/surface/model/automation-draft.js';
import { AUTOMATION_TEMPLATES } from '@/surface/model/automation-templates.js';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AutomationPane } from '@/surface/ui/AutomationPane.js';
import type { AutomationPort } from '@/surface/application/use-automation.js';

afterEach(cleanup);
it('锁屏偏好保存期间禁止重复提交，失败保留已确认值', async () => {
  let reject: (cause: Error) => void = () => undefined;
  const write = vi.fn(
    () =>
      new Promise<void>((_, fail) => {
        reject = fail;
      }),
  );
  render(<AutomationPane view="settings" keepAwake={{ enabled: false, onChange: write }} />);
  const toggle = await screen.findByRole('switch');
  fireEvent.click(toggle);
  expect(toggle).toHaveProperty('disabled', true);
  fireEvent.click(toggle);
  expect(write).toHaveBeenCalledOnce();
  await act(async () => reject(new Error('offline')));
  await screen.findByRole('alert');
  await waitFor(() => expect(toggle).toHaveProperty('disabled', false));
  expect(toggle.getAttribute('aria-checked')).toBe('false');
});
const task = {
  taskId: 'one',
  name: '资料整理',
  enabled: true,
  timeZone: 'UTC',
  trigger: { kind: 'interval', every: 1, unit: 'hours' },
  nextRun: { state: 'unknown' },
  approvedMode: 'read-only',
} as const;
it('按归属选择任务不改变宿主数据，编辑仍使用原任务身份', () => {
  const edit = vi.fn();
  const port: AutomationPort = {
    service: { state: 'running', detail: '' },
    tasks: [task, { ...task, taskId: 'two', workspaceId: 'second' }],
    runs: [],
    error: '',
    onEdit: edit,
  };
  const { container } = render(<AutomationPane automation={port} />);
  fireEvent.click(container.querySelector('[data-automation-task="two"]')!);
  fireEvent.click(container.querySelector('[data-automation-edit="two"]')!);
  expect(edit).toHaveBeenCalledWith('two');
  expect(port.tasks).toHaveLength(2);
});
it('后台不可用不能立即运行，恢复后调用真实运行端口', () => {
  const run = vi.fn();
  const port: AutomationPort = {
    service: { state: 'stopped', detail: '' },
    tasks: [task],
    runs: [],
    error: '',
    onRunNow: run,
  };
  const { container, rerender } = render(<AutomationPane automation={port} />);
  const button = () => container.querySelector<HTMLButtonElement>('[data-automation-run="one"]')!;
  expect(button().disabled).toBe(true);
  fireEvent.click(button());
  expect(run).not.toHaveBeenCalled();
  rerender(<AutomationPane automation={{ ...port, service: { state: 'running', detail: '' } }} />);
  fireEvent.click(button());
  expect(run).toHaveBeenCalledWith('one');
});

it('运行记录的任务入口把当时的工作区与会话交给公开导航端口', async () => {
  const target = { workspaceId: 'original-workspace', sessionId: 'recorded-session' };
  const open = vi.fn().mockResolvedValue(undefined);
  render(
    <AutomationPane
      onOpenRun={open}
      editor={{
        workspaces: [],
        models: [],
        skills: [],
        summons: [],
        onConfigureModel: vi.fn(),
        onManageSkills: vi.fn(),
      }}
      automation={{
        service: { state: 'running', detail: '' },
        tasks: [task],
        error: '',
        runs: [
          {
            taskId: task.taskId,
            taskName: task.name,
            windowKey: 'recorded',
            at: 1,
            status: 'succeeded',
            target,
          },
        ],
      }}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: '打开任务' }));
  await waitFor(() => expect(open).toHaveBeenCalledWith(target));
});

it('运行记录只给 Webhook 触发的那一次标出来源', () => {
  const { container } = render(
    <AutomationPane
      automation={{
        service: { state: 'running', detail: '' },
        tasks: [task],
        error: '',
        runs: [
          {
            taskId: task.taskId,
            taskName: task.name,
            windowKey: `webhook:${task.taskId}:2:00000000-0000-4000-8000-000000000002`,
            at: 2,
            status: 'claimed',
          },
          {
            taskId: task.taskId,
            taskName: task.name,
            windowKey: `manual:${task.taskId}:1:00000000-0000-4000-8000-000000000001`,
            at: 1,
            status: 'succeeded',
          },
        ],
      }}
    />,
  );
  const rows = [...container.querySelectorAll('[data-automation-run-status]')];
  expect(rows).toHaveLength(2);
  expect(rows[0]!.querySelector('[data-automation-run-source="webhook"]')).not.toBeNull();
  expect(rows[1]!.querySelector('[data-automation-run-source]')).toBeNull();
});

it.each([false, true])('列表有无任务（%s）当前可用的创建入口调用创建端口', (populated) => {
  const create = vi.fn();
  const { container } = render(
    <AutomationPane
      editor={{
        workspaces: [],
        models: [],
        skills: [],
        summons: [],
        onConfigureModel: vi.fn(),
        onManageSkills: vi.fn(),
      }}
      automation={{
        service: { state: 'running', detail: '' },
        tasks: populated ? [task] : [],
        runs: [],
        error: '',
        onNew: create,
      }}
    />,
  );
  const action = container.querySelector('[data-automation-new]');
  expect(action).not.toBeNull();
  fireEvent.click(action!);
  expect(create).toHaveBeenCalledOnce();
});

it('创建端口缺席时仍可打开说明对话框，重新检查调用读取端口', async () => {
  const refresh = vi.fn();
  const { container } = render(
    <AutomationPane
      automation={{
        service: { state: 'stopped', detail: '' },
        tasks: [],
        runs: [],
        error: '',
        onRefresh: refresh,
      }}
    />,
  );
  const button = container.querySelector<HTMLButtonElement>('[data-automation-new]')!;
  expect(button.disabled).toBe(false);
  fireEvent.click(button);
  fireEvent.click(await screen.findByRole('button', { name: '返回列表' }));
  expect(refresh).toHaveBeenCalledOnce();
});

it('页头搜索仅筛选显示，不改变任务身份或触发运行', () => {
  const run = vi.fn();
  const port: AutomationPort = {
    service: { state: 'running', detail: '' },
    tasks: [task, { ...task, taskId: 'two', name: '检索目标' }],
    runs: [],
    error: '',
    onRunNow: run,
  };
  const { container } = render(<AutomationPane automation={port} />);
  const trigger = screen.getByRole('button', { name: '搜索自动化' });
  expect(trigger.closest('header')).not.toBeNull();
  fireEvent.click(trigger);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '检索目标' } });
  expect(container.querySelector('[data-automation-task="one"]')).toBeNull();
  expect(container.querySelector('[data-automation-task="two"]')).not.toBeNull();
  expect(port.tasks).toHaveLength(2);
  expect(run).not.toHaveBeenCalled();
  fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Escape' });
  expect(container.querySelector('[data-automation-task="one"]')).not.toBeNull();
});

it('模板页搜索真实模板，选择后经新建端口预填且不保存或运行', () => {
  const create = vi.fn();
  const run = vi.fn();
  const { container } = render(
    <AutomationPane
      automation={{
        service: { state: 'running', detail: '' },
        tasks: [],
        runs: [],
        error: '',
        onNew: create,
        onRunNow: run,
      }}
      editor={{
        workspaces: [],
        models: [],
        skills: [],
        summons: [],
        onConfigureModel: vi.fn(),
        onManageSkills: vi.fn(),
      }}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: /模\s*板/ }));
  const selected = AUTOMATION_TEMPLATES[0]!;
  fireEvent.change(screen.getByRole('searchbox', { name: '搜索任务模板' }), {
    target: { value: selected.name },
  });
  const cards = container.querySelectorAll('[data-automation-template]');
  expect(cards.length).toBe(1);
  fireEvent.click(cards[0]!);
  expect(create).toHaveBeenCalledWith(selected.draft);
  expect(run).not.toHaveBeenCalled();
  expect(container.querySelector('[data-automation-template]')).toBeNull();
});

it('已有新建草稿返回模板页后仍保留，选择模板清除脚本执行并保留工作区', () => {
  const change = vi.fn();
  const close = vi.fn();
  const draft = {
    ...emptyAutomationDraft('UTC'),
    workspaceId: 'workspace-kept',
    modelProfileId: 'model-kept',
    execution: {
      kind: 'script' as const,
      script: { runtime: 'sh' as const, path: '/tmp/task.sh', args: [], timeoutMs: 5000 },
    },
  };
  const { container } = render(
    <AutomationPane
      automation={{
        service: { state: 'running', detail: '' },
        tasks: [],
        runs: [],
        error: '',
        editing: {
          taskId: 'editing-fixture',
          draft,
          existing: false,
          saved: false,
          onChange: change,
          onClose: close,
          onSubmit: vi.fn(),
        },
      }}
      editor={{
        workspaces: [],
        models: [],
        skills: [],
        summons: [],
        onConfigureModel: vi.fn(),
        onManageSkills: vi.fn(),
      }}
    />,
  );
  fireEvent.click(document.querySelector('[data-automation-template-link]')!);
  fireEvent.click(screen.getByRole('button', { name: '返回自动化' }));
  expect(change).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  fireEvent.click(document.querySelector('[data-automation-template-link]')!);
  fireEvent.click(container.querySelector('[data-automation-template]')!);
  expect(change).toHaveBeenCalledWith(
    expect.objectContaining({
      ...AUTOMATION_TEMPLATES[0]!.draft,
      workspaceId: draft.workspaceId,
      modelProfileId: draft.modelProfileId,
      execution: undefined,
      binding: undefined,
    }),
  );
});
it('删除入口在详情顶部操作行，确认后才调用删除端口，取消不删除', async () => {
  const remove = vi.fn();
  const port: AutomationPort = {
    service: { state: 'running', detail: '' },
    tasks: [task],
    runs: Array.from({ length: 40 }, (_, index) => ({
      runId: `run-${index}`,
      windowKey: `run-${index}`,
      taskId: 'one',
      status: 'failed',
      startedAt: index,
    })) as unknown as AutomationPort['runs'],
    error: '',
    onDelete: remove,
  };
  const { container } = render(<AutomationPane automation={port} />);
  const entry = container.querySelector(
    '[data-automation-detail="one"] > header [data-automation-delete="one"]',
  );
  expect(entry).not.toBeNull();
  expect(container.querySelectorAll('[data-automation-delete]')).toHaveLength(1);
  fireEvent.click(entry!);
  // antd 会在两字按钮文字中间插空格，按钮名用宽松匹配，并限定在确认框内查找。
  fireEvent.click(
    within(await screen.findByRole('dialog')).getByRole('button', { name: /取\s*消/ }),
  );
  expect(remove).not.toHaveBeenCalled();
  fireEvent.click(entry!);
  fireEvent.click(
    within(await screen.findByRole('dialog')).getByRole('button', { name: /删\s*除/ }),
  );
  await waitFor(() => expect(remove).toHaveBeenCalledWith('one'));
});

it('带筛选创建成功后定位真实新记录，取消路径不改变列表状态', async () => {
  const seed = {
    ...emptyAutomationDraft('UTC'),
    name: '新增校验',
    prompt: '校验文件',
    workspaceId: 'w',
    execution: {
      kind: 'script' as const,
      script: { runtime: 'sh' as const, path: 'verify.sh', args: [], timeoutMs: 1000 },
    },
  };
  function Fixture() {
    const [tasks, setTasks] = useState<AutomationPort['tasks']>([task]);
    const [open, setOpen] = useState(false);
    const [draft, setDraft] = useState<ReturnType<typeof emptyAutomationDraft>>(seed);
    const port: AutomationPort = {
      service: { state: 'running', detail: '' },
      tasks,
      runs: [],
      error: '',
      onNew: () => setOpen(true),
      ...(open
        ? {
            editing: {
              taskId: 'created',
              draft,
              existing: false,
              saved: false,
              onChange: setDraft,
              onClose: () => setOpen(false),
              onSubmit: async (fields) => {
                setTasks((current) => [
                  ...current,
                  { ...task, taskId: 'created', name: fields.name, prompt: fields.prompt },
                ]);
                return fields;
              },
            },
          }
        : {}),
    };
    return (
      <AutomationPane
        automation={port}
        editor={{
          models: [],
          skills: [],
          summons: [],
          workspaces: [],
          onConfigureModel: vi.fn(),
          onManageSkills: vi.fn(),
        }}
      />
    );
  }
  const { container } = render(<Fixture />);
  fireEvent.click(screen.getByRole('button', { name: '搜索自动化' }));
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: task.name } });
  fireEvent.click(container.querySelector('[data-automation-new]')!);
  fireEvent.click(screen.getByRole('button', { name: /取\s*消/ }));
  expect(screen.getByRole('searchbox')).toHaveProperty('value', task.name);
  fireEvent.click(container.querySelector('[data-automation-new]')!);
  fireEvent.click(screen.getByRole('button', { name: '创建自动化' }));
  await waitFor(() =>
    expect(container.querySelector('[data-automation-task="created"]')).not.toBeNull(),
  );
  const created = container.querySelector('[data-automation-task="created"]');
  expect(created?.getAttribute('aria-pressed')).toBe('true');
  await waitFor(() => expect(document.activeElement).toBe(created));
});
