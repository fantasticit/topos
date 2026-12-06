/**
 * **本轮改动（U07）：按轮捕获改前快照、撤销、重新应用。**
 *
 * 断言都落在磁盘上的字节：撤销之后文件回到改前、新建的文件没了；重新应用之后回到改后；
 * 本轮之后又被改过的文件原样不动。只看「状态字段变了」的用例拦不住「状态改了、文件没动」
 * 那种最坏的形态。
 */
import { execFileSync } from 'node:child_process';
import { chmod, mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { existsSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { ToposHost } from '@/host.js';
import { beginTurnChanges } from '@/turn-changes/turn-recorder.js';
import { KEEP_TURNS, listTurnChanges } from '@/turn-changes/store.js';
import { moveTurnChange, readTurnChangeView } from '@/turn-changes/turn-revert.js';
import { turnChangeMethods } from '@/turn-changes-rpc.js';

const dirs: string[] = [];
const hosts: ToposHost[] = [];

afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.dispose()));
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempDir(prefix: string): Promise<string> {
  const dir = realpathSync(await mkdtemp(path.join(os.tmpdir(), prefix)));
  dirs.push(dir);
  return dir;
}

async function openHost() {
  const home = await tempDir('topos-turn-home-');
  const root = await tempDir('topos-turn-root-');
  const host = new ToposHost({ home, homedir: home, env: {} });
  hosts.push(host);
  await host.createWorkspace('w1', 'w1', root);
  await host.createSession('s1', 'w1');
  return { host, root, workspace: await host.workspaceOf('w1') };
}

/** 一次经写前观察者的写入：先通知，再落盘——与工具面的顺序一致。 */
async function observedWrite(
  observer: { beforeWrite(path: string): Promise<void> } | undefined,
  file: string,
  contents: string,
) {
  await observer?.beforeWrite(file);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, contents);
}

describe('经写入端口的一轮', () => {
  it('撤销恢复改前内容并删掉本轮新建的文件，重新应用回到改后', async () => {
    const { host, root, workspace } = await openHost();
    await writeFile(path.join(root, 'a.txt'), '改前\n');
    const turn = await beginTurnChanges(host, {
      workspace,
      sessionId: 's1',
      runId: 'r1',
      mode: 'observed',
    });
    await observedWrite(turn.observer, path.join(root, 'a.txt'), '改后\n');
    await observedWrite(turn.observer, path.join(root, 'docs', 'new.md'), '新\n');
    await turn.finish();

    const listed = await listTurnChanges(workspace, 's1');
    expect(listed).toMatchObject([{ runId: 'r1', fileCount: 2, complete: true, state: 'applied' }]);
    const view = await readTurnChangeView(workspace, 's1', 'r1');
    expect(view.files.map((file) => [file.path, file.kind, file.skipped])).toEqual([
      ['a.txt', 'modified', false],
      ['docs/new.md', 'created', false],
    ]);

    const reverted = await moveTurnChange(workspace, 's1', 'r1', 'reverted');
    expect(reverted.state).toBe('reverted');
    expect(await readFile(path.join(root, 'a.txt'), 'utf8')).toBe('改前\n');
    expect(existsSync(path.join(root, 'docs', 'new.md'))).toBe(false);

    await moveTurnChange(workspace, 's1', 'r1', 'applied');
    expect(await readFile(path.join(root, 'a.txt'), 'utf8')).toBe('改后\n');
    expect(await readFile(path.join(root, 'docs', 'new.md'), 'utf8')).toBe('新\n');
  });

  it('本轮之后又被改过的文件标为跳过，撤销时原样不动', async () => {
    const { host, root, workspace } = await openHost();
    await writeFile(path.join(root, 'a.txt'), 'a0');
    await writeFile(path.join(root, 'b.txt'), 'b0');
    const turn = await beginTurnChanges(host, {
      workspace,
      sessionId: 's1',
      runId: 'r1',
      mode: 'observed',
    });
    await observedWrite(turn.observer, path.join(root, 'a.txt'), 'a1');
    await observedWrite(turn.observer, path.join(root, 'b.txt'), 'b1');
    await turn.finish();
    await writeFile(path.join(root, 'b.txt'), 'b2-后来改的');

    const view = await readTurnChangeView(workspace, 's1', 'r1');
    expect(view.files.filter((file) => file.skipped).map((file) => file.path)).toEqual(['b.txt']);

    await moveTurnChange(workspace, 's1', 'r1', 'reverted');
    expect(await readFile(path.join(root, 'a.txt'), 'utf8')).toBe('a0');
    expect(await readFile(path.join(root, 'b.txt'), 'utf8')).toBe('b2-后来改的');
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    '写不进某个文件时报出是哪个文件，已写回的退回原样',
    async () => {
      const { host, root, workspace } = await openHost();
      await mkdir(path.join(root, 'locked'));
      await writeFile(path.join(root, 'a.txt'), 'a0');
      await writeFile(path.join(root, 'locked', 'z.txt'), 'z0');
      const turn = await beginTurnChanges(host, {
        workspace,
        sessionId: 's1',
        runId: 'r1',
        mode: 'observed',
      });
      await observedWrite(turn.observer, path.join(root, 'a.txt'), 'a1');
      await observedWrite(turn.observer, path.join(root, 'locked', 'z.txt'), 'z1');
      await turn.finish();
      await chmod(path.join(root, 'locked', 'z.txt'), 0o444);
      await chmod(path.join(root, 'locked'), 0o555);
      try {
        await expect(moveTurnChange(workspace, 's1', 'r1', 'reverted')).rejects.toMatchObject({
          code: 'TURN_CHANGES_WRITE_FAILED',
          details: { path: 'locked/z.txt' },
        });
        expect(await readFile(path.join(root, 'a.txt'), 'utf8')).toBe('a1');
        expect((await readTurnChangeView(workspace, 's1', 'r1')).state).toBe('applied');
      } finally {
        await chmod(path.join(root, 'locked'), 0o755);
      }
    },
  );

  it('单个文件超过快照上限时整轮记为无法完整记录，撤销被拒', async () => {
    const { host, root, workspace } = await openHost();
    const big = path.join(root, 'big.bin');
    await writeFile(big, Buffer.alloc(1024 * 1024 + 1, 1));
    const turn = await beginTurnChanges(host, {
      workspace,
      sessionId: 's1',
      runId: 'r1',
      mode: 'observed',
    });
    await observedWrite(turn.observer, big, 'small');
    await turn.finish();

    expect(await listTurnChanges(workspace, 's1')).toMatchObject([
      { runId: 'r1', complete: false, fileCount: 0 },
    ]);
    await expect(moveTurnChange(workspace, 's1', 'r1', 'reverted')).rejects.toMatchObject({
      code: 'TURN_CHANGES_UNAVAILABLE',
    });
  });

  it('写了又写回原样的一轮不留改动卡；工作区外的落点不记', async () => {
    const { host, root, workspace } = await openHost();
    const outside = await tempDir('topos-turn-outside-');
    await writeFile(path.join(root, 'a.txt'), 'same');
    const turn = await beginTurnChanges(host, {
      workspace,
      sessionId: 's1',
      runId: 'r1',
      mode: 'observed',
    });
    await observedWrite(turn.observer, path.join(root, 'a.txt'), 'same');
    await observedWrite(turn.observer, path.join(outside, 'x.txt'), 'x');
    await turn.finish();

    expect(await listTurnChanges(workspace, 's1')).toEqual([]);
  });

  it('同一工作区里同时开着的另一轮也在写：标为并发，撤销被拒', async () => {
    const { host, root, workspace } = await openHost();
    const first = await beginTurnChanges(host, {
      workspace,
      sessionId: 's1',
      runId: 'r1',
      mode: 'observed',
    });
    const second = await beginTurnChanges(host, {
      workspace,
      sessionId: 's1',
      runId: 'r2',
      mode: 'observed',
    });
    await observedWrite(first.observer, path.join(root, 'a.txt'), 'a');
    await observedWrite(second.observer, path.join(root, 'b.txt'), 'b');
    await first.finish();
    await second.finish();

    const turns = await listTurnChanges(workspace, 's1');
    expect(turns.map((turn) => turn.concurrent)).toEqual([true, true]);
    await expect(moveTurnChange(workspace, 's1', 'r1', 'reverted')).rejects.toMatchObject({
      code: 'TURN_CHANGES_UNAVAILABLE',
    });
  });

  it(`每条会话只保留最近 ${String(KEEP_TURNS)} 轮`, async () => {
    const { host, root, workspace } = await openHost();
    for (let index = 0; index <= KEEP_TURNS; index += 1) {
      const turn = await beginTurnChanges(host, {
        workspace,
        sessionId: 's1',
        runId: `r${String(index)}`,
        mode: 'observed',
      });
      await observedWrite(turn.observer, path.join(root, 'a.txt'), String(index));
      await turn.finish();
    }
    const turns = await listTurnChanges(workspace, 's1');
    expect(turns).toHaveLength(KEEP_TURNS);
    expect(turns[0]?.runId).toBe('r1');
    await expect(readTurnChangeView(workspace, 's1', 'r0')).rejects.toMatchObject({
      code: 'TURN_CHANGES_NOT_FOUND',
    });
  });
});

function gitAvailable(): boolean {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function git(root: string, ...args: string[]) {
  execFileSync('git', args, { cwd: root, stdio: 'ignore' });
}

describe('不经写入端口的一轮（快照比对）', () => {
  it.skipIf(!gitAvailable())(
    '版本库工作区：命令改的、新建未跟踪的、删掉的都记下改前内容，且不碰暂存区',
    async () => {
      const { host, root, workspace } = await openHost();
      git(root, 'init', '-q');
      git(root, 'config', 'user.email', '***@***');
      git(root, 'config', 'user.name', 't');
      await writeFile(path.join(root, 'kept.txt'), 'k0\n');
      await writeFile(path.join(root, 'gone.txt'), 'g0\n');
      await writeFile(path.join(root, '.gitignore'), 'ignored/\n');
      git(root, 'add', '-A');
      git(root, 'commit', '-qm', 'init');
      await writeFile(path.join(root, 'kept.txt'), 'k-未提交\n');
      const indexBefore = await readFile(path.join(root, '.git', 'index'));

      const turn = await beginTurnChanges(host, {
        workspace,
        sessionId: 's1',
        runId: 'turn-1',
        mode: 'snapshot',
      });
      await writeFile(path.join(root, 'kept.txt'), 'k1\n');
      await rm(path.join(root, 'gone.txt'));
      await writeFile(path.join(root, 'fresh.txt'), 'f1\n');
      await mkdir(path.join(root, 'ignored'));
      await writeFile(path.join(root, 'ignored', 'cache.bin'), 'x');
      await turn.finish();

      expect(await readFile(path.join(root, '.git', 'index'))).toEqual(indexBefore);
      const view = await readTurnChangeView(workspace, 's1', 'turn-1');
      expect(view.files.map((file) => [file.path, file.kind, file.before])).toEqual([
        ['fresh.txt', 'created', null],
        ['gone.txt', 'deleted', 'g0\n'],
        ['kept.txt', 'modified', 'k-未提交\n'],
      ]);

      await moveTurnChange(workspace, 's1', 'turn-1', 'reverted');
      expect(await readFile(path.join(root, 'kept.txt'), 'utf8')).toBe('k-未提交\n');
      expect(await readFile(path.join(root, 'gone.txt'), 'utf8')).toBe('g0\n');
      expect(existsSync(path.join(root, 'fresh.txt'))).toBe(false);
    },
  );

  it.skipIf(!gitAvailable())(
    '工作区是版本库的子目录：只记子目录里的改动，路径相对工作区',
    async () => {
      const { host, root } = await openHost();
      git(root, 'init', '-q');
      const sub = path.join(root, 'pkg');
      await mkdir(sub);
      await writeFile(path.join(sub, 'in.txt'), 'i0');
      await host.createWorkspace('w2', 'w2', sub);
      await host.createSession('s2', 'w2');
      const workspace = await host.workspaceOf('w2');
      const turn = await beginTurnChanges(host, {
        workspace,
        sessionId: 's2',
        runId: 'turn-1',
        mode: 'snapshot',
      });
      await writeFile(path.join(sub, 'in.txt'), 'i1');
      await writeFile(path.join(root, 'outside.txt'), 'o');
      await turn.finish();

      const view = await readTurnChangeView(workspace, 's2', 'turn-1');
      expect(view.files.map((file) => [file.path, file.before])).toEqual([['in.txt', 'i0']]);
    },
  );

  it('不是版本库的工作区：知道改过，留不下改前内容，记为无法完整记录', async () => {
    const { host, root, workspace } = await openHost();
    await writeFile(path.join(root, 'a.txt'), 'a0');
    const turn = await beginTurnChanges(host, {
      workspace,
      sessionId: 's1',
      runId: 'turn-1',
      mode: 'snapshot',
    });
    await writeFile(path.join(root, 'b.txt'), 'b');
    await turn.finish();

    expect(await listTurnChanges(workspace, 's1')).toMatchObject([
      { runId: 'turn-1', complete: false, fileCount: 0 },
    ]);
  });

  it('什么都没改的一轮不留改动卡', async () => {
    const { host, root, workspace } = await openHost();
    await writeFile(path.join(root, 'a.txt'), 'a0');
    const turn = await beginTurnChanges(host, {
      workspace,
      sessionId: 's1',
      runId: 'turn-1',
      mode: 'snapshot',
    });
    await turn.finish();
    expect(await listTurnChanges(workspace, 's1')).toEqual([]);
  });
});

describe('控制面', () => {
  it('列出、取一轮、撤销、重新应用都按会话所在工作区落地', async () => {
    const { host, root, workspace } = await openHost();
    await writeFile(path.join(root, 'a.txt'), 'a0');
    const turn = await beginTurnChanges(host, {
      workspace,
      sessionId: 's1',
      runId: 'r1',
      mode: 'observed',
    });
    await observedWrite(turn.observer, path.join(root, 'a.txt'), 'a1');
    await turn.finish();
    const params = { workspaceId: 'w1', sessionId: 's1', runId: 'r1' };

    const listed = await turnChangeMethods['session.changes.list'](host, params);
    expect(listed.turns.map((one) => one.runId)).toEqual(['r1']);
    await turnChangeMethods['session.changes.revert'](host, params);
    expect(await readFile(path.join(root, 'a.txt'), 'utf8')).toBe('a0');
    const back = await turnChangeMethods['session.changes.reapply'](host, params);
    expect(back.state).toBe('applied');
    expect(await readFile(path.join(root, 'a.txt'), 'utf8')).toBe('a1');
  });
});
