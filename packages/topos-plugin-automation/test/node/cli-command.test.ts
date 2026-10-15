import { describe, expect, it } from 'vitest';

import { parseAutomationCommand } from '@/node/cli-command.js';

describe('定时任务命令参数', () => {
  it('五个动作由插件自己解析', () => {
    expect(parseAutomationCommand(['list'])).toEqual({ input: { action: 'list' } });
    for (const action of ['show', 'rm', 'enable', 'disable'] as const) {
      expect(parseAutomationCommand([action, 'daily'])).toEqual({
        input: { action, taskId: 'daily' },
      });
    }
  });

  it('缺动作、缺标识与多余参数均由插件拒绝', () => {
    expect(parseAutomationCommand([])).toHaveProperty('error');
    expect(parseAutomationCommand(['show'])).toHaveProperty('error');
    expect(parseAutomationCommand(['list', 'extra'])).toHaveProperty('error');
  });

  it('新建动作给出模型命令这一条真实出路', () => {
    const parsed = parseAutomationCommand(['add']);
    expect(parsed).toHaveProperty('error');
    expect('error' in parsed ? parsed.error : '').toContain('topos run');
  });
});
