/**
 * **新建工作空间的缺省落点是 `~/topos/<id>`，由宿主传进来。**
 *
 * 它是用户实际干活的那片目录——写代码、放素材、收产物。放在 `~/.topos` 里面不行：
 * 那是配置与审计链的地方，是**隐藏目录**，用户在文件管理器里找不到自己的东西，而
 * 「我做的文件在哪」是他每天都要问的问题。
 *
 * ## 为什么不让 core 自己推
 *
 * 试过。代价立刻显形：任何只给了临时 `home` 的调用方（测试、嵌入式宿主）都会
 * 莫名其妙地往**真实的**用户主目录写文件——十二条既有用例因此变红，且真的在
 * 开发者的 `~` 下建出了目录并写进了东西。库不该碰调用方没交给它的地方；
 * `~/topos` 是部署决策，宿主调 `defaultWorkspaceRoot` 拿到它再作为 `root` 传进来。
 *
 * ## 只在新建时登记
 *
 * 落点写进 `config.json`。不写的话下次打开会退回内置落点：用户在界面上选的那个
 * 文件夹第二次打开就"消失"了——里面的东西还在盘上，但 agent 再也看不到它们。
 *
 * 已经存在的工作区**一个字都不动**：给它们换根等于让已有文件凭空消失。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  createProcessContext,
  defaultWorkspaceRoot,
  openWorkspaceContext,
  readSystemConfig,
  registerWorkspaceEntry,
  writeSystemConfig,
} from '@/composition';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempDir(prefix: string): Promise<string> {
  const made = await mkdtemp(path.join(os.tmpdir(), prefix));
  dirs.push(made);
  return made;
}

/** 造一个进程上下文。**homedir 指到临时目录**：绝不让用例碰真实的 `~`。 */
async function openFresh() {
  const homedir = await tempDir('topos-dwr-homedir-');
  const home = await tempDir('topos-dwr-agenthome-');
  return { homedir, home, process: createProcessContext({ home, homedir }) };
}

describe('缺省落点', () => {
  it('就是 `<用户主目录>/topos/<id>`——不是 `.topos` 里面那个隐藏目录', () => {
    expect(defaultWorkspaceRoot('/Users/某人', 'w1')).toBe(path.join('/Users/某人', 'topos', 'w1'));
  });

  /*
   * 原来这条与上一条**入参完全相同**（`'w1'`），不可能独立失败。
   *
   * 而它想守的那件事其实**不成立**：`path.join` 老老实实拼接，
   * `defaultWorkspaceRoot('/h', '../../etc')` 真的返回 `/etc`。所以判据只能落在
   * "调用方必须先校验"上——命令行那一侧已经补了 `assertSafePathSegment`
   * （见 `topos-cli` 的 `ws-guard.test.ts`）。这里如实钉住这个函数的真实契约。
   */
  it('它自己不做安全校验——`..` 会一路拼出去，调用方必须先验', () => {
    expect(defaultWorkspaceRoot('/h', '../../etc')).toBe(path.resolve('/etc'));
  });
});

/** 宿主建工作空间时该做的那两步：算出缺省落点、作为 `root` 传进去。 */
async function createLikeHost(
  runtime: ReturnType<typeof createProcessContext>,
  workspaceId: string,
) {
  return openWorkspaceContext(runtime, {
    userId: 'u1',
    workspaceId,
    createIfMissing: true,
    root: defaultWorkspaceRoot(runtime.homedir, workspaceId),
  });
}

describe('新建工作空间', () => {
  it('沙箱根落在 ~/topos/<id>，不是内置的 <wsid>/files', async () => {
    const { homedir, process: runtime } = await openFresh();
    try {
      const ws = await createLikeHost(runtime, 'w1');
      try {
        // 不写死整条：`root` 走 realpath 防软链绕过边界，而 tmpdir 本身是软链。
        expect(ws.scope.root).toContain(path.join('topos', 'w1'));
        expect(ws.scope.root).toContain(path.basename(homedir));
      } finally {
        ws.dispose();
      }
    } finally {
      runtime.dispose();
    }
  });

  it('落点登记进 config.json——不登记的话每次打开都要重推一遍', async () => {
    const { homedir, process: runtime } = await openFresh();
    try {
      const ws = await createLikeHost(runtime, 'w1');
      ws.dispose();

      const config = await readSystemConfig(runtime.docs);
      const entry = config.workspaces.find((one) => one.id === 'w1');
      expect(entry?.root).toContain(path.join('topos', 'w1'));
      expect(entry?.root).toContain(path.basename(homedir));
    } finally {
      runtime.dispose();
    }
  });

  it('日志仍在 AGENT_HOME 下——只有可写的那片跟着用户走', async () => {
    const { process: runtime } = await openFresh();
    try {
      const ws = await createLikeHost(runtime, 'w1');
      try {
        expect(ws.scope.paths.sessions).toContain(path.join('workspaces', 'w1'));
        expect(ws.scope.paths.sessions.startsWith(ws.scope.root)).toBe(false);
      } finally {
        ws.dispose();
      }
    } finally {
      runtime.dispose();
    }
  });
});

describe('已经存在的工作空间', () => {
  it('**一个字都不动**——换根等于让它已有的文件凭空消失', async () => {
    const { process: runtime } = await openFresh();
    try {
      // 第一次打开：此刻还没有缺省落点这回事（模拟升级前建的工作区）。
      const first = await openWorkspaceContext(runtime, {
        userId: 'u1',
        workspaceId: '老的',
        createIfMissing: true,
        root: runtime.layout.workspace('u1', '老的').files,
      });
      first.dispose();
      // 把登记抹掉，剩下一个"有清单、没登记"的老工作区。
      const config = await readSystemConfig(runtime.docs);
      await writeSystemConfig(runtime.docs, {
        ...config,
        workspaces: config.workspaces.filter((one) => one.id !== '老的'),
      });

      const again = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: '老的' });
      try {
        expect(again.scope.root).toContain(path.join('老的', 'files'));
      } finally {
        again.dispose();
      }
    } finally {
      runtime.dispose();
    }
  });
});

describe('优先级', () => {
  it('已登记的压过缺省——用户挪过目录就该以登记为准', async () => {
    const { process: runtime } = await openFresh();
    const mine = await tempDir('topos-dwr-mine-');
    try {
      await writeSystemConfig(
        runtime.docs,
        registerWorkspaceEntry(await readSystemConfig(runtime.docs), {
          id: 'w2',
          name: 'x',
          root: mine,
        }),
      );

      const ws = await openWorkspaceContext(runtime, {
        userId: 'u1',
        workspaceId: 'w2',
        createIfMissing: true,
      });
      try {
        expect(ws.scope.root).toContain(path.basename(mine));
      } finally {
        ws.dispose();
      }
    } finally {
      runtime.dispose();
    }
  });

  it('新建时给的 root 会被登记——用户选的文件夹不该第二次打开就消失', async () => {
    const { process: runtime } = await openFresh();
    const mine = await tempDir('topos-dwr-chosen-');
    try {
      const first = await openWorkspaceContext(runtime, {
        userId: 'u1',
        workspaceId: 'w3',
        createIfMissing: true,
        root: mine,
      });
      first.dispose();

      // 第二次打开不再给 root：登记过的话它仍指向用户选的那个文件夹。
      const again = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w3' });
      try {
        expect(again.scope.root).toContain(path.basename(mine));
      } finally {
        again.dispose();
      }
    } finally {
      runtime.dispose();
    }
  });

  it('打开**已存在**的工作区时给 root 只管这一次——不改写登记', async () => {
    const { process: runtime } = await openFresh();
    const once = await tempDir('topos-dwr-once-');
    try {
      const first = await openWorkspaceContext(runtime, {
        userId: 'u1',
        workspaceId: 'w4',
        createIfMissing: true,
      });
      const registered = first.scope.root;
      first.dispose();

      const temporary = await openWorkspaceContext(runtime, {
        userId: 'u1',
        workspaceId: 'w4',
        root: once,
      });
      try {
        expect(temporary.scope.root).toContain(path.basename(once));
      } finally {
        temporary.dispose();
      }

      // 一次性的指定不该变成长期配置。
      const config = await readSystemConfig(runtime.docs);
      expect(config.workspaces.find((one) => one.id === 'w4')?.root).toBe(registered);
    } finally {
      runtime.dispose();
    }
  });
});
