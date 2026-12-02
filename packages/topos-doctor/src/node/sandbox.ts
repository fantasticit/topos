/**
 * 沙箱探测：**真包一条最小命令**，看拿回来的是哪个后端、哪一档完整性。
 *
 * 不查二进制在不在、不看内核版本号——那两样都证明不了限制会生效。
 *
 * **全仓只此一份**（`test/package/single-sandbox-probe.test.ts` 机检着这条）。
 * 自检说 partial 而归档说 full 是最能误导人的那种不一致，而两处各写一遍探测
 * 正是它的来路。
 */
import type { SandboxEnforcement, SandboxSeam } from '@topos/core';

import type { SandboxFacts } from '../facts.js';

import { messageOf } from './errors.js';

export interface SandboxProbeInput {
  /**
   * 沙箱接缝。**由调用方给已经装好的那一个**，不在这里另开一份运行时——
   * 另开的话，自检探的是另一棵目录树里的沙箱。
   */
  readonly sandbox: SandboxSeam;
  /** 探测用的工作区根。喂错就是一份看着正常、内容却答非所问的报告。 */
  readonly workspaceRoot: string;
  /** 部署要求的完整性。它是一句关于**这次部署**的话，由调用方解析后传进来。 */
  readonly required: SandboxEnforcement;
}

export function probeSandbox(input: SandboxProbeInput): SandboxFacts {
  try {
    /*
     * 这条载荷**从不执行**：`confine` 是纯函数，只把 argv 包装出来。自检看的是
     * 「包得出来吗、哪个后端、哪一档完整性」，不是「跑得起来吗」。因此
     * `/bin/true` 在 Windows 上不构成误报——那台机器上真正的答案由
     * `supports()` 给出（没配启动器就抛 `SANDBOX_UNAVAILABLE`），与载荷名无关。
     *
     * 用 `read-only` 策略：它是最紧的一档，能过它就说明限制真的接上了。
     *
     * 将来加功能探针（`topos-sandbox` D8：真跑一条命令去验限制生效）时，
     * **这里必须换成按平台的载荷**，否则 Windows 上会拿一个不存在的程序去证伪沙箱。
     */
    const confined = input.sandbox.confine(['/bin/true'], {
      mode: 'read-only',
      workspaceRoot: input.workspaceRoot,
    });
    return {
      available: true,
      backend: confined.backend,
      enforcement: confined.enforcement,
      required: input.required,
      detail:
        confined.enforcement === 'partial'
          ? '文件访问保护部分可用；要求完整保护的操作无法执行。请在权限与执行设置中检查运行环境。'
          : '文件访问保护正常，已启用系统级限制。',
    };
  } catch (error: unknown) {
    return {
      available: false,
      backend: undefined,
      enforcement: undefined,
      required: input.required,
      // `isSandboxError` 的分支不额外措辞：`SandboxUnavailableError` 的消息里
      // 已经写明了试过哪些后端，重写一遍只会丢信息。
      detail: messageOf(error),
    };
  }
}
