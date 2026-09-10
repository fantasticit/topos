import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { ComposerDock } from '@/features/conversation/ui/composer/ComposerDock.js';
import { queuedItemsFrom } from '@/platform/host/contracts/queued-item.js';

it('编辑排队指令时显示并锁定原目录，保存后继续使用该目录', async () => {
  const item = queuedItemsFrom([
    {
      id: 'queued',
      at: 1,
      text: '@agent{codex|Codex} 修改检查逻辑',
      externalProject: 'D:/original',
    },
  ])![0]!;
  const onSend = vi.fn();
  const onProjectChange = vi.fn();
  const onCommitEdit = vi.fn(() => true);
  render(
    <ComposerDock
      thinking={{ value: undefined, onChange: vi.fn() }}
      state={{
        workspaceId: 'workspace',
        currentSessionId: 'parent',
        sandboxMode: 'read-only',
        pendingSkill: '',
        pendingPrompt: item.text,
        composerSendShortcut: 'enter',
        appShortcuts: { stopGeneration: 'Escape' },
      }}
      dispatch={vi.fn()}
      placement="transcript"
      workspaces={[]}
      library={[]}
      models={[]}
      currentModelId={null}
      current={undefined}
      lastError=""
      onSend={onSend}
      onStop={vi.fn()}
      onAnswer={vi.fn()}
      onSelectModel={vi.fn()}
      onSelectWorkspace={vi.fn()}
      onCreateWorkspace={vi.fn()}
      recipients={{
        options: [{ id: 'codex', label: 'Codex' }],
        project: 'D:/another',
        onProjectChange,
        onOpen: vi.fn(),
        onConfigure: vi.fn(),
      }}
      queue={{
        items: [item],
        editing: item,
        onCommitEdit,
        onPromote: vi.fn(),
        onRemove: vi.fn(),
        onRecall: vi.fn(),
        onReorder: vi.fn(),
      }}
    />,
  );
  const directory = await screen.findByRole('button', { name: '选择执行目录' });
  expect(directory.hasAttribute('disabled')).toBe(true);
  await userEvent.click(directory);
  expect(onProjectChange).not.toHaveBeenCalled();
  await userEvent.click(document.querySelector('[data-composer-send="send"]')!);
  await waitFor(() => expect(onCommitEdit).toHaveBeenCalled());
  expect(onProjectChange).toHaveBeenCalledWith('D:/original');
  expect(onSend).not.toHaveBeenCalled();
});
