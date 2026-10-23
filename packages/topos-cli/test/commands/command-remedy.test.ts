/**
 * 命令能力不可用时，**命令行这一侧说的话**（`topos-windows-runnable` D-W5）。
 *
 * 判定与桌面共用（`@topos/core/deploy` 的 `commandCapabilityOf`），措辞不共用——
 * 命令行要说的是「配这个环境变量」，桌面要说的是「安装包本该带上它」。
 * 判据落在**用户照着它能不能自救**上：那个可操作的名字在不在句子里。
 */
import { describe, expect, it } from 'vitest';

import { WINDOWS_CONFINE_ENV } from '@topos/core/protocol';

import { COMMAND_STILL_AVAILABLE, commandRemedyOf } from '@/commands/runtime';
import { ENV_KEYS } from '@/commands/config';

describe('命令行侧的补救文案', () => {
  it('缺沙箱时点名那个环境变量——用户照着它就能自救', () => {
    expect(commandRemedyOf(['sandbox'], 'win32')).toContain(WINDOWS_CONFINE_ENV);
  });

  it('缺壳时点名的是壳那个变量，不是沙箱那个', () => {
    const said = commandRemedyOf(['shell'], 'win32');

    expect(said).toContain(ENV_KEYS.shell);
    expect(said).not.toContain(WINDOWS_CONFINE_ENV);
  });

  it('两个都缺就两个都说——只说一件，用户配完那件症状一模一样', () => {
    const said = commandRemedyOf(['sandbox', 'shell'], 'win32');

    expect(said).toContain(WINDOWS_CONFINE_ENV);
    expect(said).toContain(ENV_KEYS.shell);
  });

  it('非 Windows 不提那个变量——它是 Windows 专有的', () => {
    expect(commandRemedyOf(['sandbox'], 'darwin')).not.toContain(WINDOWS_CONFINE_ENV);
  });

  /**
   * **守的是那一段在不在，不是它写的是哪几个字**（`control/rules/user-facing-copy.md` 末段
   * 禁止用断言文案来守措辞）。此前这里断的是字面量 `'查找'`——一次正常的措辞改进
   * （「查找」→「检索」，与 `@topos/doctor` 那一侧对齐）就会把它变成一片红，而
   * 那次改动没有让任何用户少读到一件事。判据改挂在导出的那个常量上：措辞随时改得动，
   * 把这一整段删掉（用户只读到一句纯粹的坏消息）才红。
   */
  it('都说清了用户此刻还能做的事——只说坏消息会让人以为整个运行时都废了', () => {
    for (const platform of ['win32', 'darwin']) {
      expect(commandRemedyOf(['sandbox'], platform)).toContain(COMMAND_STILL_AVAILABLE);
    }
  });
});
