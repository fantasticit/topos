import { spawn } from 'node:child_process';
import path from 'node:path';

import { DEFAULT_OUTPUT_DIRNAME } from '@topos/core';

/** 揭示一个路径要跑的命令。`okExitCodes` 存在的唯一理由见 win32 那一档。 */
export interface RevealCommand {
  readonly command: string;
  readonly args: readonly string[];
  /** 哪些退出码算成功。**不是恒等于 0**。 */
  readonly okExitCodes: readonly number[];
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
    return {
      command: 'open',
      args: isFile ? ['-R', target] : [target],
      okExitCodes: [0],
    };
  }
  if (platform === 'win32') {
    /*
     * **`/select,` 与路径之间不能有空格**，它是一个参数不是两个；而 `explorer`
     * 打开成功时的退出码也是 1（实测契约，微软如此）。把它当失败，用户会看到
     * 一个窗口正常弹出来、界面上却报错。
     */
    return {
      command: 'explorer.exe',
      args: [isFile ? `/select,${target}` : target],
      okExitCodes: [0, 1],
    };
  }
  if (platform === 'linux') {
    // `xdg-open` 没有「选中某个文件」这回事：开它所在的目录是这个平台能做到的全部。
    return {
      command: 'xdg-open',
      args: [isFile ? path.dirname(target) : target],
      okExitCodes: [0],
    };
  }
  return undefined;
}

/**
 * 真的把窗口打开。**不等它退出**：文件管理器可能常驻前台，等它等于挂住这次调用。
 *
 * 唯一等待的是「进程起没起来」——那是唯一能如实回给用户的失败（没装 `xdg-open`、
 * 平台不认）。起来之后它自己的退出码交给 `okExitCodes` 那条契约，不再当错误。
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
