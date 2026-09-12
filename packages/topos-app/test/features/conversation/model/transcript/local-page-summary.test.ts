/**
 * **被接管的那次打开，过程里那一行说的是人话，不是原始命令**
 * （`topos-preview-open-url` D4，spec 场景 2）。
 *
 * 那条命令根本没有执行——把 `open http://127.0.0.1:56417/?doc=…` 原样摆在过程里，
 * 说的是一件没发生的事。判据读的是 `@topos/core/protocol` 的 `localPageOpen`，
 * 与宿主决定"拦不拦"读的是同一个函数：两处各写一遍的话，迟早出现"这一行说已经在预览区
 * 打开了，而命令其实执行了、浏览器也弹出来了"。
 */
import { describe, expect, it } from 'vitest';

import { toolSummaryOf } from '@/features/conversation/model/transcript/tool-input.js';

describe('命令行的摘要', () => {
  it('去开本机网页的那一条说成人话，并带着地址', () => {
    const summary = toolSummaryOf('Bash', { command: 'open http://127.0.0.1:56417/?doc=demo' });

    expect(summary).toContain('127.0.0.1:56417');
    expect(summary).not.toContain('open http');
  });

  it('PowerShell 那一条同样', () => {
    const summary = toolSummaryOf('PowerShell', {
      command: 'Start-Process http://localhost:3000/',
    });

    expect(summary).toContain('localhost:3000');
    expect(summary).not.toContain('Start-Process');
  });

  /** 没被接管的命令**原样显示**——那是既有行为，这次改动不碰它。 */
  it('别的命令照旧显示原始命令', () => {
    for (const command of [
      'git status',
      'open https://notlocalhost/',
      'open http://127.0.0.1:56417/ && echo done',
      'curl http://127.0.0.1:56417/',
    ]) {
      expect(toolSummaryOf('Bash', { command })).toBe(command);
    }
  });
});
