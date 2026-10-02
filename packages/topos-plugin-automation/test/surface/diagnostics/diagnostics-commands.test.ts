import { describe, expect, it, vi } from 'vitest';

import {
  exportDiagnostics,
  loadDiagnosticsTargets,
  revealDiagnostics,
} from '@/surface/diagnostics/data/diagnostics-commands.js';

describe('独立诊断界面的插件控制通道', () => {
  it('清单、导出与揭示全部走 Automation 自有 control', async () => {
    const callControl = vi.fn(async (method: string) => {
      if (method === 'automation.diagnostics.targets') {
        return { tasks: [], sessions: [], unreadableWorkspaces: [] };
      }
      if (method === 'automation.diagnostics.export') {
        return {
          path: '/diagnostics/one.json',
          taskCount: 1,
          runCount: 2,
          sessionCount: 3,
          bytes: 4,
        };
      }
      return { path: '/diagnostics' };
    });
    const port = { callControl };

    await loadDiagnosticsTargets(port);
    await exportDiagnostics(port, { taskIds: ['one'], sessionIds: [] });
    await revealDiagnostics(port);

    expect(callControl.mock.calls).toEqual([
      ['automation.diagnostics.targets', {}],
      ['automation.diagnostics.export', { taskIds: ['one'], sessionIds: [] }],
      ['automation.diagnostics.reveal-export', {}],
    ]);
  });
});
