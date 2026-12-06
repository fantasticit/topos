import type { PluginRegistrar } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import plugin from '@/plugin.js';

describe('定时任务插件入口', () => {
  it('注册工具、提示词、控制方法、界面、后台服务与命令行命令', async () => {
    const register = vi.fn();
    await plugin.activate({ register } as unknown as PluginRegistrar);
    expect(register).toHaveBeenCalledWith(
      'surface',
      'automation-settings',
      expect.objectContaining({
        entry: 'dist/surface-app/settings-embedded.js',
        export: 'mountPluginSurface',
      }),
    );
    expect(register.mock.calls.map((call) => call.slice(0, 2))).toEqual([
      ['tool', 'automation_create'],
      ['tool', 'automation_list'],
      ['tool', 'automation_update'],
      ['tool', 'automation_delete'],
      ['prompt', 'automation'],
      ['control', 'automation.template.list'],
      ['control', 'automation.template.save'],
      ['control', 'automation.template.instantiate'],
      ['control', 'automation.webhook-draft.read'],
      ['control', 'automation.webhook-draft.save'],
      ['control', 'automation.webhook.read'],
      ['control', 'automation.webhook.secret'],
      ['control', 'automation.webhook.reset-secret'],
      ['control', 'automation.webhook.settings.save'],
      ['control', 'automation.failure-notices.list'],
      ['control', 'automation.failure-notices.ack'],
      ['control', 'automation.execution.read'],
      ['control', 'automation.execution.cancel'],
      ['control', 'automation.list'],
      ['control', 'automation.read'],
      ['control', 'automation.save'],
      ['control', 'automation.delete'],
      ['control', 'automation.runs'],
      ['control', 'automation.run'],
      ['control', 'automation.diagnostics.targets'],
      ['control', 'automation.diagnostics.export'],
      ['control', 'automation.diagnostics.reveal-export'],
      ['surface', 'automation'],
      ['surface', 'automation-diagnostics'],
      ['surface', 'automation-settings'],
      ['surface', 'automation-failure-notices'],
      ['background-service', 'automation-scheduler'],
      ['cli-command', 'automation'],
    ]);
  });
});
