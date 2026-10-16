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

import {
  defaultWritableRootsFor,
  ensureRunWritableRoots,
  ensureWritableRootsByMode,
  writableRootsByModeFor,
} from '@/node/writable-roots.js';

const HOME = '/Users/someone';

describe('缺省可写集合', () => {
  it('POSIX 上放开整个用户主目录', () => {
    expect(defaultWritableRootsFor({ platform: 'darwin', homedir: HOME })).toEqual([HOME]);
    expect(defaultWritableRootsFor({ platform: 'linux', homedir: HOME })).toEqual([HOME]);
  });

  it('Windows 上不把整个用户主目录作为缺省可写根', () => {
    expect(defaultWritableRootsFor({ platform: 'win32', homedir: 'C:\\Users\\someone' })).toEqual(
      [],
    );
  });
});

describe('没有落点时按档位分的额外可写根', () => {
  it('只读档为空，可写档为平台缺省——主目录不进只读档', () => {
    expect(writableRootsByModeFor({ platform: 'darwin', homedir: HOME })).toEqual({
      readOnly: [],
      workspaceWrite: [HOME],
    });
    expect(writableRootsByModeFor({ platform: 'win32', homedir: 'C:\\Users\\someone' })).toEqual({
      readOnly: [],
      workspaceWrite: [],
    });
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
    const roots = await ensureWritableRootsByMode({
      workspaceRoot: workspace,
      homedir: base,
      platform: 'darwin',
      landingDirnames: ['out', 'drafts'],
    });

    expect(roots.readOnly).toEqual([path.join(workspace, 'out'), path.join(workspace, 'drafts')]);
    expect(roots.workspaceWrite).toEqual([...roots.readOnly, base]);
  });

  /**
   * **这一条守的是 Linux 上那个"全新工作区里派出去的每条命令都起不来"的洞**：
   * bwrap 对不存在的 `--bind` source 直接 `die()`，而 macOS 的 seatbelt 不在乎
   * ——也就是说这条回归在本机跑不出来，只能靠断言。
   */
  it('目录真的被建出来了——可写根不许指向一个不存在的地方', async () => {
    const roots = await ensureWritableRootsByMode({
      workspaceRoot: workspace,
      homedir: base,
      platform: 'linux',
      landingDirnames: ['out', 'drafts'],
    });

    for (const root of roots.readOnly) {
      expect(fs.statSync(root).isDirectory()).toBe(true);
    }
  });

  it('目录名由调用方给——宿主配了别的名字，落点跟着走', async () => {
    const roots = await ensureWritableRootsByMode({
      workspaceRoot: workspace,
      homedir: base,
      platform: 'linux',
      landingDirnames: ['deliverables'],
    });

    expect(roots.readOnly).toEqual([path.join(workspace, 'deliverables')]);
    expect(roots.workspaceWrite).toEqual([path.join(workspace, 'deliverables'), base]);
    expect(fs.existsSync(path.join(workspace, 'deliverables'))).toBe(true);
    expect(fs.existsSync(path.join(workspace, 'out'))).toBe(false);
  });

  /**
   * 工作区根被用户挪走时**一个目录都不建**：`recursive: true` 会把根一路建回来，
   * 而那只会让这一轮看着正常地跑起来，然后在别处以说不清的方式失败。
   */
  it('工作区根不在盘上时不重建，也不发布不存在的可写根', async () => {
    const missing = path.join(base, 'moved-away');

    const roots = await ensureWritableRootsByMode({
      workspaceRoot: missing,
      homedir: base,
      platform: 'linux',
      landingDirnames: ['out'],
    });

    expect(roots.readOnly).toEqual([]);
    expect(roots.workspaceWrite).toEqual([base]);
    expect(fs.existsSync(missing)).toBe(false);
  });

  it('Windows 上只有落点，主目录那条照旧进不来', async () => {
    const roots = await ensureWritableRootsByMode({
      workspaceRoot: workspace,
      homedir: base,
      platform: 'win32',
      landingDirnames: ['out', 'drafts'],
    });

    expect(roots.readOnly).toEqual([path.join(workspace, 'out'), path.join(workspace, 'drafts')]);
    expect(roots.workspaceWrite).toEqual(roots.readOnly);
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
    fs.writeFileSync(path.join(workspace, 'out'), 'build output');

    const roots = await ensureWritableRootsByMode({
      workspaceRoot: workspace,
      homedir: base,
      platform: 'linux',
      landingDirnames: ['out', 'drafts'],
    });

    expect(roots.readOnly).toEqual([path.join(workspace, 'drafts')]);
    expect(roots.workspaceWrite).toEqual([path.join(workspace, 'drafts'), base]);
    // 用户那个文件一个字节都没动。
    expect(fs.readFileSync(path.join(workspace, 'out'), 'utf8')).toBe('build output');
  });

  it('落点符号链接逃出工作区时丢掉该根，不授权链接目标，也不阻断整轮', async () => {
    const outside = path.join(base, 'outside');
    fs.mkdirSync(outside);
    fs.symlinkSync(outside, path.join(workspace, 'out'));

    const roots = await ensureWritableRootsByMode({
      workspaceRoot: workspace,
      homedir: base,
      platform: 'linux',
      landingDirnames: ['out', 'drafts'],
    });

    expect(roots.readOnly).toEqual([path.join(workspace, 'drafts')]);
    expect(roots.workspaceWrite).toEqual([path.join(workspace, 'drafts'), base]);
    expect(roots.readOnly).not.toContain(outside);
  });

  it('落点符号链接改指工作区内其他目录时也丢掉，不把只读授权转给源码目录', async () => {
    const source = path.join(workspace, 'src');
    fs.mkdirSync(source);
    fs.symlinkSync(source, path.join(workspace, 'out'), 'dir');

    const roots = await ensureWritableRootsByMode({
      workspaceRoot: workspace,
      homedir: base,
      platform: 'linux',
      landingDirnames: ['out'],
    });

    expect(roots.readOnly).toEqual([]);
    expect(roots.workspaceWrite).toEqual([base]);
  });

  it('落点的既有父段逃出工作区时不在链接目标里创建任何目录', async () => {
    const outside = path.join(base, 'outside');
    fs.mkdirSync(outside);
    fs.symlinkSync(outside, path.join(workspace, 'linked'));

    const roots = await ensureWritableRootsByMode({
      workspaceRoot: workspace,
      homedir: base,
      platform: 'linux',
      landingDirnames: ['linked/nested'],
    });

    expect(roots.readOnly).toEqual([]);
    expect(roots.workspaceWrite).toEqual([base]);
    expect(fs.existsSync(path.join(outside, 'nested'))).toBe(false);
  });

  it('父段在校验后、创建前被替换时不授权，并回滚本次在工作区外新建的空目录', async () => {
    const parent = path.join(workspace, 'parent');
    const parked = path.join(workspace, 'parent-parked');
    const outside = path.join(base, 'outside');
    fs.mkdirSync(parent);
    fs.mkdirSync(outside);
    let swapped = false;

    const roots = await ensureWritableRootsByMode(
      {
        workspaceRoot: workspace,
        homedir: base,
        platform: 'linux',
        landingDirnames: ['parent/nested'],
      },
      {
        beforeCreate: async (candidate) => {
          if (!swapped && candidate === path.join(parent, 'nested')) {
            swapped = true;
            await fs.promises.rename(parent, parked);
            await fs.promises.symlink(
              outside,
              parent,
              process.platform === 'win32' ? 'junction' : 'dir',
            );
          }
        },
      },
    );

    expect(swapped).toBe(true);
    expect(roots.readOnly).toEqual([]);
    expect(roots.workspaceWrite).toEqual([base]);
    expect(fs.existsSync(path.join(outside, 'nested'))).toBe(false);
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
        const roots = await ensureWritableRootsByMode({
          workspaceRoot: locked,
          homedir: base,
          platform: 'linux',
          landingDirnames: ['out', 'drafts'],
        });

        // 两个落点都建不出来 → 都不在表里；这台机器的缺省根照常给。
        expect(roots.readOnly).toEqual([]);
        expect(roots.workspaceWrite).toEqual([base]);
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
    await ensureWritableRootsByMode(input);

    const roots = await ensureWritableRootsByMode(input);

    expect(fs.existsSync(roots.readOnly[0] as string)).toBe(true);
  });

  it.each([
    ['主目录内', (root: string) => path.join(root, 'home', 'workspace')],
    ['主目录外', (root: string) => path.join(root, 'workspace')],
  ] as const)('无论工作区在%s，只读档都不继承主目录，写入档才继承', async (_label, rootOf) => {
    const homedir = path.join(base, 'home');
    const workspaceRoot = rootOf(base);
    fs.mkdirSync(homedir, { recursive: true });
    fs.mkdirSync(workspaceRoot, { recursive: true });

    const roots = await ensureWritableRootsByMode({
      workspaceRoot,
      homedir,
      platform: 'linux',
      landingDirnames: ['out'],
    });

    expect(roots.readOnly).toEqual([path.join(workspaceRoot, 'out')]);
    expect(roots.readOnly).not.toContain(homedir);
    expect(roots.workspaceWrite).toEqual([path.join(workspaceRoot, 'out'), homedir]);
  });
});

/**
 * **一轮运行的落点何时建**（`topos-readonly-write-boundary` §3.4 做法 B）：本轮可能只读、
 * 或有派生运行 owner 时才建；可写档且无派生运行时不建，主运行拿平台缺省。
 */
describe('一轮运行的额外可写根', () => {
  let base = '';
  let workspace = '';

  beforeEach(() => {
    base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'topos-run-roots-')));
    workspace = path.join(base, 'files');
    fs.mkdirSync(workspace, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(base, { recursive: true, force: true });
  });

  function inputOf(delegated: boolean, readOnly: boolean, landingDirnames = ['out']) {
    return {
      workspaceRoot: workspace,
      homedir: base,
      platform: 'linux',
      landingDirnames,
      delegated,
      readOnly,
    };
  }

  it.each([
    ['只读主运行、无派生运行', false, true, [true, false]],
    ['可写主运行、有派生运行', true, false, [true, true]],
    ['只读主运行、有派生运行', true, true, [true, true]],
    ['可写主运行、无派生运行', false, false, [false, false]],
  ] as const)('%s：落点建没建、派生运行拿没拿到', async (_label, delegated, readOnly, expected) => {
    const roots = await ensureRunWritableRoots(inputOf(delegated, readOnly));

    expect([fs.existsSync(path.join(workspace, 'out')), roots.delegated !== undefined]).toEqual(
      expected,
    );
  });

  it('只读主运行拿到落点作为只读档，主目录只在可写档', async () => {
    const roots = await ensureRunWritableRoots(inputOf(false, true));

    expect(roots.main).toEqual({
      readOnly: [path.join(workspace, 'out')],
      workspaceWrite: [path.join(workspace, 'out'), base],
      workspaceRootIdentity: workspace,
    });
  });

  it('不建落点时主运行拿平台缺省：只读档为空', async () => {
    const roots = await ensureRunWritableRoots(inputOf(false, false));

    expect(roots.main).toEqual({ readOnly: [], workspaceWrite: [base] });
  });

  it('只读但没有任何落点声明：不建、不发布', async () => {
    const roots = await ensureRunWritableRoots(inputOf(false, true, []));

    expect(roots.main).toEqual({ readOnly: [], workspaceWrite: [base] });
  });
});
