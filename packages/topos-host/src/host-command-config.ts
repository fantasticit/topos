import { isSandboxError, type SandboxMode } from '@topos/core';
import { buildAgentProcessEnv, resolveAgentShell, type ShellDialect } from '@topos/core/deploy';
import { commandCapabilityOf } from './command-capability.js';
import type { ToposHost } from './host.js';

function sandboxUsable(host: ToposHost, workspaceRoot: string): boolean {
  try {
    host.process.sandbox.confine(['topos-sandbox-probe'], {
      mode: 'read-only',
      workspaceRoot,
    });
    return true;
  } catch (error) {
    /*
     * **只认「本机没有可用后端」这一种。**
     *
     * `confine` 还会抛 `INVALID_WORKSPACE_ROOT`（工作区路径含引号或控制字符）与
     * `INVALID_WRITABLE_ROOT`（本机没临时区）。把它们一并读成"没有沙箱"，用户拿到
     * 的会是一句"去配 `TOPOS_WINDOWS_CONFINE_EXE`"——指向一个与症状无关的东西，
     * 而那正是本轮 `sandbox-remedy.ts` 的改动要消灭的那类归因错误。
     */
    return !isSandboxError(error, 'SANDBOX_UNAVAILABLE');
  }
}

/**
 * 这台机器上**跑命令**要用的三件东西：壳、环境表、装不装 `Bash`
 * （`topos-windows-runnable` D-W1 / D-W4 / D-W5）。
 *
 * 一处算完给三个字段用，而不是散在 `createAgent` 的参数里：它们是同一个判断的
 * 三个面——命令工具装不装取决于壳与沙箱两者，而环境表要把兜底那个壳的落点放进
 * `PATH`。散开写的后果是三者各自漂移，且没有任何测试会红。
 */
export function execConfigOf(
  host: ToposHost,
  workspaceRoot: string,
  mode: SandboxMode,
): {
  readonly shell: readonly string[];
  readonly shellDialect: ShellDialect;
  readonly env: Readonly<Record<string, string>>;
  readonly bashTool: boolean;
  readonly notice: string | undefined;
} {
  /*
   * **壳由宿主解析**。不传的后果在 macOS 上看不出来：`createBashTool` 的缺省
   * `/bin/bash` 就在那儿。Windows 上那个文件不存在，于是第一次 Bash 调用
   * `launch-failed` → 分类 `never-ran` → **终止整轮**——与"沙箱没配好"的现象
   * 不可区分，而两者要做的事完全不同。捆绑的 busybox 路径由打包方写进 sidecar
   * 环境（`TOPOS_WINDOWS_SHELL_EXE`），用户想换成真 bash 就配 `TOPOS_SHELL`。
   */
  const shell = resolveAgentShell({ platform: process.platform, env: host.env });
  /*
   * `danger-full-access` 不经沙箱接缝（`topos-sandbox` D2），因此那条模式下
   * 沙箱不可用不构成拦阻——这正是这一档在桌面端唯一说得出的行为差别：
   * 本机没有沙箱后端时，只有它还装得上命令工具。用户选中它要在盾牌菜单里
   * 点两次头（`ComposerPermission`），且每次运行都留一条 `RUN_UNCONFINED`。
   */
  const commands = commandCapabilityOf({
    platform: process.platform,
    sandboxUsable: sandboxUsable(host, workspaceRoot),
    shellFound: shell.found,
    confinable: mode !== 'danger-full-access',
  });
  return {
    shell: shell.argv,
    // 方言跟着解析出来的壳走，不跟着平台走：工具名与描述由它定，而名字必须和
    // 实际讲的语言一致（`topos-windows-runnable` D-W1）。
    shellDialect: shell.dialect,
    /*
     * **受限进程的环境表**：整份宿主环境**减去**名字像凭证的键与自家 `TOPOS_*`
     * 前缀（`topos-sandbox-consent` A7）。此前是反过来的白名单，代价是漏掉的每一个
     * 键都要事后补一段探测，而漏掉的现象从来不是报错——是「命令莫名其妙跑不起来」
     * （Windows 实测：`PATHEXT` 不在名单上，模型调 node 试了五次才成）。
     *
     * **凭证仍然一个都不下发**（`topos-sandbox` D10）：这台机器的宿主环境里真的
     * 躺着 `TOPOS_MODEL_API_KEY`。放开默认不等于放开它。
     *
     * `TOPOS_RUNTIMES` 仍由 `buildAgentProcessEnv` 逐条探出并写进表里，告诉模型
     * 每个运行时解析到哪个文件、或者根本没有（见 `prompts/20-tools.md`）。
     */
    env: buildAgentProcessEnv({ platform: process.platform, env: host.env }),
    bashTool: commands.enabled,
    notice: commands.notice,
  };
}
