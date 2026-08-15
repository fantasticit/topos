/**
 * `SandboxProbePort` 的 Node 实现：**真的起一个进程**去验证限制有没有生效。
 *
 * 与本层其余适配器同规矩——只做最薄的转接，不含任何判定。「怎样才算探针通过」
 * 全在 `src/exec/probe.ts`，这里只负责三件事：造一条最小写入命令、执行它、
 * 如实回报「文件到底出没出现」。
 *
 * 两个不显眼但要紧的选择：
 *
 *  1. **探针根取已解析的系统临时区**。策略是 `read-only`，因此临时区在探针里同样
 *     不可写——这条命令在任何一个真正生效的后端下都必须失败。
 *  2. **无论成败都清理探针目标**。后端没拦住时文件会真的落盘，留着就是给下一次
 *     探测喂了一个假的「已存在」，让一个坏后端探出「没写成」的结论。
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { SandboxProbeObservation, SandboxProbePort, SandboxProbeSpec } from '../exec/probe.js';

/** 探针命令的墙钟上限：一条 `: > file` 卡住只可能是运行器有病，等下去没有意义。 */
const PROBE_TIMEOUT_MS = 5_000;

let counter = 0;

/**
 * 把路径包成 POSIX shell 的单引号字面量。
 *
 * 用 `/bin/sh` 而不是 `touch`：`touch` 在不同发行版下位置不一（`/bin` 还是 `/usr/bin`），
 * 而 `/bin/sh` 是 POSIX 强制的。代价就是这一个转义函数——单引号里只有 `'` 需要处理。
 */
function shellQuote(target: string): string {
  return `'${target.replaceAll("'", `'\\''`)}'`;
}

function probeArgv(target: string): readonly string[] {
  if (process.platform === 'win32') {
    // cmd 的 `>` 重定向：目标不可写时 `Access is denied.`，正是本后端的方言。
    return ['cmd.exe', '/d', '/c', `type nul > "${target}"`];
  }
  return ['/bin/sh', '-c', `: > ${shellQuote(target)}`];
}

export interface NodeSandboxProbeOptions {
  /** 探针根，缺省取系统临时区。显式传入便于把探针放到别处（如挂载了特殊文件系统的目录）。 */
  readonly root?: string | undefined;
}

export function createNodeSandboxProbe(options: NodeSandboxProbeOptions = {}): SandboxProbePort {
  // Seatbelt / Landlock 都按真实路径判定：macOS 上 `/tmp` 是软链，
  // 给字面量等于给了一条永不命中的规则。
  const root = fs.realpathSync.native(options.root ?? os.tmpdir());

  return Object.freeze({
    spec(): SandboxProbeSpec {
      counter += 1;
      const target = path.join(root, `topos-sandbox-probe-${process.pid}-${counter}.tmp`);
      return { workspaceRoot: root, target, argv: probeArgv(target) };
    },

    run(spec: SandboxProbeSpec, argv: readonly string[]): SandboxProbeObservation {
      const [command, ...args] = argv;
      const result = spawnSync(command ?? '', args, {
        encoding: 'utf8',
        timeout: PROBE_TIMEOUT_MS,
        windowsHide: true,
      });
      const wrote = fs.existsSync(spec.target);
      // 落了盘就得收走：留下的文件会让下一次探测读到一个不属于它的事实。
      fs.rmSync(spec.target, { force: true });

      return {
        exitCode: result.status,
        stderr: result.stderr ?? '',
        wrote,
        // 进程没起来时「没写成」什么都证明不了，必须与「被拦住了」区分开。
        ...(result.error === undefined ? {} : { spawnError: result.error.message }),
      };
    },
  });
}
