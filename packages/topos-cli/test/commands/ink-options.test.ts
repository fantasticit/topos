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

  /*
   * **一次性交互靠 ink 的缺省退出，因此这一格必须缺席。**
   *
   * 安装向导的「中途放弃落定成"没有配置"」全靠它：`exitOnCtrlC` 缺席即 ink 缺省 `true`，
   * Ctrl+C 卸载界面 → `waitUntilExit` 落定 → 向导交出 `undefined`。写进 `false` 的话，
   * Ctrl+C 不再卸载、`waitUntilExit` 不落定，**向导永远挂着不返回**。
   *
   * 复审实测过这条缺口：`setup-ui.test.tsx` 那三条用替身接管了 `render`，而替身
   * **只收第一个参数、把选项整个丢掉**——把这一格改成 `false`，全包 1197 条照样全绿。
   * 那几条用例守的其实只有下游那半段。这一条补的是上游那半段。
   */
  it('一次性交互不写 exitOnCtrlC——放弃时要靠 ink 缺省卸载才落定得了', () => {
    expect('exitOnCtrlC' in INK_ONESHOT_RENDER_OPTIONS).toBe(false);
  });
});
