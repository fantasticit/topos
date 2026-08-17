/**
 * 命令能力不可用时，**命令行这一侧说的话**（`topos-windows-runnable` D-W5）。
 *
 * 判定与桌面共用（`@topos/core/deploy` 的 `commandCapabilityOf`），措辞不共用——
 * 命令行要说的是「配这个环境变量」，桌面要说的是「安装包本该带上它」。
 * 判据落在**用户照着它能不能自救**上：那个可操作的名字在不在句子里。
 */
import { describe, expect, it } from 'vitest';

import { WINDOWS_CONFINE_ENV } from '@topos/core/protocol';

import { commandRemedyOf } from '@/commands/runtime';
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

  it('都说清了「读写与查找不受影响」——那是用户此刻还能做的事', () => {
    for (const platform of ['win32', 'darwin']) {
      expect(commandRemedyOf(['sandbox'], platform)).toContain('查找');
    }
  });
});
