/**
 * 受限进程的环境表（`topos-windows-runnable` D-W4）。
 *
 * `topos-sandbox` D10 与运行器契约不变：**传进去的 `env` 就是完整表，不与
 * `process.env` 合并**。合并等于把宿主的一切（含凭证）默认交给受限进程，
 * 而这条泄漏路径不会有任何测试变红。
 *
 * 但空表在 Windows 上等于所有 Win32 程序都找不到系统目录——连 `cmd.exe` 都起不来。
 * 所以这里构造的是一张**最小可用**的表，不是最小的表，且键集合锁死。
 *
 * ## 为什么拷 `USERPROFILE` 这一类，而不是全砍
 *
 * 砍掉它们**不换来任何安全收益**：Windows ACL 后端根本不限制读（`windows-acl.ts`
 * 文件头原话：「读取不受限、出站网络不受限」），受限进程照样能去
 * `C:\Users\<me>\` 底下翻——把 `USERPROFILE` 从表里拿掉，只是让它多写一行代码
 * 去猜同一个路径。代价却是真的：没有它 git 读不到全局配置，没有 `APPDATA`
 * npm 找不到 prefix。
 *
 * D10 管的是**凭证**（API key、token），不是用户目录路径。按键名正则剔除凭证
 * 是对 D10 的正确落实；砍掉路径键不是。
 *
 * ## 为什么 PATH 是探测而不是继承
 *
 * 整表继承宿主 `PATH` 会把宿主的一切带进来，且违背「不合并 `process.env`」。
 * 探测式只挑出**真的存在那个可执行文件**的目录，性质仍是白名单：模型写
 * `git status` 能跑，而 `PATH` 里被人塞的东西进不来。
 *
 * ## 语言环境在这张表里（本轮改）
 *
 * Windows 的受限令牌启动器把**自己的环境**原样传给子进程，命令行上没有 `--setenv`
 * 这种选项（`topos-windows-runnable` D-W6）。因此 `LC_ALL` / `LC_MESSAGES` 由这里
 * 带进去：效果与后端注入相同，且少一处方言。
 *
 * 它管得住走 CRT 的工具，管不住 Win32 自己的错误文本——那来自系统消息表，
 * 随界面语言走（`windows-acl.ts` 文件头记着这条局限）。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { CONFINED_LOCALE_ENV } from '../exec/locale.js';

/**
 * 键名像凭证的一律不带过去。
 *
 * **它守的不是宿主的输入，是这份白名单将来的编辑。** 今天 `COPIED_KEYS` 与固定键
 * 加起来一共十三个，逐个跑过这条正则**没有一个命中**——也就是说它在当前代码上是
 * 不可达的。一份独立评审据此指出它是死代码，那个观察是对的。
 *
 * 保留它的理由是它守着一个具体的未来错误：有人为了让某个工具跑起来，往
 * `COPIED_KEYS` 里加一个 `AWS_SECRET_ACCESS_KEY` 之类的键。那一刻这条正则会把它
 * 拦下来，而配套的机检会在更早的时候——**编辑的那一刻**——就让构建变红。
 *
 * 它**不**守宿主输入：宿主表里的任何键，只要不在白名单上，本来就进不来。
 */
export const CREDENTIAL_KEY_PATTERN = /key|token|secret|password|credential/i;

/**
 * 从宿主表里原样拷过去的键。**锁死，多一个都不抄。**
 *
 * 转出去是为了让「这些键名一个都不像凭证」变成机检
 * （`test/node/agent-env.test.ts`），而不是一句注释里的承诺。
 */
export const COPIED_KEYS = [
  'USERPROFILE',
  'APPDATA',
  'LOCALAPPDATA',
  'HOMEDRIVE',
  'HOMEPATH',
] as const;

/** 宿主 `PATH` 里出现这几个可执行文件时，该目录才进白名单。 */
const PROBED_EXECUTABLES = ['git.exe', 'node.exe'] as const;

const DEFAULT_SYSTEM_ROOT = 'C:\\Windows';

export interface AgentProcessEnvInput {
  readonly platform: string;
  /** 宿主自己的环境表。**只作为来源被挑拣，不整表带过去。** */
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
  /**
   * 受限进程的临时区，**必须是已解析的真实路径**：沙箱策略按真实路径放行，
   * 一条 junction 会让「写得进去的目录」与「授权的目录」不是同一个
   * （Seatbelt 那边的 realpath 纪律，Windows 上同理）。缺省取 `os.tmpdir()`。
   */
  readonly tempDir?: string | undefined;
  /** 当前 Node 所在目录，供载荷里的 `node` 自己用。缺省取 `process.execPath`。 */
  readonly nodeDir?: string | undefined;
  /** 该绝对路径是否存在且可执行。缺省查真实文件系统。 */
  readonly isExecutable?: ((file: string) => boolean) | undefined;
}

function executableOnDisk(file: string): boolean {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** 宿主 `PATH` 里**确实装着** git / node 的那些目录。找不到就一个都不加。 */
function probedPathDirs(
  hostPath: string | undefined,
  isExecutable: (file: string) => boolean,
): readonly string[] {
  if (hostPath === undefined || hostPath === '') {
    return [];
  }
  return hostPath
    .split(';')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
    .filter((dir) => PROBED_EXECUTABLES.some((name) => isExecutable(path.win32.join(dir, name))));
}

/** 去重且保序：`PATH` 里重复的目录只是让每一次查找都多走几遍。 */
function joinPath(dirs: readonly (string | undefined)[]): string {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const dir of dirs) {
    if (dir === undefined || dir === '' || seen.has(dir)) {
      continue;
    }
    seen.add(dir);
    kept.push(dir);
  }
  return kept.join(';');
}

function windowsEnv(input: AgentProcessEnvInput): Record<string, string> {
  const host = input.env ?? {};
  const isExecutable = input.isExecutable ?? executableOnDisk;
  const systemRoot = host['SystemRoot']?.trim() ?? host['WINDIR']?.trim() ?? DEFAULT_SYSTEM_ROOT;
  const systemDrive = host['SystemDrive']?.trim() ?? path.win32.parse(systemRoot).root;
  const tempDir = input.tempDir ?? os.tmpdir();

  const table: Record<string, string> = {
    SystemRoot: systemRoot,
    WINDIR: systemRoot,
    // `parse().root` 带尾分隔符（`C:\`），而 `SystemDrive` 的约定形态是 `C:`。
    SystemDrive: systemDrive.replace(/\\$/, ''),
    TEMP: tempDir,
    TMP: tempDir,
    PATH: joinPath([
      path.win32.join(systemRoot, 'System32'),
      // 系统自带的 Windows PowerShell 5.1 就住这儿——它是命令工具的兜底壳
      // （`topos-windows-runnable` D-W1），载荷里再调一次 `powershell` 也要找得到。
      path.win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0'),
      input.nodeDir,
      ...probedPathDirs(host['PATH'], isExecutable),
    ]),
  };

  // 沙箱那边发不了 `--setenv`，语言环境只能从这张表进去（见文件头）。
  for (const [name, value] of CONFINED_LOCALE_ENV) {
    table[name] = value;
  }

  for (const name of COPIED_KEYS) {
    const value = host[name];
    if (value !== undefined && value !== '') {
      table[name] = value;
    }
  }

  // 第二道闸门。今天不可达（见 `CREDENTIAL_KEY_PATTERN` 的说明），守的是将来
  // 有人往白名单里加一个像凭证的键——那一刻它会拦下来。
  for (const name of Object.keys(table)) {
    if (CREDENTIAL_KEY_PATTERN.test(name)) {
      delete table[name];
    }
  }
  return table;
}

/**
 * 构造受限进程的完整环境表。
 *
 * **非 win32 返回空表**：Unix 侧的「PATH 里没有 git / npx」是另一笔已知欠账
 * （host 的 `run-driver.ts` 注释里记着它撞出来的形态），本 change 故意不修——
 * 顺手补一份非空 PATH 会把那笔欠账的账面抹掉，而它需要单独的取舍。
 */
export function buildAgentProcessEnv(input: AgentProcessEnvInput): Record<string, string> {
  return input.platform === 'win32' ? windowsEnv(input) : {};
}
