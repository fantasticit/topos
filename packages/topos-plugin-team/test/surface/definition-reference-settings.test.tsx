// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DefinitionReferenceSettings } from '@/surface/DefinitionReferenceSettings.js';
import { createCollaborationService } from '@/surface/service.js';

afterEach(cleanup);
it('移除引用传递所属定义与已读版本，失败后保留确认框', async () => {
  const call = vi.fn(async (method: string) => {
    if (method === 'team.references.read') {
      return {
        version: 1,
        definitionId: 'd',
        revision: 7,
        references: [{ referenceId: 'r', displayName: '固定技能', version: null }],
      };
    }
    throw new Error('冲突');
  });
  render(
    <DefinitionReferenceSettings
      service={createCollaborationService({ call })}
      workspaceId="w"
      definitionId="d"
    />,
  );
  fireEvent.click(await screen.findByRole('button', { name: '移除引用' }));
  fireEvent.click(screen.getByRole('button', { name: /移\s*除$/ }));
  await screen.findByRole('alert');
  expect(call).toHaveBeenLastCalledWith('team.references.remove', {
    workspaceId: 'w',
    definitionId: 'd',
    referenceId: 'r',
    expectedRevision: 7,
  });
  expect(screen.getByRole('dialog')).not.toBeNull();
  await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
});
