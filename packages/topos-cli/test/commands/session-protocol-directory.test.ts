/**
 * **命令行这个组合根与桌面宿主用同一条判据找会话**（design §23.3）：协议 v2 的会话写在
 * `<ws>/sessions-v2/`，v1 的 `<ws>/sessions/` 留在盘上但不再被读取。
 *
 * 判据只有 core 布局那一处（`SESSIONS_DIRNAME`）；这里守的是命令行没有自己另抄一份路径：
 * 真跑一次 `topos run`，字节必须落进新目录；把同一份日志挪回旧目录，`topos replay`
 * 必须找不到它——而不是悄悄回落去读旧目录。
 */
import { access, mkdir, rename } from 'node:fs/promises';
import path from 'node:path';

import { SESSIONS_DIRNAME } from '@topos/core';
import { afterEach, describe, expect, it } from 'vitest';

import { runCli } from '@/cli.js';
import { createInProcessConnector } from '@/commands/connect.js';
import { replayCommand } from '@/commands/replay.js';
import { EXIT_CODES } from '@/exit-codes.js';

import { fakeModel, makeHome, saysTurn } from '../fixtures/agent-home.js';
import type { TempHome } from '../fixtures/agent-home.js';

const homes: TempHome[] = [];

afterEach(async () => {
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

function quiet(): { out: (t: string) => void; err: (t: string) => void } {
  return { out: () => undefined, err: () => undefined };
}

function workspaceDir(home: TempHome): string {
  return path.join(home.home, 'users', 'local', 'workspaces', 'default');
}

async function recordSession(home: TempHome, sessionId: string): Promise<void> {
  await runCli(['run', '你好', '--session', sessionId], quiet(), {
    env: home.env(),
    connect: createInProcessConnector({ modelTransport: fakeModel([saysTurn('收到')]) }),
  });
}

describe('命令行的会话目录', () => {
  it('topos run 把会话写进 v2 目录，topos replay 从那里读回', async () => {
    const home = makeHome();
    homes.push(home);
    await recordSession(home, 'sess-v2');

    const segment = path.join(
      workspaceDir(home),
      SESSIONS_DIRNAME,
      'sess-v2',
      'events-00000.jsonl',
    );
    await expect(access(segment)).resolves.toBeUndefined();
    expect(await replayCommand('sess-v2', { io: quiet(), env: home.env() })).toBe(EXIT_CODES.OK);
  });

  it('同一份日志挪回 v1 的 sessions 目录后，topos replay 找不到它', async () => {
    const home = makeHome();
    homes.push(home);
    await recordSession(home, 'sess-old');
    const legacy = path.join(workspaceDir(home), 'sessions');
    await mkdir(legacy, { recursive: true });
    await rename(
      path.join(workspaceDir(home), SESSIONS_DIRNAME, 'sess-old'),
      path.join(legacy, 'sess-old'),
    );

    expect(await replayCommand('sess-old', { io: quiet(), env: home.env() })).toBe(
      EXIT_CODES.USAGE,
    );
  });
});
