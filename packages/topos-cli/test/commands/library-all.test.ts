/**
 * **`topos library --all` 列出这个用户所有工作空间里的产物。**
 *
 * 与桌面端的 `library.search-all` 是**同一个能力**：用户问的是"我做过的那份东西在哪"，
 * 而他多半已经忘了那是在哪个工作空间里做的——那正是需要检索的原因。两端只有一个
 * 能做到的话，用户会以为东西丢了。
 *
 * 跨工作空间是**显式的一档**：在某个工作空间里干活时，看到别的空间的产物是干扰。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { openProcess, openWorkspace } from '@/commands/runtime.js';
import { runCli } from '@/cli.js';

import { makeHome } from '../fixtures/agent-home.js';
import type { TempHome } from '../fixtures/agent-home.js';
import { artifactLibraryFor } from '@topos/plugin-artifact';

const homes: TempHome[] = [];

afterEach(async () => {
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

function home(): TempHome {
  const made = makeHome();
  homes.push(made);
  return made;
}

function capture(): {
  io: { out: (t: string) => void; err: (t: string) => void };
  lines: string[];
} {
  const lines: string[] = [];
  return {
    lines,
    io: {
      out: (text: string) => lines.push(text),
      err: (text: string) => lines.push(text),
    },
  };
}

/** 在某个工作空间里发布一件产物。 */
async function publishInto(temp: TempHome, workspaceId: string, name: string): Promise<void> {
  const env = temp.env();
  const runtime = openProcess({ home: temp.home, env });
  try {
    const workspace = await openWorkspace(runtime, {
      userId: 'local',
      workspaceId,
      createIfMissing: true,
    });
    try {
      await artifactLibraryFor(workspace).publish({
        name,
        content: new TextEncoder().encode(`${name} 的内容`),
        mediaType: 'text/plain',
        origin: { sessionId: 's1', runId: 'r1', via: 'publish' },
      });
    } finally {
      workspace.dispose();
    }
  } finally {
    runtime.dispose();
  }
}

describe('topos library --all', () => {
  it('列出所有工作空间里的产物', async () => {
    const temp = home();
    await publishInto(temp, 'w1', '甲.md');
    await publishInto(temp, 'w2', '乙.md');
    const shell = capture();

    const code = await runCli(['library', '--all'], shell.io, { env: temp.env() });

    expect(code).toBe(0);
    const text = shell.lines.join('\n');
    expect(text).toContain('甲.md');
    expect(text).toContain('乙.md');
  });

  it('带上出处——两个同名文件得分得清', async () => {
    const temp = home();
    await publishInto(temp, 'w1', '同名.md');
    await publishInto(temp, 'w2', '同名.md');
    const shell = capture();

    await runCli(['library', '--all'], shell.io, { env: temp.env() });

    const text = shell.lines.join('\n');
    expect(text).toContain('w1');
    expect(text).toContain('w2');
  });

  it('不给 --all 时**只看当前工作空间**——干活时别的空间是干扰', async () => {
    const temp = home();
    await publishInto(temp, 'w1', '甲.md');
    await publishInto(temp, 'w2', '乙.md');
    await runCli(['ws', 'use', 'w1'], capture().io, { env: temp.env() });
    const shell = capture();

    await runCli(['library'], shell.io, { env: temp.env() });

    const text = shell.lines.join('\n');
    expect(text).toContain('甲.md');
    expect(text).not.toContain('乙.md');
  });

  it('一个工作空间都没有时说得出口，而不是回一片空白', async () => {
    const temp = home();
    const shell = capture();

    const code = await runCli(['library', '--all'], shell.io, { env: temp.env() });

    expect(code).toBe(0);
    expect(shell.lines.join('\n').trim()).not.toBe('');
  });
});
