// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { timeZoneLabel } from '@/surface/ui/time-zone-label.js';
import { AutomationEditorPage } from '@/surface/ui/AutomationEditorPage.js';
import {
  emptyAutomationDraft,
  type AutomationTaskFields,
} from '@/surface/model/automation-draft.js';
afterEach(cleanup);
it('调度选项改变真实草稿，保存失败保留正文和引用后可重试', async () => {
  const submit = vi
    .fn<(fields: AutomationTaskFields) => Promise<AutomationTaskFields | null>>()
    .mockResolvedValueOnce(null)
    .mockImplementation(async (fields) => fields);
  const close = vi.fn();
  function Fixture() {
    const [draft, onChange] = useState({
      ...emptyAutomationDraft('UTC'),
      name: '资料核对',
      prompt: '核对资料来源 @reference{source}',
    });
    return (
      <AutomationEditorPage
        editing={{
          taskId: 'editing-fixture',
          draft,
          onChange,
          existing: false,
          saved: false,
          onClose: close,
          onSubmit: submit,
        }}
        onClosed={vi.fn()}
        error=""
        context={{
          models: [
            {
              id: 'configured',
              channelId: 'local',
              displayName: '本机模型',
              channelDisplayName: '本机连接',
              remoteModelId: 'local-model',
              purpose: 'chat',
              inputModalities: ['text'],
              outputModalities: ['text'],
              defaults: { purpose: 'chat' },
              references: [],
            },
          ],
          skills: [],
          summons: [],
          workspaces: [],
          onConfigureModel: vi.fn(),
          onManageSkills: vi.fn(),
        }}
      />
    );
  }
  render(<Fixture />);
  fireEvent.click(screen.getByRole('radio', { name: '按间隔' }));
  fireEvent.click(screen.getByRole('button', { name: '创建自动化' }));
  await screen.findByRole('alert');
  expect(close).not.toHaveBeenCalled();
  await waitFor(() => {
    fireEvent.click(screen.getByRole('button', { name: '创建自动化' }));
    expect(submit).toHaveBeenCalledTimes(2);
  });
  expect(submit.mock.calls[1]?.[0]).toMatchObject({
    prompt: '核对资料来源 @reference{source}',
    trigger: { kind: 'interval' },
    timeZone: 'UTC',
  });
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
});

it('缺少模型时保留编辑器并调用配置入口，不提交任务', () => {
  const configure = vi.fn();
  const submit = vi.fn();
  render(
    <AutomationEditorPage
      editing={{
        taskId: 'editing-fixture',
        draft: { ...emptyAutomationDraft('UTC'), name: '任务', prompt: '整理资料' },
        existing: false,
        saved: false,
        onChange: vi.fn(),
        onClose: vi.fn(),
        onSubmit: submit,
      }}
      onClosed={vi.fn()}
      error=""
      context={{
        models: [],
        skills: [],
        summons: [],
        workspaces: [],
        onConfigureModel: configure,
        onManageSkills: vi.fn(),
      }}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: '创建自动化' }));
  expect(submit).not.toHaveBeenCalled();
  fireEvent.click(within(screen.getByRole('status')).getByRole('button'));
  expect(configure).toHaveBeenCalledOnce();
});

it('无模型时从执行方式切换本机脚本，保存真实脚本字段而不要求模型', async () => {
  const submit = vi.fn(async (fields: AutomationTaskFields) => fields);
  const close = vi.fn();
  function Fixture() {
    const [draft, onChange] = useState({
      ...emptyAutomationDraft('UTC'),
      name: '本机校验',
      prompt: '校验工作区',
      workspaceId: 'w',
    });
    return (
      <AutomationEditorPage
        editing={{
          taskId: 'editing-fixture',
          draft,
          onChange,
          existing: false,
          saved: false,
          onClose: close,
          onSubmit: submit,
        }}
        onClosed={vi.fn()}
        error=""
        context={{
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
  render(<Fixture />);
  fireEvent.click(screen.getByRole('radio', { name: '本机脚本' }));
  fireEvent.click(screen.getByRole('radio', { name: '每周' }));
  const zone = screen.getByRole('combobox', { name: '时区' });
  fireEvent.keyDown(zone, { key: 'ArrowDown', code: 'ArrowDown' });
  fireEvent.change(zone, { target: { value: timeZoneLabel('Asia/Tokyo') } });
  fireEvent.click(await screen.findByTitle(timeZoneLabel('Asia/Tokyo')));
  fireEvent.change(screen.getByRole('textbox', { name: '脚本文件' }), {
    target: { value: 'scripts/check.sh' },
  });
  fireEvent.change(screen.getByRole('textbox', { name: '脚本参数' }), {
    target: { value: 'two words\n--verify' },
  });
  const time = screen.getByRole('textbox', { name: '执行时刻' });
  fireEvent.change(time, { target: { value: '17:45' } });
  fireEvent.keyDown(time, { key: 'Enter', code: 'Enter' });
  fireEvent.blur(time);
  fireEvent.click(screen.getByRole('button', { name: '创建自动化' }));
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(submit).toHaveBeenCalledOnce();
  expect(submit.mock.calls[0]?.[0]).toMatchObject({
    workspaceId: 'w',
    trigger: {
      kind: 'calendar',
      cadence: { unit: 'weekly', weekday: 1 },
      at: { hour: 17, minute: 45 },
    },
    timeZone: 'Asia/Tokyo',
    execution: {
      kind: 'script',
      script: {
        runtime: 'sh',
        path: 'scripts/check.sh',
        args: ['two words', '--verify'],
      },
    },
  });
});
