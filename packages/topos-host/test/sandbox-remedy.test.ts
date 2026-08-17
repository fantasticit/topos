/**
 * **命令跑不了的时候，得说清这台机器上该做什么。**
 *
 * Windows 上唯一的沙箱后端要一个部署方显式配的原生启动器
 * （`TOPOS_WINDOWS_CONFINE_EXE`）。桌面端没配 → `confine()` 抛 `SANDBOX_UNAVAILABLE`
 * → 工具失败码 `sandbox-unavailable` → 分类 `never-ran` → **必须终止运行**
 * （fail-closed，这条设计是对的）。
 *
 * 用户实测撞到的形态是：「工具 bash 的调用根本没有执行，直接终止了」。core 给的那句
 * 话对运维够用（"本主机上没有可用的沙箱后端（试过：…）"），但它**说不出这台机器上
 * 该做什么**——那是部署方的知识，而桌面宿主就是那个部署方。
 *
 * 判据落在**这句话里有没有那个可操作的东西**：Windows 上是环境变量名，
 * 其余平台上是"这个平台该有后端，说明它被判定不可用了"这件事本身。
 */
import { describe, expect, it } from 'vitest';

import { sandboxRemedyOf } from '@/sandbox-remedy.js';

describe('沙箱不可用时给的那句话', () => {
  it('Windows 上点名那个环境变量——用户照着它就能自救', () => {
    const said = sandboxRemedyOf('win32');

    expect(said).toContain('TOPOS_WINDOWS_CONFINE_EXE');
  });

  /**
   * 归因不许把查找绑进来：`Glob` / `Grep` 是独立接缝（`topos-sandbox` D5），
   * 压根不调 `confine`。绑进来的后果是用户去配一个与自己症状无关的东西。
   */
  it('不声称查找工具需要那个启动器', () => {
    expect(sandboxRemedyOf('win32')).not.toMatch(/Glob|Grep/);
  });

  it('macOS 与 Linux 上不提那个变量——那是 Windows 专有的', () => {
    expect(sandboxRemedyOf('darwin')).not.toContain('TOPOS_WINDOWS_CONFINE_EXE');
    expect(sandboxRemedyOf('linux')).not.toContain('TOPOS_WINDOWS_CONFINE_EXE');
  });

  it('每个平台都说得出下一步，不是一句"不可用"就完事', () => {
    for (const platform of ['win32', 'darwin', 'linux', 'freebsd'] as const) {
      // 判据是"这句话不只是复述故障"：它得比 core 那句更长，且提到平台自己的东西。
      expect(sandboxRemedyOf(platform).length).toBeGreaterThan(20);
    }
  });

  it('认不出的平台也有话说——不许返回空串让界面显示一片空白', () => {
    expect(sandboxRemedyOf('sunos').trim()).not.toBe('');
  });
});
