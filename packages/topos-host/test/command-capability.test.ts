/**
 * **跑命令这件事，这台机器上到底行不行**——以及不行的时候说什么
 * （`topos-windows-runnable` D-W5）。
 *
 * 两个前提各自都足以让命令类工具变成一条死路，而它们的补救完全不同：
 * 沙箱缺的是启动器，壳缺的是壳。以前两者都表现为「第一次调 Bash 整轮终止」，
 * 屏幕上那句话只提沙箱——用户照着配完启动器，症状一模一样。
 */
import { describe, expect, it } from 'vitest';

import { AGENT_SHELL_ENV } from '@topos/core/deploy';
import { WINDOWS_CONFINE_ENV } from '@topos/core/protocol';

import { commandCapabilityOf } from '@/command-capability.js';

describe('命令能力判定', () => {
  it('两个前提都满足才装 Bash', () => {
    const able = commandCapabilityOf({ platform: 'win32', sandboxUsable: true, shellFound: true });

    expect(able.enabled).toBe(true);
    expect(able.notice).toBeUndefined();
  });

  it('沙箱不可用：不装，且说得出要配哪个变量', () => {
    const able = commandCapabilityOf({ platform: 'win32', sandboxUsable: false, shellFound: true });

    expect(able.enabled).toBe(false);
    expect(able.notice).toContain(WINDOWS_CONFINE_ENV);
  });

  it('壳没解析到：不装，且说的是壳而不是沙箱', () => {
    const able = commandCapabilityOf({ platform: 'win32', sandboxUsable: true, shellFound: false });

    expect(able.enabled).toBe(false);
    expect(able.notice).toContain(AGENT_SHELL_ENV);
    expect(able.notice).not.toContain(WINDOWS_CONFINE_ENV);
  });

  it('两个都缺时两件事都要说——只说一件，用户配完还是跑不了', () => {
    const able = commandCapabilityOf({
      platform: 'win32',
      sandboxUsable: false,
      shellFound: false,
    });

    expect(able.notice).toContain(WINDOWS_CONFINE_ENV);
    expect(able.notice).toContain(AGENT_SHELL_ENV);
  });

  it('不受限模式不经沙箱接缝，因此沙箱不可用也照装', () => {
    const able = commandCapabilityOf({
      platform: 'win32',
      sandboxUsable: false,
      shellFound: true,
      confinable: false,
    });

    expect(able.enabled).toBe(true);
  });

  it('不受限模式下壳仍然是硬前提——没有壳谁也跑不了命令', () => {
    const able = commandCapabilityOf({
      platform: 'win32',
      sandboxUsable: false,
      shellFound: false,
      confinable: false,
    });

    expect(able.enabled).toBe(false);
  });
});
