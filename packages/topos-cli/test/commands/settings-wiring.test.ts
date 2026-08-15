/**
 * 落盘设置**真的被命令用上了**（Wire）。
 *
 * `settings.test.ts` 证明的是合并算得对；本文件证明的是算出来的东西真的到了
 * 该到的地方。这两件事分开，是因为本仓库出过一次「有实现、有用例、有导出，
 * 全仓零调用者」——解析器自己绿着，而每一条命令仍然只认环境变量。
 *
 * 四条各守一处接线，其中第二条是**安全条款**：`report/collect.ts` 拿"本次真在用的
 * 密钥"去构造脱敏器，密钥改从配置文件来之后，那一处若还在读环境变量，
 * 脱敏器就不知道该抹什么——而 `topos report` 的产物是拿去发给别人的。
 *
 * **本文件不含任何真实凭证。** 假密钥当场构造，且刻意不像任何厂商的形状。
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { runCli } from '@/cli.js';
import { ENV_KEYS } from '@/commands/config.js';
import { createInProcessConnector } from '@/commands/connect.js';
import { collectDoctorFacts } from '@/commands/doctor.js';
import { openProcess } from '@/commands/runtime.js';
import { CLI_CONFIG_DOC_KEY, writeBootstrapHome, writeCliConfig } from '@/commands/settings.js';
import { EXIT_CODES } from '@/exit-codes.js';
import { REPORT_PLACEHOLDER } from '@/report/redact.js';

import { fakeModel, makeHome, saysTurn } from '../fixtures/agent-home.js';
import type { TempHome } from '../fixtures/agent-home.js';

const FIXED_TS = 1_700_000_000_000;
const RUN_ID = `run-${FIXED_TS}`;
const SESSION_ID = 'sess-wired';
const FAKE_KEY = 'zzk-test-credential-not-real-1111';
const SILENT = { out: () => undefined, err: () => undefined };

const homes: TempHome[] = [];

function home(): TempHome {
  const made = makeHome();
  homes.push(made);
  return made;
}

afterEach(async () => {
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

/** **只有数据根**的环境：端点三项一个都不给，逼它们从配置文件来。 */
function bareEnv(temp: TempHome): Record<string, string> {
  return { [ENV_KEYS.home]: temp.home, TOPOS_ASCII: '1' };
}

async function seedConfig(
  temp: TempHome,
  patch: Parameters<typeof writeCliConfig>[1],
): Promise<void> {
  const env = bareEnv(temp);
  const runtime = openProcess({ home: temp.home, env });
  try {
    await writeCliConfig(runtime, patch);
  } finally {
    runtime.dispose();
  }
}

async function realRun(env: Readonly<Record<string, string>>, prompt: string): Promise<number> {
  return runCli(['run', prompt, '--session', SESSION_ID], SILENT, {
    env,
    now: () => FIXED_TS,
    connect: createInProcessConnector({ modelTransport: fakeModel([saysTurn('好')]) }),
  });
}

describe('落盘的端点真的能把运行跑起来', () => {
  it('环境变量一项都不给、只有配置文件时，`topos run` 正常收尾', async () => {
    const temp = home();
    await seedConfig(temp, {
      model: { baseUrl: 'http://127.0.0.1:11434/v1', apiKey: FAKE_KEY, model: 'm-file' },
    });

    const code = await realRun(bareEnv(temp), '干点活');

    // 没接上的话这里是码 2（"缺少模型端点配置"），一次模型调用都不会发生。
    expect(code).toBe(EXIT_CODES.OK);
  });

  it('落盘的用户名决定数据落在哪个用户目录下', async () => {
    const temp = home();
    await seedConfig(temp, {
      userId: 'u-from-file',
      model: { baseUrl: 'http://127.0.0.1:11434/v1', apiKey: FAKE_KEY, model: 'm-file' },
    });

    await realRun(bareEnv(temp), '干点活');

    expect(fs.existsSync(path.join(temp.home, 'users', 'u-from-file'))).toBe(true);
  });
});

describe('读取类命令也认得落盘设置', () => {
  it('`topos replay` 找得到那个用户名下的会话', async () => {
    // `replay` 若还在读 `readConfig(env).userId`，它会去 `users/local` 找，
    // 而会话在 `users/u-from-file` 下——报出来的是"这个会话没有任何记录"，
    // 一句听上去像数据丢了的话。
    const temp = home();
    await seedConfig(temp, {
      userId: 'u-from-file',
      model: { baseUrl: 'http://127.0.0.1:11434/v1', apiKey: FAKE_KEY, model: 'm-file' },
    });
    const env = bareEnv(temp);
    await realRun(env, '干点活');

    const code = await runCli(['replay', SESSION_ID], SILENT, { env, now: () => FIXED_TS });

    expect(code).toBe(EXIT_CODES.OK);
  });

  it('`topos doctor` 报得出端点三项各自的出处', async () => {
    const temp = home();
    await seedConfig(temp, {
      model: { baseUrl: 'http://127.0.0.1:11434/v1', apiKey: FAKE_KEY, model: 'm-file' },
    });

    const facts = await collectDoctorFacts({
      io: SILENT,
      env: bareEnv(temp),
      probeEndpoint: async () => ({ ok: true, detail: 'stub' }),
    });

    expect(facts.endpoint.configured).toBe(true);
    expect(facts.endpoint.sources.apiKey).toBe('file');
  });
});

describe('脱敏认得出落盘的那把密钥', () => {
  it('密钥只在配置文件里时，导出的现场里**一个字节都不剩**', async () => {
    const temp = home();
    await seedConfig(temp, {
      model: { baseUrl: 'http://127.0.0.1:11434/v1', apiKey: FAKE_KEY, model: 'm-file' },
    });
    const env = bareEnv(temp);
    // 让密钥进到会话日志里：先证明"要抹的东西原本真的在"，
    // 否则脱敏整个失效的那天这条也照样绿。
    await realRun(env, `帮我用 ${FAKE_KEY} 试一下`);

    const target = path.join(temp.home, 'site.json');
    const code = await runCli(['report', RUN_ID, '--out', target], SILENT, {
      env,
      now: () => FIXED_TS,
    });

    expect(code).toBe(EXIT_CODES.OK);
    const text = fs.readFileSync(target, 'utf8');
    expect(text).not.toContain(FAKE_KEY);
    expect(text).toContain(REPORT_PLACEHOLDER);
  });
});

describe('引导文件决定数据根', () => {
  it('`~/.topos/home.json` 指到哪儿，数据就落在哪儿', async () => {
    // 两个临时目录：一个冒充用户主目录（引导文件住这儿），一个当真正的数据根。
    const fakeHome = home();
    const dataRoot = path.join(home().home, 'data-root');
    writeBootstrapHome(dataRoot, { homedir: fakeHome.home });

    const runtime = openProcess({ home: dataRoot, env: {} });
    try {
      await writeCliConfig(runtime, {
        model: { baseUrl: 'http://127.0.0.1:11434/v1', apiKey: FAKE_KEY, model: 'm-file' },
      });
    } finally {
      runtime.dispose();
    }

    // `TOPOS_HOME` 刻意不给：数据根这次只能由引导文件说了算。
    await runCli(['run', '干点活', '--session', SESSION_ID], SILENT, {
      env: { TOPOS_ASCII: '1' },
      now: () => FIXED_TS,
      connect: createInProcessConnector({ modelTransport: fakeModel([saysTurn('好')]) }),
      homedir: fakeHome.home,
    });

    expect(fs.existsSync(path.join(dataRoot, CLI_CONFIG_DOC_KEY))).toBe(true);
    expect(fs.existsSync(path.join(dataRoot, 'users', 'local', 'workspaces', 'default'))).toBe(
      true,
    );
  });
});
