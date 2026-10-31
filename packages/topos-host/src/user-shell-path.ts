/**
 * **后台服务就绪之后，跑一次用户的 shell，把 `PATH` 拿回来。**
 *
 * ## 为什么要跑
 *
 * GUI 启动的应用拿不到 shell 启动文件里配的东西：launchd 交给 `.app` 的是
 * `/usr/bin:/bin:/usr/sbin:/sbin`。`agent-env.ts` 另外探几个固定落点，但它判的是
 * 「目录里有没有名单上的名字」——nvm 的目录带版本号不在落点里，`/opt/homebrew/bin`
 * 只装了 `python3.12` 时整段都进不来。模型于是看到「npm 未找到」，而用户的终端里
 * 明明有，只能手写 `PATH=...` 绕过去。
 *
 * ## 三个不能改的决定
 *
 *  1. **必须带 `-i`。** 只带 `-l` 读不到 `.zshrc`，而 nvm 的安装脚本正是写在那里。实测
 *     本机 `zsh -lc` 取不回 nvm、`zsh -ilc` 取得回，代价是近两秒——所以有第二条。
 *  2. **不占启动路径。** 等 `ready` 之后才起，失败或超时只留一行痕，`PATH` 保持原样；
 *     启动文件写坏了不该让应用打不开。回填之前开跑的那一轮用的仍是原来的 `PATH`。
 *  3. **就地写回传进来的环境表。** 组合根传的是 `process.env` 本身，`host.env`、每一轮的
 *     受限环境表、插件进程策略读的都是它；各自加一份是三处漂移。把环境复制成快照长期
 *     持有的消费方拿不到回填结果，必须现读 `PATH`。
 *
 * 这与 `bash.ts` 拒绝登录标志不矛盾：那条管的是**模型每条命令的解释器**，这里是宿主
 * 取一个值，一次性，取完即走。
 *
 * ## 子 shell 拿到的环境是收窄过的
 *
 *  - **`PATH` 不继承。** 继承的话当前那段会混进输出，就分不出「只有当前进程才有」的目录；
 *    macOS 的 `path_helper` 还会把继承段甩到末尾，激活过的虚拟环境因此被系统目录盖住。
 *  - **凭证与 `TOPOS_*` 不交出去**，闸门与受限进程同一份（`topos-sandbox` D10）。启动文件
 *    可能 source 主目录下受限命令写得到的文件，而这一跑是无人值守、在沙箱外的。
 *
 * ## 认下的代价
 *
 * 回填之后 `PATH` 里有 `~/.local/bin`、nvm 这类主目录下的目录，受限命令写得到它们，沙箱外的
 * 裸名调用（`git`、`npx`）会解析到那里，其中有的调用带着宿主完整环境。命令行宿主与用户自己的
 * 终端一直如此，这里是把同一个面扩到桌面端；不认就拿不回 nvm，本文件也就没有意义。
 *
 * 取不到的情形：启动文件 `exec` 了别的壳、靠 `precmd` 钩子才改 `PATH` 的版本管理器。都走
 * 失败路径，`PATH` 保持原样。
 */
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

import { CREDENTIAL_KEY_PATTERN, OWN_NAMESPACE_PATTERN } from '@topos/core/deploy';
import type { ProcessRunner } from '@topos/core';

/** 启动文件卡住时的上限。够一个慢 rc 跑完，又不至于把卡死的 shell 留很久。 */
const CAPTURE_TIMEOUT_MS = 15_000;

/** 子 shell 起步时的 `PATH`：够它找到自己要的系统命令，用户的部分由启动文件加回来。 */
const SHELL_START_PATH = '/usr/bin:/bin:/usr/sbin:/sbin';

/** `PATH` 不会有这么长；再长就是启动文件在刷屏。 */
const CAPTURE_MAX_OUTPUT_BYTES = 1024 * 1024;

export interface UserShellPathInput {
  readonly platform: string;
  /** 就地写回的环境表。理由见文件头第 3 条。 */
  readonly env: Record<string, string | undefined>;
  readonly homeDir: string;
  readonly runner: ProcessRunner;
  readonly signal?: AbortSignal | undefined;
  /** 写一行排障痕迹。不含 `PATH` 的内容：那是用户机器上的目录结构。 */
  readonly report?: ((line: string) => void) | undefined;
}

function entriesOf(raw: string | undefined): readonly string[] {
  return (raw ?? '').split(':').filter((entry) => path.posix.isAbsolute(entry));
}

/**
 * 合并两份 `PATH`。`captured` 必须来自没有继承当前 `PATH` 的 shell（见文件头）。
 *
 * **两边都有的目录按用户 shell 的次序排**，否则 `/usr/bin/python3` 会盖住用户的那一个。
 * **只有当前进程才有的目录排在最前**：从激活了虚拟环境的终端启动时，那一段是用户此刻的
 * 选择，shell 启动文件里没有它。
 */
export function mergeShellPath(current: string | undefined, captured: string): string {
  const fromShell = entriesOf(captured);
  const known = new Set(fromShell);
  const onlyHere = entriesOf(current).filter((entry) => !known.has(entry));
  return [...new Set([...onlyHere, ...fromShell])].join(':');
}

/** 用户的登录壳。相对路径一律不认：要靠 cwd 才说得清的壳等于没有。 */
function loginShellOf(env: UserShellPathInput['env']): string | undefined {
  const shell = env.SHELL?.trim() || os.userInfo().shell || '';
  return path.posix.isAbsolute(shell) ? shell : undefined;
}

function shellEnvOf(env: UserShellPathInput['env']): Record<string, string> {
  const kept = Object.entries(env).filter(
    (entry): entry is [string, string] =>
      entry[1] !== undefined &&
      !CREDENTIAL_KEY_PATTERN.test(entry[0]) &&
      !OWN_NAMESPACE_PATTERN.test(entry[0]),
  );
  return { ...Object.fromEntries(kept), PATH: SHELL_START_PATH };
}

/**
 * 把 `PATH` 从输出里取出来。标记每次现造：启动文件的横幅、提示符、版本提醒都走同一路
 * 标准输出，不包一层就分不清哪段才是 `PATH`。
 */
function pathBetween(stdout: string, marker: string): string | undefined {
  const parts = stdout.split(marker);
  return parts.length === 3 ? parts[1]?.trim() : undefined;
}

export async function hydrateUserShellPath(input: UserShellPathInput): Promise<void> {
  if (input.platform === 'win32') {
    return;
  }
  const report = input.report ?? (() => undefined);
  const shell = loginShellOf(input.env);
  if (shell === undefined) {
    report('[topos-host] 未回填用户 PATH：无法确定登录 shell\n');
    return;
  }
  const marker = `__TOPOS_PATH_${randomUUID()}__`;
  const result = await input.runner.run({
    // 分号与 `printenv` 在 bash、zsh、fish 上写法相同，不用按壳分支。
    argv: [shell, '-ilc', `printf '%s' '${marker}'; printenv PATH; printf '%s' '${marker}'`],
    cwd: input.homeDir,
    env: shellEnvOf(input.env),
    timeoutMs: CAPTURE_TIMEOUT_MS,
    maxOutputBytes: CAPTURE_MAX_OUTPUT_BYTES,
    // 启动文件可能再起别的进程，超时要连同整组收走。
    detached: true,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  if (input.signal?.aborted === true) {
    return;
  }
  const captured = pathBetween(result.stdout, marker);
  if (captured === undefined || captured === '') {
    report(
      `[topos-host] 未回填用户 PATH：${path.posix.basename(shell)} 未返回结果` +
        `（退出码 ${String(result.exitCode)}${result.timedOut ? '，已超时' : ''}` +
        `${result.spawnError === undefined ? '' : `，${result.spawnError}`}）\n`,
    );
    return;
  }
  input.env.PATH = mergeShellPath(input.env.PATH, captured);
}

export interface ShellPathHydration {
  /** 中止。**同步收走子进程**，因此可以挂在进程的 `exit` 事件上。 */
  readonly cancel: () => void;
  /** 回填这件事收场（含失败）。不会拒绝。 */
  readonly settled: Promise<void>;
}

/** 等 `ready` 之后在后台回填。后台服务没起来就什么都不做。 */
export function startShellPathHydration(
  input: UserShellPathInput & { readonly ready: Promise<unknown> },
): ShellPathHydration {
  const { ready, ...rest } = input;
  const controller = new AbortController();
  const settled = ready.then(
    () =>
      controller.signal.aborted
        ? undefined
        : hydrateUserShellPath({ ...rest, signal: controller.signal }).catch((error: unknown) => {
            input.report?.(`[topos-host] 未回填用户 PATH：${String(error)}\n`);
          }),
    () => undefined,
  );
  return {
    cancel: () => {
      controller.abort();
    },
    settled: settled.then(() => undefined),
  };
}
