/**
 * **缺省可写集合的那条平台例外。**
 *
 * 两个宿主必须读同一个答案：各写一份的分叉形态是"命令行里装得上依赖、客户端里
 * 装不上"，而两边的代码都看不出哪儿错了。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { defaultWritableRootsFor, ensureDerivedWritableRoots } from '@/node/writable-roots.js';

const HOME = '/Users/someone';

describe('缺省可写集合', () => {
  it('POSIX 上放开整个用户主目录', () => {
    expect(defaultWritableRootsFor({ platform: 'darwin', homedir: HOME })).toEqual([HOME]);
    expect(defaultWritableRootsFor({ platform: 'linux', homedir: HOME })).toEqual([HOME]);
  });

  /**
   * **Windows 上如实返回空，而不是假装放开了。**
   *
   * 那个后端的受限令牌启动器命令行只接受一个工作区，表达不了第二个可写根，于是它对
   * 任何额外根都当场 `INVALID_WRITABLE_ROOT`（`windows-acl.ts` 写着为什么静默丢掉
   * 更坏）。在那儿传主目录不是"放宽失败"，是**把命令工具整个打死**——沙箱 confine
   * 抛错，`Bash` 一条都跑不了。
   */
  it('Windows 上一条都不给——那个后端表达不了，给了会把命令工具整个打死', () => {
    expect(defaultWritableRootsFor({ platform: 'win32', homedir: 'C:\\Users\\someone' })).toEqual(
      [],
    );
  });
});

/**
 * **派生运行（团队成员 / 子代理）能写哪儿。**
 *
 * 两个组合根共用这一份，理由与上面那条一字不差；分叉形态换成了"命令行里交得出产出、
 * 客户端里交不出"。
 *
 * 用真实文件系统：本节要验的正是"目录到底在不在盘上"这一侧——那是 Linux 的 bwrap
 * 后端会不会 `die()` 的唯一判据，mock 掉 `fs` 等于把被测的那件事抹掉。
 */
describe('派生运行的额外可写根', () => {
  let base = '';
  let workspace = '';

  beforeEach(() => {
    base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'topos-derived-')));
    workspace = path.join(base, 'files');
    fs.mkdirSync(workspace, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(base, { recursive: true, force: true });
  });

  it('落点在前、这台机器的缺省在后——两部分缺一不可', async () => {
    const roots = await ensureDerivedWritableRoots({
      workspaceRoot: workspace,
      homedir: base,
      platform: 'darwin',
      landingDirnames: ['out', 'drafts'],
    });

    expect(roots).toEqual([path.join(workspace, 'out'), path.join(workspace, 'drafts'), base]);
  });

  /**
   * **这一条守的是 Linux 上那个"全新工作区里派出去的每条命令都起不来"的洞**：
   * bwrap 对不存在的 `--bind` source 直接 `die()`，而 macOS 的 seatbelt 不在乎
   * ——也就是说这条回归在本机跑不出来，只能靠断言。
   */
  it('目录真的被建出来了——可写根不许指向一个不存在的地方', async () => {
    const roots = await ensureDerivedWritableRoots({
      workspaceRoot: workspace,
      homedir: base,
      platform: 'linux',
      landingDirnames: ['out', 'drafts'],
    });

    for (const root of roots.slice(0, 2)) {
      expect(fs.statSync(root).isDirectory()).toBe(true);
    }
  });

  it('目录名由调用方给——宿主配了别的名字，落点跟着走', async () => {
    const roots = await ensureDerivedWritableRoots({
      workspaceRoot: workspace,
      homedir: base,
      platform: 'linux',
      landingDirnames: ['deliverables'],
    });

    expect(roots[0]).toBe(path.join(workspace, 'deliverables'));
    expect(fs.existsSync(path.join(workspace, 'deliverables'))).toBe(true);
    expect(fs.existsSync(path.join(workspace, 'out'))).toBe(false);
  });

  /**
   * 工作区根被用户挪走时**一个目录都不建**：`recursive: true` 会把根一路建回来，
   * 而那只会让这一轮看着正常地跑起来，然后在别处以说不清的方式失败。
   */
  it('工作区根不在盘上时不把它重建出来——路径照给，目录不建', async () => {
    const missing = path.join(base, 'moved-away');

    const roots = await ensureDerivedWritableRoots({
      workspaceRoot: missing,
      homedir: base,
      platform: 'linux',
      landingDirnames: ['out'],
    });

    expect(roots[0]).toBe(path.join(missing, 'out'));
    expect(fs.existsSync(missing)).toBe(false);
  });

  it('Windows 上只有落点，主目录那条照旧进不来', async () => {
    const roots = await ensureDerivedWritableRoots({
      workspaceRoot: workspace,
      homedir: base,
      platform: 'win32',
      landingDirnames: ['out', 'drafts'],
    });

    expect(roots).toEqual([path.join(workspace, 'out'), path.join(workspace, 'drafts')]);
  });

  /**
   * **落点被一个同名普通文件占着时，丢掉那个根，不要打死整轮。**
   *
   * `mkdir(recursive: true)` 对已存在的目录静默返回，对已存在的**文件**抛 `EEXIST`。
   * 而工作区常常就是用户自己的项目目录，那里有一个 `gcc -o out` 留下的、名叫 `out`
   * 的可执行文件再普通不过。抛出去的话装配那一层没有 `catch`，这个工作区从此每一次
   * 运行都在起跑前炸掉，报的还是一句与用户刚做的事毫无关系的 `EEXIST`。
   */
  it('落点被同名文件占着：丢掉那个根，其余照常，不抛', async () => {
    fs.writeFileSync(path.join(workspace, 'out'), 'build artifact');

    const roots = await ensureDerivedWritableRoots({
      workspaceRoot: workspace,
      homedir: base,
      platform: 'linux',
      landingDirnames: ['out', 'drafts'],
    });

    expect(roots).toEqual([path.join(workspace, 'drafts'), base]);
    // 用户那个文件一个字节都没动。
    expect(fs.readFileSync(path.join(workspace, 'out'), 'utf8')).toBe('build artifact');
  });

  /**
   * **建不出来的原因不止"被文件占着"，而一个都不许抛。**
   *
   * 调用链上一路没有 `catch`，一直抛到 `run-driver.ts` 的 `reportUnstarted`，最后以一句
   * 裸 errno 摆到用户屏幕上——而那一轮本来跑得动（它可能压根没打算交付任何东西）。
   * 真实形态：工作区在只读挂载卷上（`EROFS`）、macOS 上工作区落在 `~/Documents` 而
   * 客户端没拿到系统授权（`EPERM`，`stat` 过得去、`mkdir` 过不去）。
   *
   * 这里用"父目录不可写"造出 `EACCES`，它与上面那两种走的是同一条分支。
   *
   * **两种环境下造不出来，用 `skipIf` 明着跳过**（与 `test/store/doc-store.test.ts`
   * 那条同一个写法、同一个理由）：Windows 上 POSIX 权限位没有对应语义，`chmod` 对目录
   * 只映射只读属性、建子项时根本不看它；root 身份下谁都拦不住写。
   *
   * **裸 `return` 不行**：那样这条用例在被跳过的环境里报告为绿，而它唯一该守的正是
   * 那类环境之外的失败——一次假信心比没有用例更糟。
   */
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    '落点因权限建不出来时也只是丢掉那个根，不抛',
    async () => {
      const locked = path.join(base, 'locked');
      fs.mkdirSync(locked, { recursive: true });
      fs.chmodSync(locked, 0o500);
      try {
        const roots = await ensureDerivedWritableRoots({
          workspaceRoot: locked,
          homedir: base,
          platform: 'linux',
          landingDirnames: ['out', 'drafts'],
        });

        // 两个落点都建不出来 → 都不在表里；这台机器的缺省根照常给。
        expect(roots).toEqual([base]);
      } finally {
        fs.chmodSync(locked, 0o700);
      }
    },
  );

  it('目录已经在了不报错——每一轮运行都会调它一次', async () => {
    const input = {
      workspaceRoot: workspace,
      homedir: base,
      platform: 'linux',
      landingDirnames: ['out'],
    } as const;
    await ensureDerivedWritableRoots(input);

    const roots = await ensureDerivedWritableRoots(input);

    expect(fs.existsSync(roots[0] as string)).toBe(true);
  });
});
