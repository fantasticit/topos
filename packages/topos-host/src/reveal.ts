import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

import { HostError } from './errors.js';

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

/**
 * 揭示一个**工作区的文件夹**。
 *
 * 用户在侧栏与工作区菜单上看得到它的名字，却没有任何入口能到达它在盘上的位置——
 * 而那正是他放材料、取产物的地方。
 *
 * 与揭示一件产物共用同一套命令与同一条"起不来才算失败"的约定，只是目标从一个文件
 * 换成一个目录（因此 `isFile` 恒假：`open -R` 是"在上级目录里选中它"，对一个目录
 * 该做的是把它自己打开）。
 *
 * **目录不在了就报出来，不退到任何上级路径**：工作区根可能被挪走、删掉，或者它所在
 * 的卷没挂上。打开一个"最接近的"目录，用户会以为自己的东西都没了——那与产物那一路
 * 退到工作区根不是一回事，那里退的目标本身是确定存在的。
 *
 * `run` 是**执行口**，缺省就是真的把窗口打开。它存在的唯一理由是可测：真跑一次会在
 * 跑用例的人脸上弹出一个文件管理器窗口，而"揭示的是哪个路径"恰恰是这里唯一要守的事。
 */
export async function revealWorkspace(
  workspace: { readonly scope: { readonly root: string } },
  options: {
    readonly platform?: string;
    readonly run?: (command: RevealCommand) => Promise<void>;
  } = {},
): Promise<{ path: string }> {
  const root = workspace.scope.root;
  if (!existsSync(root)) {
    throw new HostError(
      'WORKSPACE_ROOT_MISSING',
      `这个工作区的文件夹已不在原来的位置：${root}。` +
        '它可能被移动或删除了，也可能它所在的磁盘没有连接。' +
        '请确认该文件夹仍然存在，或新建一个工作区。',
    );
  }
  const command = revealCommandOf(options.platform ?? process.platform, root, false);
  if (command === undefined) {
    throw new HostError(
      'REVEAL_UNSUPPORTED',
      `当前平台（${options.platform ?? process.platform}）没有可用的文件管理器调用方式，无法打开所在位置。` +
        '请手动前往该工作区目录查看。',
    );
  }
  await (options.run ?? revealPath)(command);
  return { path: root };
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
    /*
     * **这里刻意不给 `windowsHide`**——全仓唯一一处「那个窗口就是用户要的东西」。
     *
     * 别处每一次起子进程都要带上它（有一条扫描式用例守着），因为 Windows 上一个
     * console 子系统的子进程在父进程没有控制台时会被系统配一个**带窗口的**控制台。
     * 但这一支跑的是 `explorer.exe` / `open` / `xdg-open`：把窗口关掉等于把这次操作的
     * 全部意义关掉。
     *
     * 而且在 Windows 上它连空转都算不上，是**两重的空转**：`explorer.exe` 是 GUI
     * 子系统程序，而 `CREATE_NO_WINDOW` 按 Win32 文档「应用不是控制台程序时忽略」；
     * 下面那个 `detached` 又会让 libuv 发 `DETACHED_PROCESS`，而同一份文档写着
     * `CREATE_NO_WINDOW` 与它同用时同样被忽略。
     *
     * `detached` 本身是要的：文件管理器得活过这次调用（下面立刻 `unref`）。
     */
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
