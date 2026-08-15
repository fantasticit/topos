/**
 * 运行索引（tasks 6 的前置）。
 *
 * ## 这个文件从"守自建索引"改成了"守迁移"
 *
 * 它原本守的是本包**自建**的那份 `cli/runs/<runId>.json`——存在理由是一条协议缺口：
 * 运行标识不进任何持久记录，"这次运行落在哪个会话"在进程退出的一刻就没了，
 * 于是每个宿主只能各记一份互不相通的索引。
 *
 * `@topos/core` 现在把这块接了过去（`ProcessContext.runIndex`，由组合根在
 * `createAgent(...).start()` 的第一行登记）。因此本文件守的变成三件事：
 *
 *  1. **登记真的发生了**，而且落在 core 的命名空间里；
 *  2. **本包不再留第二份**——两份索引正是当初报上去的那个问题本身；
 *  3. **"坏了"没有被合回"查不到"**。core 刻意把这两种结局分开（`null` 与抛错），
 *     宿主这一侧一旦合回去，一次数据事故就会伪装成一次正常的清理。
 */
import fs from 'node:fs';
import path from 'node:path';

import { runIndexKey } from '@topos/core';
import type { ModelTransport } from '@topos/core';
import { afterEach, describe, expect, it } from 'vitest';

import { runCli } from '@/cli.js';
import { EXIT_CODES } from '@/exit-codes.js';
import { readConfig } from '@/commands/config.js';
import { createInProcessConnector } from '@/commands/connect.js';
import { openProcess } from '@/commands/runtime.js';

import { fakeModel, makeHome, saysTurn } from '../fixtures/agent-home.js';
import type { TempHome } from '../fixtures/agent-home.js';

const FIXED_TS = 1_700_000_000_000;
const RUN_ID = `run-${FIXED_TS}`;
const homes: TempHome[] = [];

function home(): TempHome {
  const made = makeHome();
  homes.push(made);
  return made;
}

afterEach(async () => {
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

const SILENT = { out: () => undefined, err: () => undefined };

type Env = Readonly<Record<string, string>>;

/** 按运行标识查回落点。走的是 core 挂在进程上下文上的那一份。 */
async function lookup(env: Env, runId: string): Promise<unknown> {
  const runtime = openProcess({ home: readConfig(env).home, env });
  try {
    return await runtime.runIndex.lookup(runId);
  } finally {
    runtime.dispose();
  }
}

describe('登记发生在起跑之前，且由 @topos/core 负责', () => {
  it('一次真运行会把落点写进索引，`report` 之后就靠它找回现场', async () => {
    const temp = home();
    const env = temp.env();
    await runCli(['run', '干点活', '--session', 'sess-1'], SILENT, {
      env,
      now: () => FIXED_TS,
      // 时钟也交给连接器：生产路径上 `dispatch` 就是这么接的，
      // 只喂给命令层而不喂给连接器，运行标识与索引里的时刻会来自两个不同的钟。
      connect: createInProcessConnector({
        modelTransport: fakeModel([saysTurn('好')]),
        now: () => FIXED_TS,
      }),
    });

    expect(await lookup(env, RUN_ID)).toEqual({
      runId: RUN_ID,
      sessionId: 'sess-1',
      workspaceId: 'default',
      userId: 'local',
      // 起跑时刻归注入的时钟管：控制得了运行标识却控制不了时刻，那种半确定最难查。
      startedAt: FIXED_TS,
    });
  });

  it('**运行崩掉也照样登记**——那恰恰是现场导出最要紧的场合', async () => {
    const temp = home();
    // 端点是通的（配置齐全），但模型一开口就炸：运行以错误终止。
    const env = temp.env();
    const exploding: ModelTransport = {
      id: 'exploding',
      // eslint-disable-next-line require-yield -- 这一路就是要在第一次调用时炸掉
      async *stream() {
        throw new Error('端点炸了');
      },
    };
    const code = await runCli(['run', '干点活', '--session', 'sess-boom'], SILENT, {
      env,
      now: () => FIXED_TS,
      connect: createInProcessConnector({ modelTransport: exploding }),
    });

    expect(code).not.toBe(EXIT_CODES.OK);
    expect(await lookup(env, RUN_ID)).toMatchObject({ sessionId: 'sess-boom' });
  });

  it('本包不再自建第二份索引——`cli/runs/` 一个文件都不该有', async () => {
    const temp = home();
    const env = temp.env();
    await runCli(['run', '干点活', '--session', 'sess-1'], SILENT, {
      env,
      now: () => FIXED_TS,
      connect: createInProcessConnector({ modelTransport: fakeModel([saysTurn('好')]) }),
    });

    // 两份索引（键格式不同、清理策略不同、谁也读不了谁）正是当初报上去的那个问题。
    expect(fs.existsSync(path.join(temp.home, 'cli'))).toBe(false);
    expect(fs.existsSync(path.join(temp.home, runIndexKey(RUN_ID)))).toBe(true);
  });
});

describe('索引坏了不是"查不到"', () => {
  it('条目损坏时 `report` 说的是"坏了"，而不是让人去找一次并不存在的丢失', async () => {
    const temp = home();
    const env = temp.env();
    const runtime = openProcess({ home: readConfig(env).home, env });
    await runtime.docs.write(runIndexKey('run-broken'), '{ 这不是 JSON');
    runtime.dispose();
    const err: string[] = [];

    const code = await runCli(
      ['report', 'run-broken'],
      { out: () => undefined, err: (t) => err.push(t) },
      { env },
    );

    expect(code).toBe(EXIT_CODES.USAGE);
    expect(err.join('')).toContain('坏');
    // 措辞不能倒向"没有找到"：那会把一次数据事故伪装成一次正常的清理。
    expect(err.join('')).not.toContain('没有找到');
  });

  it('压根没有这一条时是可读的"没有找到"，不是崩溃', async () => {
    const temp = home();
    const err: string[] = [];

    const code = await runCli(
      ['report', 'run-never'],
      { out: () => undefined, err: (t) => err.push(t) },
      { env: temp.env() },
    );

    expect(code).toBe(EXIT_CODES.USAGE);
    expect(err.join('')).toContain('没有找到');
  });
});

describe('读索引不被参数打穿', () => {
  it('非法标识在碰文件系统之前就被拒——它会被拼进文档键', async () => {
    const temp = home();
    const err: string[] = [];

    const code = await runCli(
      ['report', '../../etc/passwd'],
      { out: () => undefined, err: (t) => err.push(t) },
      { env: temp.env() },
    );

    expect(code).toBe(EXIT_CODES.USAGE);
    expect(err.join('')).toContain('非法');
  });
});
