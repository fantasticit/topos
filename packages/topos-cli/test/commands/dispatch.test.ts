import { afterEach, describe, expect, it } from 'vitest';

import { runCli } from '@/cli.js';
import { ENV_KEYS } from '@/commands/config.js';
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

describe('缺省连接器', () => {
  it('不注入连接器时，命令行接的是同进程运行时并**真的去连配置的端点**', async () => {
    // 端口 1 是保留端口，本机没有人在听。连不上属于运行错误（码 1），
    // 而不是参数错误（码 2）——码 2 的含义是"未发起任何模型调用"。
    const code = await runCli(['run', '干点活'], capture().io, {
      env: home().env({ [ENV_KEYS.baseUrl]: 'http://127.0.0.1:1/v1' }),
    });

    expect(code).toBe(EXIT_CODES.ERROR);
  });

  it('端点没配好时缺省连接器一次都不去连——码 2 就是这个意思', async () => {
    const code = await runCli(['run', '干点活'], capture().io, {
      env: { [ENV_KEYS.home]: home().home },
    });

    expect(code).toBe(EXIT_CODES.USAGE);
  });
});
