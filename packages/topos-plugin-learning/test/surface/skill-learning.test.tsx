// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { SkillLearning } from '@/surface/skill-learning.js';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
it('应用前必须取得并确认完整审阅，冲突后撤销确认', async () => {
  const callControl = vi.fn(async (method: string) => {
    if (method === 'learning.list') {
      return [];
    }
    if (method === 'learning.start') {
      return { id: 'proposal' };
    }
    if (method === 'learning.preview') {
      return { changes: [], removed: [] };
    }
    if (method === 'learning.apply') {
      throw new Error('conflict');
    }
    return { id: 'proposal', revision: 2, value: { state: 'awaiting-review', source: '来源' } };
  });
  render(
    <SkillLearning
      client={{ callControl } as unknown as PluginSurfaceClient}
      workspaceId="workspace"
      workspaceName="研发"
      sessionId="task"
    />,
  );
  fireEvent.change(screen.getByRole('textbox', { name: '技能来源资料' }), {
    target: { value: '来源' },
  });
  fireEvent.click(screen.getByRole('button', { name: '生成技能提案' }));
  fireEvent.click(await screen.findByRole('button', { name: '审阅完整差异' }));
  const check = await screen.findByRole('checkbox');
  expect(screen.getByRole('button', { name: '应用提案' })).toHaveProperty('disabled', true);
  fireEvent.click(check);
  fireEvent.click(screen.getByRole('button', { name: '应用提案' }));
  await waitFor(() => expect(screen.queryByRole('checkbox')).toBeNull());
  expect(callControl.mock.calls.filter(([m]) => m === 'learning.apply')).toHaveLength(1);
});
