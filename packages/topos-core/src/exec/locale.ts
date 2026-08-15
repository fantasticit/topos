/**
 * 受限进程的**固定语言环境**（design D6.1）。
 *
 * 整套 stderr 归因建立在匹配英文诊断文本之上，而 `strerror()` 会按语言环境返回
 * 本地化消息——中文系统上 `Permission denied` 变成「权限不够」，**拒绝方言与致命
 * 签名同时失效**。后果不是判错一两条，是这台机器上的归因能力整体归零：沙箱明明
 * 拦住了写入，上层却判不出这是一次拒绝。
 *
 * 因此这不是可选的加固，是分类器成立的前提：**受限进程必须以 `LC_ALL=C`
 * （至少 `LC_MESSAGES=C`）启动，由包装 argv 的一方注入，不依赖部署环境恰好是英文。**
 * 代价是受限进程的诊断一律为英文——对一个主要供模型阅读的通道，这不构成损失。
 *
 * ## 为什么注进 argv，而不是回一个「请调用方设置的环境变量表」
 *
 * 后者把成立条件交给了消费者：谁忘了应用那张表，谁的归因就静默归零，而且
 * **失效时毫无征兆**——命令照跑，只是从此判不出拒绝。注进 argv 则是构造上不可
 * 绕过的：调用方拿到的就是一条已经带着语言环境的命令行。
 *
 * ## 三种注入形态（后端机制不同，形态就不同）
 *
 *  - `env(1)` 前缀：给**自己没有环境变量选项**的运行器用（`sandbox-exec`）。
 *    包在最外层而不是塞进载荷位置，是为了连运行器自己的 `strerror` 诊断一起固定。
 *  - `--setenv NAME VALUE`：bubblewrap 的原生选项，两个 token。
 *  - `--setenv NAME=VALUE`：自研启动器（Landlock / Windows 受限令牌）的契约，
 *    单个 token，与 `env(1)` 的写法一致。
 *
 * 无论哪种形态，**变量名与取值只有这一份定义**——三个后端各写一遍必然漂移，
 * 而漂移的表现是「某个平台上归因悄悄失灵」，没有任何测试会自己变红。
 */

/**
 * 固定下来的语言环境变量。
 *
 * `LC_ALL` 压过一切（含 `LANG` 与其余 `LC_*`），`LC_MESSAGES` 是冗余的第二道：
 * 少数运行时只认后者，而多写一个变量的代价为零。
 */
export const CONFINED_LOCALE_ENV: ReadonlyArray<readonly [name: string, value: string]> =
  Object.freeze([
    Object.freeze(['LC_ALL', 'C'] as const),
    Object.freeze(['LC_MESSAGES', 'C'] as const),
  ]);

/** POSIX 强制存在的 `env(1)`。路径写死：到 `PATH` 里找它等于把注入点交给任何能改 `PATH` 的人。 */
export const POSIX_ENV_EXEC_PATH = '/usr/bin/env';

/** `NAME=VALUE` 形式的赋值串。 */
export function localeAssignments(): string[] {
  return CONFINED_LOCALE_ENV.map(([name, value]) => `${name}=${value}`);
}

/**
 * `env(1)` 前缀：`['/usr/bin/env', 'LC_ALL=C', 'LC_MESSAGES=C']`。
 *
 * 刻意**不加 `-i`**：清空整个环境会连 `PATH` / `HOME` / `TMPDIR` 一起抹掉，
 * 那是另一项独立得多的决定（凭证不下发见 D10），不该由「固定语言环境」顺手做掉。
 */
export function localeEnvPrefix(envExecPath: string = POSIX_ENV_EXEC_PATH): string[] {
  return [envExecPath, ...localeAssignments()];
}

/** bubblewrap 形态：`--setenv NAME VALUE`，每个变量三个 token。 */
export function localeSetenvPairArgs(flag = '--setenv'): string[] {
  return CONFINED_LOCALE_ENV.flatMap(([name, value]) => [flag, name, value]);
}

/** 自研启动器形态：`--setenv NAME=VALUE`，每个变量两个 token。 */
export function localeSetenvAssignmentArgs(flag = '--setenv'): string[] {
  return localeAssignments().flatMap((assignment) => [flag, assignment]);
}
