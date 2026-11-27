// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AgentEditorView } from '@/surface/AgentEditor.js';
import type { CollaborationService } from '@/surface/model.js';

afterEach(cleanup);
it('保存失败保留角色指令，内置运行时不保存独立模型覆盖', async () => {
  const saveAgent = vi
    .fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue(undefined);
  const close = vi.fn();
  const saved = vi.fn();
  render(
    <AgentEditorView
      service={{ saveAgent } as unknown as CollaborationService}
      workspaceId="w"
      workspaceName="资料"
      profiles={[]}
      onDone={close}
      onSaved={saved}
    />,
  );
  fireEvent.change(screen.getByLabelText('显示名称'), { target: { value: '资料助手' } });
  fireEvent.change(screen.getByLabelText('主要职责'), { target: { value: '核对资料' } });
  const instructions = screen.getByLabelText('工作指令');
  fireEvent.change(instructions, { target: { value: '核对来源后提交结果' } });
  fireEvent.click(screen.getByRole('button', { name: '保存智能体' }));
  await waitFor(() => expect(saveAgent).toHaveBeenCalledOnce());
  await screen.findAllByRole('alert');
  expect(instructions).toHaveProperty('value', '核对来源后提交结果');
  expect(close).not.toHaveBeenCalled();
  await waitFor(() => {
    fireEvent.click(screen.getByRole('button', { name: '保存智能体' }));
    expect(saveAgent).toHaveBeenCalledTimes(2);
  });
  expect(saveAgent.mock.calls[1]?.[0]).toBe('w');
  expect(saveAgent.mock.calls[1]?.[1]).toMatchObject({
    displayName: '资料助手',
    instructions: '核对来源后提交结果',
    writable: false,
  });
  expect(saveAgent.mock.calls[1]?.[1]).not.toHaveProperty('model');
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(saved).toHaveBeenCalledOnce();
});
