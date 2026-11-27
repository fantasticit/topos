// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AutomationLocalConfiguration } from '@/surface/ui/AutomationLocalConfiguration.js';
import { AutomationExecutionRecord } from '@/surface/ui/AutomationExecutionRecord.js';
import { AutomationExecutionFields } from '@/surface/ui/AutomationExecutionFields.js';
import { emptyAutomationDraft } from '@/surface/model/automation-draft.js';
import { useState } from 'react';

afterEach(cleanup);
it('事件草稿使用已读修订提交，失败保留输入，保存期间禁止重复提交', async () => {
  let reject: (reason: Error) => void = () => undefined;
  const call = vi.fn(async (method: string) => {
    if (method === 'automation.template.list') {
      return [];
    }
    if (method === 'automation.webhook-draft.read') {
      return {
        state: 'unconnected',
        document: { revision: 4, value: { value: { events: ['push'] } } },
      };
    }
    return new Promise((_, fail) => {
      reject = fail;
    });
  });
  render(
    <AutomationLocalConfiguration
      bridge={{ call }}
      workspaces={[{ id: 'project', name: '产品研发' }]}
      tasks={[]}
      onRefresh={() => undefined}
    />,
  );
  fireEvent.click(screen.getByText('外部事件'));
  const input = screen.getByRole('textbox', { name: '事件名称' });
  await waitFor(() => expect(input).toHaveProperty('value', 'push'));
  fireEvent.change(input, { target: { value: 'release\nbuild' } });
  const save = screen.getByRole('button', { name: '保存筛选草稿' });
  fireEvent.click(save);
  fireEvent.click(save);
  expect(
    call.mock.calls.filter(([method]) => method === 'automation.webhook-draft.save'),
  ).toHaveLength(1);
  expect(call).toHaveBeenLastCalledWith('automation.webhook-draft.save', {
    workspaceId: 'project',
    id: 'default',
    expectedRevision: 4,
    enabled: false,
    events: ['release', 'build'],
  });
  await act(async () => reject(new Error('conflict')));
  await screen.findByRole('alert');
  expect(input).toHaveProperty('value', 'release\nbuild');
  expect(save).toHaveProperty('disabled', false);
});
it('取消脚本等待真实回执并重新读取，不重复提交运行', async () => {
  let done: () => void = () => undefined;
  let cancelled = false;
  const call = vi.fn(async (method: string) => {
    if (method === 'automation.execution.cancel') {
      await new Promise<void>((resolve) => {
        done = resolve;
      });
      cancelled = true;
      return { requested: true };
    }
    return {
      value: {
        state: cancelled ? 'cancelled' : 'running',
        output: '',
        taskId: 'task',
        windowKey: 'window',
      },
    };
  });
  render(<AutomationExecutionRecord bridge={{ call }} taskId="task" windowKey="window" />);
  const cancel = await screen.findByRole('button', { name: '取消此自动化的脚本运行' });
  fireEvent.click(cancel);
  fireEvent.click(cancel);
  expect(call).toHaveBeenCalledWith('automation.execution.cancel', { taskId: 'task' });
  expect(call.mock.calls.filter(([method]) => method.endsWith('.cancel'))).toHaveLength(1);
  expect(cancel).toHaveProperty('disabled', true);
  await act(async () => done());
  await waitFor(() =>
    expect(screen.queryByRole('button', { name: '取消此自动化的脚本运行' })).toBeNull(),
  );
  expect(call.mock.calls.filter(([method]) => method.endsWith('.read'))).toHaveLength(2);
});
it('脚本参数按行形成数组，不按空格拆分或执行', () => {
  const captured = vi.fn();
  function Editor() {
    const [value, setValue] = useState({
      ...emptyAutomationDraft('UTC'),
      execution: {
        kind: 'script' as const,
        script: { runtime: 'sh' as const, path: '', args: [] as string[], timeoutMs: 1000 },
      },
    });
    return (
      <AutomationExecutionFields
        value={value}
        patch={(patch) => {
          captured(patch);
          setValue({ ...value, ...patch } as typeof value);
        }}
      />
    );
  }
  render(<Editor />);
  fireEvent.change(screen.getByRole('textbox', { name: '脚本参数' }), {
    target: { value: 'two words\n--check' },
  });
  expect(captured).toHaveBeenLastCalledWith({
    execution: {
      kind: 'script',
      script: { runtime: 'sh', path: '', args: ['two words', '--check'], timeoutMs: 1000 },
    },
  });
});

it('模板实例化使用已读修订和新标识，回执成功后刷新真实列表', async () => {
  const refresh = vi.fn();
  const call = vi.fn(async (method: string) => {
    if (method === 'automation.template.list') {
      return [
        {
          document: {
            id: 'template-saved',
            revision: 7,
            value: { value: { name: '项目检查模板' } },
          },
        },
      ];
    }
    if (method === 'automation.webhook-draft.read') {
      return { state: 'unconnected', document: null };
    }
    return { task: { enabled: false } };
  });
  render(
    <AutomationLocalConfiguration
      bridge={{ call }}
      workspaces={[{ id: 'project', name: '产品研发' }]}
      tasks={[]}
      onRefresh={refresh}
    />,
  );
  const create = await screen.findByRole('button', { name: '创建自动化' });
  await waitFor(() => expect(create).toHaveProperty('disabled', false));
  fireEvent.click(create);
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  expect(call).toHaveBeenLastCalledWith('automation.template.instantiate', {
    workspaceId: 'project',
    id: 'saved',
    expectedRevision: 7,
    taskId: expect.stringMatching(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/),
  });
});
