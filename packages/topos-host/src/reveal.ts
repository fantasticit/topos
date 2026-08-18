import { spawn } from 'node:child_process';
import path from 'node:path';

import { DEFAULT_OUTPUT_DIRNAME } from '@topos/core';

/**
 * 揭示一个路径要跑的命令。
 *
 * **没有"哪些退出码算成功"这一项**，因为退出码根本不进视野：`revealPath` 只等
 * "起没起来"（见那里的说明）。曾经有过一个 `okExitCodes` 字段，三个平台各自赋值、
 * 注释还写着"退出码交给那条契约"——而全仓没有一行读它。那不是一条契约，是一句空话。
 *
 * 而且**不看退出码恰恰是对的**：Windows 的 `explorer` 打开成功时返回的也是 1
 * （实测契约，微软如此）。真去校验的话，一个明明弹出了窗口的操作会在界面上报错。
 */
export interface RevealCommand {
  readonly command: string;
  readonly args: readonly string[];
}

/** 解析揭示目标只需要产物的这两样东西。窄到这个程度是为了它能被直接喂假数据。 */
export interface RevealSource {
  readonly name: string;
  readonly origin: { readonly via: string };
}

/**
 * 这件产物该揭示**哪个路径**。
 *
 * 产物是内容快照，它在盘上的真身是一个哈希命名的 blob——把那个交给文件管理器，
 * 用户看到的是一串十六进制，等于什么都没给。对他有意义的是这件东西**来自**的那个
 * 文件，而只有约定输出目录那条路记得住：收录时产物名就是相对 `out/` 的路径
 * （`artifact/collect.ts` 的 `nameOf`，层级刻意不压平）。
 *
 * 显式发布那条**连源路径都没落进记录**（`ArtifactOrigin` 只有会话、运行、工具、
 * 来源方式四样）。答不上来时退到工作区根，而不是拿名字去猜一个可能不存在的路径。
 *
 * **越界一律退回工作区根**：产物名来自模型写下的文件名，`../` 与绝对路径都进得来。
 * 这里揭示的是文件管理器窗口，越界的后果是把工作区之外的东西摆到用户面前。
 */
export function revealTargetOf(workspaceRoot: string, source: RevealSource): string {
  if (source.origin.via !== 'output-dir' || source.name === '') {
    return workspaceRoot;
  }
  const outDir = path.join(workspaceRoot, DEFAULT_OUTPUT_DIRNAME);
  const target = path.resolve(outDir, source.name);
  const inside = target === outDir || target.startsWith(`${outDir}${path.sep}`);
  return inside ? target : workspaceRoot;
}

/**
 * 在这个平台上**怎么揭示**。认不出的平台返回 `undefined`——硬造一条命令，
 * 用户得到的是一个没有任何解释的失败。
 */
export function revealCommandOf(
  platform: string,
  target: string,
  isFile: boolean,
): RevealCommand | undefined {
  if (platform === 'darwin') {
    return { command: 'open', args: isFile ? ['-R', target] : [target] };
  }
  if (platform === 'win32') {
    // **`/select,` 与路径之间不能有空格**，它是一个参数不是两个。
    // 退出码为什么不看，见 `RevealCommand` 上的说明——这一档正是那条理由的出处。
    return { command: 'explorer.exe', args: [isFile ? `/select,${target}` : target] };
  }
  if (platform === 'linux') {
    // `xdg-open` 没有「选中某个文件」这回事：开它所在的目录是这个平台能做到的全部。
    return { command: 'xdg-open', args: [isFile ? path.dirname(target) : target] };
  }
  return undefined;
}

/**
 * 真的把窗口打开。**不等它退出**：文件管理器可能常驻前台，等它等于挂住这次调用。
 *
 * 唯一等待的是「进程起没起来」——那是唯一能如实回给用户的失败（没装 `xdg-open`、
 * 平台不认）。**起来之后就不再管它**：退出码看不到，也不该看（见 `RevealCommand`）。
 */
export function revealPath(command: RevealCommand): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command.command, [...command.args], {
      stdio: 'ignore',
      detached: true,
    });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}
