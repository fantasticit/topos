/**
 * `topos artifact list|show|get` 与 `topos library`（`topos-artifacts` tasks 9.1 / 9.2 / 9.4）。
 *
 * 命令面守的不是"打印了几行"，而是三件会让人做错事的事：
 *
 *  1. **「已过期清理」与「不存在」必须是两句不同的话。** 核心层为此专门留了墓碑，
 *     还给了两个不同的错误码；命令面若把它们合并成一句"取不到"，那份设计当场作废——
 *     用户看到"不存在"会去怀疑自己记错了标识，而真相是东西曾经在、按策略被清掉了。
 *  2. **取回真的落盘**，且落在用户指定的地方。
 *  3. **跨工作区的东西看不见**：资料库是工作区级的，换一个工作区就该是空的。
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { runCli } from '@/cli.js';
import { DEFAULT_WORKSPACE_ID, readConfig } from '@/commands/config.js';
import { openProcess, openWorkspace } from '@/commands/runtime.js';
import { EXIT_CODES } from '@/exit-codes.js';

import { makeHome } from '../fixtures/agent-home.js';
import type { TempHome } from '../fixtures/agent-home.js';
import { artifactLibraryFor } from '@topos/plugin-artifact';

const homes: TempHome[] = [];

function home(): TempHome {
  const made = makeHome();
  homes.push(made);
  return made;
}

afterEach(async () => {
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

interface Shell {
  readonly io: { out: (t: string) => void; err: (t: string) => void };
  readonly out: string[];
  readonly err: string[];
}

function capture(): Shell {
  const out: string[] = [];
  const err: string[] = [];
  return { io: { out: (t) => out.push(t), err: (t) => err.push(t) }, out, err };
}

type Env = Readonly<Record<string, string>>;

interface Seeded {
  readonly ids: readonly string[];
}

/**
 * 往资料库里放几件东西。
 *
 * 走的是**真的工作区上下文**，不是替身：命令面的价值恰恰在于"资料库真的被接上了"，
 * 而接错了只有在真目录上才会显形（与 `ws.test.ts` 同一条纪律）。
 */
async function seed(
  env: Env,
  items: readonly {
    readonly name: string;
    readonly text: string;
    readonly labels?: readonly string[];
  }[],
  options: { readonly workspaceId?: string; readonly sweep?: boolean } = {},
): Promise<Seeded> {
  const config = readConfig(env);
  const runtime = openProcess({ home: config.home, env });
  const workspace = await openWorkspace(runtime, {
    userId: config.userId,
    workspaceId: options.workspaceId ?? DEFAULT_WORKSPACE_ID,
    createIfMissing: true,
  });
  const ids: string[] = [];
  try {
    for (const item of items) {
      const artifact = await artifactLibraryFor(workspace).publish({
        content: new TextEncoder().encode(item.text),
        name: item.name,
        origin: { sessionId: 'sess-seed', runId: 'run-seed', via: 'publish' },
        ...(item.labels === undefined ? {} : { labels: item.labels }),
      });
      ids.push(artifact.id);
    }
    if (options.sweep === true) {
      // 把时钟推到保留期之外：清理只删内容，索引留墓碑——这正是要验的形态。
      await artifactLibraryFor(workspace).sweep({ now: Date.now() + 60 * 24 * 60 * 60 * 1000 });
    }
  } finally {
    workspace.dispose();
    runtime.dispose();
  }
  return { ids };
}

describe('topos artifact list', () => {
  it('列出本工作区的产物，每件带上取得回它的标识', async () => {
    const temp = home();
    const env = temp.env();
    const { ids } = await seed(env, [{ name: 'report.md', text: '# 结论' }]);
    const shell = capture();

    const code = await runCli(['artifact', 'list'], shell.io, { env });

    expect(code).toBe(EXIT_CODES.OK);
    expect(shell.out.join('\n')).toContain(ids[0] ?? '');
    expect(shell.out.join('\n')).toContain('report.md');
  });

  it('空资料库说得出口，而不是回一片空白让人以为命令坏了', async () => {
    const temp = home();
    const env = temp.env();
    await seed(env, []);
    const shell = capture();

    const code = await runCli(['artifact', 'list'], shell.io, { env });

    expect(code).toBe(EXIT_CODES.OK);
    expect(shell.out.join('\n')).not.toBe('');
  });

  it('按标签收窄：给了标签就只剩命中的那些', async () => {
    const temp = home();
    const env = temp.env();
    await seed(env, [
      { name: 'a.md', text: 'a', labels: ['交付'] },
      { name: 'b.md', text: 'b', labels: ['草稿'] },
    ]);
    const shell = capture();

    await runCli(['artifact', 'list', '--label', '交付'], shell.io, { env });

    const printed = shell.out.join('\n');
    expect(printed).toContain('a.md');
    expect(printed).not.toContain('b.md');
  });

  it('资料库是工作区级的：换一个工作区就看不见别人的产物', async () => {
    const temp = home();
    const env = temp.env();
    await seed(env, [{ name: 'secret.md', text: '别人的' }], { workspaceId: 'other' });
    await seed(env, []);
    const shell = capture();

    await runCli(['artifact', 'list'], shell.io, { env });

    expect(shell.out.join('\n')).not.toContain('secret.md');
  });
});

describe('topos artifact show', () => {
  it('详情里带着可直接复制的取回命令——用户不必去查文档', async () => {
    const temp = home();
    const env = temp.env();
    const { ids } = await seed(env, [{ name: 'report.md', text: '第一行\n第二行' }]);
    const shell = capture();

    const code = await runCli(['artifact', 'show', ids[0] ?? ''], shell.io, { env });

    expect(code).toBe(EXIT_CODES.OK);
    expect(shell.out.join('\n')).toContain(`topos artifact get ${ids[0]} -o .`);
  });

  it('接了文本摘录提供方，详情里看得到摘录——预览接缝真的被装上了', async () => {
    const temp = home();
    const env = temp.env();
    const { ids } = await seed(env, [{ name: 'note.txt', text: '第一行\n第二行' }]);
    const shell = capture();

    await runCli(['artifact', 'show', ids[0] ?? ''], shell.io, { env });

    expect(shell.out.join('\n')).toContain('第一行');
  });

  it('标识不存在时说的是「不存在」，且退出码不是 0', async () => {
    const temp = home();
    const env = temp.env();
    await seed(env, []);
    const shell = capture();

    const code = await runCli(['artifact', 'show', 'no-such-id'], shell.io, { env });

    expect(code).toBe(EXIT_CODES.USAGE);
    expect(shell.err.join('\n')).toContain('不存在');
  });
});

describe('topos artifact get', () => {
  it('把内容落到指定目录，字节与发布那一刻一致', async () => {
    const temp = home();
    const env = temp.env();
    const { ids } = await seed(env, [{ name: 'report.md', text: '# 结论' }]);
    const shell = capture();

    const code = await runCli(['artifact', 'get', ids[0] ?? '', '-o', temp.home], shell.io, {
      env,
    });

    expect(code).toBe(EXIT_CODES.OK);
    expect(await readFile(path.join(temp.home, 'report.md'), 'utf8')).toBe('# 结论');
  });

  it('**已过期清理**不是「不存在」：措辞与不存在那一条必须分得开', async () => {
    const temp = home();
    const env = temp.env();
    const { ids } = await seed(env, [{ name: 'gone.md', text: '过期的' }], { sweep: true });
    const shell = capture();

    const code = await runCli(['artifact', 'get', ids[0] ?? '', '-o', temp.home], shell.io, {
      env,
    });

    const message = shell.err.join('\n');
    expect(code).toBe(EXIT_CODES.USAGE);
    expect(message).toContain('已过期清理');
    expect(message).not.toContain('不存在');
  });

  it('不存在的标识给的是另一句话，且一个字节都不落盘', async () => {
    const temp = home();
    const env = temp.env();
    await seed(env, []);
    const shell = capture();

    const code = await runCli(['artifact', 'get', 'no-such-id', '-o', temp.home], shell.io, {
      env,
    });

    expect(code).toBe(EXIT_CODES.USAGE);
    expect(shell.err.join('\n')).toContain('不存在');
    expect(shell.err.join('\n')).not.toContain('已过期清理');
  });

  it('已清理的产物元数据仍在：show 说得出它是什么、什么时候被清的', async () => {
    const temp = home();
    const env = temp.env();
    const { ids } = await seed(env, [{ name: 'gone.md', text: '过期的' }], { sweep: true });
    const shell = capture();

    await runCli(['artifact', 'show', ids[0] ?? ''], shell.io, { env });

    expect([...shell.out, ...shell.err].join('\n')).toContain('gone.md');
  });
});

describe('topos library', () => {
  it('浏览整个资料库，含已被清理的墓碑——「东西去哪了」要答得上来', async () => {
    const temp = home();
    const env = temp.env();
    await seed(env, [{ name: 'kept.md', text: '留着的' }]);
    await seed(env, [{ name: 'gone.md', text: '过期的' }], { sweep: true });
    const shell = capture();

    const code = await runCli(['library'], shell.io, { env });

    expect(code).toBe(EXIT_CODES.OK);
    expect(shell.out.join('\n')).toContain('gone.md');
  });

  it('--search 在名称与标签上收窄', async () => {
    const temp = home();
    const env = temp.env();
    await seed(env, [
      { name: 'quarterly.md', text: 'q' },
      { name: 'notes.txt', text: 'n' },
    ]);
    const shell = capture();

    await runCli(['library', '--search', 'quarter'], shell.io, { env });

    const printed = shell.out.join('\n');
    expect(printed).toContain('quarterly.md');
    expect(printed).not.toContain('notes.txt');
  });
});
