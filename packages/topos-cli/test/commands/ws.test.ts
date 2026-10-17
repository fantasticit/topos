/**
 * `topos ws list|use|new`（tasks 5.6）。
 *
 * 工作区是**运行的落点**：会话日志、扩展能力、沙箱边界全都随它走。因此本文件守的
 * 不是"命令打印了几行"，而是三条会让人跑错地方的事：
 *
 *  1. **`use` 一个不存在的工作区必须被拒**，而且拒了之后**不留痕迹**——
 *     允许它，等于把一次拼写错误存成持久的默认值，此后每条命令都跑到别处去。
 *  2. **选中项走 `DocStore` 接缝**，不是自己 `writeFile`。第一个换存储后端的部署
 *     才会发现有一份文件凭空留在本地盘上，而那时它已经被当成"正常"很久了。
 *  3. **环境变量压过选中项**：`TOPOS_WORKSPACE` 是这一条命令上的话，
 *     `ws use` 是上一次的话，谁说得更近听谁的。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { runCli } from '@/cli.js';
import { DEFAULT_WORKSPACE_ID, ENV_KEYS, readConfig } from '@/commands/config.js';
import { openProcess } from '@/commands/runtime.js';
import { SELECTION_DOC_KEY, readSelection, resolveWorkspaceId, wsCommand } from '@/commands/ws.js';
import { EXIT_CODES } from '@/exit-codes.js';

import { makeHome } from '../fixtures/agent-home.js';
import type { TempHome } from '../fixtures/agent-home.js';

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

/** 在一个临时进程上下文里问一句，问完就撤——命令自己也是这么干的。 */
async function withRuntime<T>(
  env: Env,
  body: (runtime: ReturnType<typeof openProcess>) => Promise<T>,
): Promise<T> {
  const runtime = openProcess({ home: readConfig(env).home, env });
  try {
    return await body(runtime);
  } finally {
    runtime.dispose();
  }
}

/** `ws list` 打出来的那一列 id（去掉当前项标记）。 */
function listedIds(lines: readonly string[]): readonly string[] {
  return lines.map((line) => line.slice(2));
}

/** 带 `*` 标记的那一个，即"这台机器现在会用的工作区"。 */
function markedId(lines: readonly string[]): string | undefined {
  return lines.find((line) => line.startsWith('*'))?.slice(2);
}

describe('列举', () => {
  it('一个都没有时给的是可操作的下一步，而不是一片空白', async () => {
    const shell = capture();
    const code = await wsCommand({ action: 'list' }, { io: shell.io, env: home().env() });

    expect(code).toBe(EXIT_CODES.OK);
    expect(shell.out.join('')).toContain('topos ws new');
  });

  it('新建之后就能被列出来，且当前项标在它身上', async () => {
    const env = home().env();
    await runCli(['ws', 'new', 'alpha'], capture().io, { env });
    await runCli(['ws', 'new', 'bravo'], capture().io, { env });
    await runCli(['ws', 'use', 'bravo'], capture().io, { env });

    const shell = capture();
    await runCli(['ws', 'list'], shell.io, { env });

    expect([...listedIds(shell.out)].sort()).toEqual(['alpha', 'bravo']);
    expect(markedId(shell.out)).toBe('bravo');
  });

  it('没选过时当前项落在内置默认上——不确定时不乱指', async () => {
    const env = home().env();
    await runCli(['ws', 'new', DEFAULT_WORKSPACE_ID], capture().io, { env });

    const shell = capture();
    await runCli(['ws', 'list'], shell.io, { env });

    expect(markedId(shell.out)).toBe(DEFAULT_WORKSPACE_ID);
  });
});

describe('切换', () => {
  it('切到不存在的工作区被拒，退出码是配置错误而不是成功', async () => {
    const shell = capture();
    const code = await wsCommand(
      { action: 'use', workspaceId: 'never-created' },
      { io: shell.io, env: home().env() },
    );

    expect(code).toBe(EXIT_CODES.USAGE);
    expect(shell.out).toEqual([]);
  });

  it('被拒的那次切换**什么都没留下**：选中项仍是之前的那个', async () => {
    const env = home().env();
    await runCli(['ws', 'new', 'real-one'], capture().io, { env });
    await runCli(['ws', 'use', 'real-one'], capture().io, { env });

    await runCli(['ws', 'use', 'typo-one'], capture().io, { env });

    const selected = await withRuntime(env, (runtime) => readSelection(runtime));
    // 存下一次拼写错误，此后每条命令都会跑到一个不存在的工作区去。
    expect(selected).toBe('real-one');
  });

  it('选中项落在 `DocStore` 上，不是命令行自己往盘上写的一份文件', async () => {
    const env = home().env();
    await runCli(['ws', 'new', 'kept'], capture().io, { env });
    await runCli(['ws', 'use', 'kept'], capture().io, { env });

    const raw = await withRuntime(env, (runtime) => runtime.docs.read(SELECTION_DOC_KEY));

    expect(JSON.parse(raw ?? 'null')).toEqual({ workspaceId: 'kept' });
  });

  it('切换之后，后续命令解析出来的就是它', async () => {
    const env = home().env();
    await runCli(['ws', 'new', 'chosen'], capture().io, { env });
    await runCli(['ws', 'use', 'chosen'], capture().io, { env });

    expect(await withRuntime(env, (runtime) => resolveWorkspaceId(runtime, env))).toBe('chosen');
  });
});

describe('优先级与容错', () => {
  it('环境变量压过选中项——这一条命令上的话比上一次的话更近', async () => {
    const base = home().env();
    await runCli(['ws', 'new', 'selected'], capture().io, { env: base });
    await runCli(['ws', 'use', 'selected'], capture().io, { env: base });
    const env = { ...base, [ENV_KEYS.workspace]: 'from-env' };

    expect(await withRuntime(env, (runtime) => resolveWorkspaceId(runtime, env))).toBe('from-env');
  });

  it('空白的环境变量不算指定——它压不过选中项', async () => {
    const base = home().env();
    await runCli(['ws', 'new', 'selected'], capture().io, { env: base });
    await runCli(['ws', 'use', 'selected'], capture().io, { env: base });
    const env = { ...base, [ENV_KEYS.workspace]: '   ' };

    expect(await withRuntime(env, (runtime) => resolveWorkspaceId(runtime, env))).toBe('selected');
  });

  it('选中项文档坏了当作没选过，命令照跑——它只是个默认值', async () => {
    const env = home().env();
    await withRuntime(env, (runtime) => runtime.docs.write(SELECTION_DOC_KEY, '{ 这不是 JSON'));

    expect(await withRuntime(env, (runtime) => readSelection(runtime))).toBeUndefined();
    expect(await withRuntime(env, (runtime) => resolveWorkspaceId(runtime, env))).toBe(
      DEFAULT_WORKSPACE_ID,
    );
  });

  it('选中项字段不是字符串也当作没选过，而不是把它带进路径里', async () => {
    const env = home().env();
    await withRuntime(env, (runtime) =>
      runtime.docs.write(SELECTION_DOC_KEY, JSON.stringify({ workspaceId: 42 })),
    );

    expect(await withRuntime(env, (runtime) => readSelection(runtime))).toBeUndefined();
  });
});

describe('新建', () => {
  it('新建报出它的沙箱根——那是 agent 唯一可写的地方，用户该看见', async () => {
    const env = home().env();
    const shell = capture();
    const code = await runCli(['ws', 'new', 'fresh'], shell.io, { env });

    expect(code).toBe(EXIT_CODES.OK);
    expect(shell.out.join('')).toContain('fresh');
  });

  it('id 不合法（含路径分隔符）时被拒，不会在别处凭空造出一个工作区', async () => {
    const shell = capture();
    const code = await wsCommand(
      { action: 'new', workspaceId: '../escape' },
      { io: shell.io, env: home().env() },
    );

    expect(code).toBe(EXIT_CODES.USAGE);
    expect(shell.err.join('')).not.toBe('');
  });
});
