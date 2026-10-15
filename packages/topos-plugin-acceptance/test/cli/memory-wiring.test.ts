/**
 * 记忆在**本宿主**上真的被装上了（`commands/runtime.ts` 的组合根）。
 *
 * 这条守的是 Wire 那一步，而不是 `@topos/core` 的实现：Memory owner 只经真实 catalog
 * 进入运行；CLI 一旦漏装目录贡献，现象是**没有任何现象**——
 * 工具表少两条，模型不会报错，它会转头用 `Write` 把「用户叫小明」写进
 * `files/notes/user-profile.md`，看上去还挺像回事。实测就是这个形态。
 *
 * 因此断言落在两处，缺一不可：
 *
 *  1. **模型请求里的工具表**——「LLM 知道记忆工具的存在」只有在这里才看得见；
 *  2. **盘上的落点**——写进去的字节必须在 `<ws>/memory/`，不在沙箱 `files/` 里。
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { runCli } from '@cli/cli.js';
import { createInProcessConnector } from '@cli/commands/connect.js';

import { callsToolTurn, fakeModel, makeHome, saysTurn } from '@cli-test/fixtures/agent-home.js';
import type { FakeModel, TempHome } from '@cli-test/fixtures/agent-home.js';
import {
  createOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/cli-official-plugin-runtime.js';

const FIXED_TS = 1_700_000_000_000;
const SILENT = { out: () => undefined, err: () => undefined };

const homes: TempHome[] = [];
let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  plugins = await createOfficialPluginRuntimeFixture(['memory']);
});

afterAll(async () => {
  await plugins.revoke();
});

function home(): TempHome {
  const made = makeHome();
  homes.push(made);
  return made;
}

afterEach(async () => {
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

function workspaceDir(root: string): string {
  return path.join(root, 'users', 'local', 'workspaces', 'default');
}

async function runOnce(
  temp: TempHome,
  model: FakeModel,
  prompt: string,
  sessionId: string,
): Promise<void> {
  await runCli(['run', prompt, '--session', sessionId], SILENT, {
    env: temp.env(),
    now: () => FIXED_TS,
    connect: createInProcessConnector({
      modelTransport: model,
      now: () => FIXED_TS,
      pluginContributions: plugins.registry,
    }),
  });
}

describe('记忆两件套在命令行宿主上真的装上了', () => {
  it('真实 catalog attachment 把 owner 的权威仓储与协调器交给最终运行配置', async () => {
    const temp = home();
    const embedding = { id: 'catalog-embedding', embed: async () => [[1]] };
    const embeddingCache = { get: () => undefined, set: () => undefined };
    let observed: unknown;
    const releaseInput = plugins.registry.register(
      { id: '!fixture.memory-config-input', version: '1.0.0', generation: 1 },
      'run',
      'memory-config-input',
      {
        materialize: async () => ({}),
        attach: async ({
          config,
        }: {
          config: Readonly<{ extensions?: Record<string, unknown> }>;
        }) => {
          const memory = config.extensions?.['topos.memory'] as Record<string, unknown> | undefined;
          return {
            config: {
              ...config,
              extensions: {
                ...config.extensions,
                ['topos.memory']: { ...memory, embedding, embeddingCache },
              },
            },
            close() {},
          };
        },
      },
    );
    const releaseObserver = plugins.registry.register(
      { id: 'zzzz.fixture.memory-config-observer', version: '1.0.0', generation: 1 },
      'run',
      'memory-config-observer',
      {
        materialize: async () => ({}),
        attach: async ({
          config,
        }: {
          config: Readonly<{ extensions?: Record<string, unknown> }>;
        }) => {
          observed = config.extensions?.['topos.memory'];
          return { config, close() {} };
        },
      },
    );

    try {
      await runOnce(temp, fakeModel([saysTurn('好')]), '读取记忆', 'sess-mem-owner-config');
      expect(observed).toMatchObject({
        repository: expect.objectContaining({ create: expect.any(Function) }),
        coordinator: expect.objectContaining({ runExclusive: expect.any(Function) }),
      });
      expect(observed).toMatchObject({ embedding, embeddingCache });
    } finally {
      releaseObserver();
      releaseInput();
    }
  });

  it('模型请求的工具表里有 `memory_write` / `memory_search`', async () => {
    const temp = home();
    const model = fakeModel([saysTurn('好')]);

    await runOnce(temp, model, '记住我叫小明', 'sess-mem-tools');

    const names = (model.requests[0]?.tools ?? []).map((one) => one.name);
    expect(names).toContain('memory_write');
    expect(names).toContain('memory_search');
  });

  it('模型写下的记忆落在 `<ws>/memory/`，不在沙箱 `files/` 里', async () => {
    const temp = home();
    const model = fakeModel([
      callsToolTurn('c1', 'memory_write', { text: '用户叫小明' }),
      saysTurn('记住了'),
    ]);

    await runOnce(temp, model, '记住我叫小明', 'sess-mem-write');

    const memoryDir = path.join(workspaceDir(temp.home), 'memory');
    const recordsDir = path.join(memoryDir, 'records');
    const recordFiles = fs.readdirSync(recordsDir);
    expect(recordFiles).toHaveLength(1);
    expect(fs.readFileSync(path.join(recordsDir, recordFiles[0] as string), 'utf8')).toContain(
      '用户叫小明',
    );
    expect(fs.existsSync(path.join(memoryDir, 'manifest.json'))).toBe(true);
    expect(fs.existsSync(path.join(workspaceDir(temp.home), 'files', 'memory'))).toBe(false);
  });

  /**
   * 词面要**真的重叠**：检索是 bigram 词面匹配（`memory/search.ts`），
   * 「我叫什么名字」与「用户叫小明」一个二元组都不共享，那时零命中是检索的正确行为，
   * 与「注入没接上」无法区分。这里要验的是后者，所以查询挑得能命中。
   */
  it('已记下的东西在下一次会话开场就被注入模型历史', async () => {
    const temp = home();
    await runOnce(
      temp,
      fakeModel([
        callsToolTurn('c1', 'memory_write', { text: '用户的名字是小明' }),
        saysTurn('记住了'),
      ]),
      '记住我的名字',
      'sess-mem-a',
    );

    const second = fakeModel([saysTurn('你叫小明')]);
    await runOnce(temp, second, '我的名字是什么', 'sess-mem-b');

    const seen = JSON.stringify(second.requests[0]?.messages ?? []);
    expect(seen).toContain('用户的名字是小明');
  });
});
