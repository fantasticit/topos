/**
 * ink 挂载选项：交互 TUI 把滚动交给终端，不开备用屏。
 */
import { describe, expect, it } from 'vitest';

import { INK_ONESHOT_RENDER_OPTIONS, INK_REPL_RENDER_OPTIONS } from '@/commands/ink-options.js';

describe('ink 挂载选项', () => {
  it('持续会话与一次性交互都不进备用屏——回翻靠终端 scrollback', () => {
    expect('alternateScreen' in INK_REPL_RENDER_OPTIONS).toBe(false);
    expect('alternateScreen' in INK_ONESHOT_RENDER_OPTIONS).toBe(false);
  });

  it('持续会话自行处理 Ctrl+C（不交给 ink 默认退出）', () => {
    expect(INK_REPL_RENDER_OPTIONS.exitOnCtrlC).toBe(false);
  });
});
