/**
 * `topos init` 与**首启触发**（tasks 6.6）。
 *
 * 三条纪律，前两条是"别把人堵死"，第三条是"别在没人的地方等人"：
 *
 *  1. 什么都没配的时候，敲下 `topos` 得到的是向导，不是一句"缺少模型端点配置"
 *     外加三个环境变量名——那句话把"怎么开始用"这个问题留给了用户自己。
 *  2. 向导写完盘之后，配置**当场生效**：同一台机器上紧接着的下一条命令就能跑。
 *  3. **没有终端就绝不进向导。** 管道、CI、`--json` 那些地方按不了回车，
 *     一个挂在无人应答的输入框上的进程，比一句退出码 2 的报错糟得多。
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { runCli } from '@/cli.js';
import { ENV_KEYS } from '@/commands/config.js';
import { createInProcessConnector } from '@/commands/connect.js';
import { SETUP_FIELDS, advance, initialSetupState, isComplete } from '@/commands/setup.js';
import type { WizardRunner } from '@/commands/setup.js';
import { bootstrapFile } from '@/commands/settings.js';
import { EXIT_CODES } from '@/exit-codes.js';

import { fakeModel, makeHome, saysTurn } from '../fixtures/agent-home.js';
import type { TempHome } from '../fixtures/agent-home.js';

const FIXED_TS = 1_700_000_000_000;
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

/** 端点三项一个都不给。 */
function bareEnv(temp: TempHome): Record<string, string> {
  return { [ENV_KEYS.home]: temp.home, TOPOS_ASCII: '1' };
}

/**
 * 一个脚本化的向导：按序回答每一格，不起终端。
 *
 * 真界面由 `render/setup-wizard.test.tsx` 验；这里要验的是**接线**——
 * 命令层有没有在该问的时候问、问完有没有真的写下去。
 */
function scriptedWizard(answers: Readonly<Record<string, string>>): {
  asked: string[];
  run: WizardRunner;
} {
  const asked: string[] = [];
  const run: WizardRunner = async (fields, context) => {
    // **走真的状态机**：脚本化的只是"谁在敲键盘"，校验与前进仍归 `advance`。
    let state = initialSetupState(context.defaults);
    for (const field of fields) {
      asked.push(field.key);
      state = advance(state, answers[field.key] ?? '');
    }
    return isComplete(state) ? state.values : undefined;
  };
  return { asked, run };
}

const ANSWERS = {
  userId: '小明',
  workspaceId: 'ws-init',
  baseUrl: 'http://127.0.0.1:11434/v1',
  apiKey: 'zzk-init-not-real',
  model: 'm-init',
};

describe('topos init', () => {
  it('把六格答案写下去，紧接着的一条命令就跑得起来', async () => {
    const temp = home();
    const fakeHomedir = home().home;
    const wizard = scriptedWizard({ ...ANSWERS, home: temp.home });

    const initCode = await runCli(['init'], SILENT, {
      env: { TOPOS_ASCII: '1' },
      isTty: true,
      homedir: fakeHomedir,
      runWizard: wizard.run,
    });

    expect(initCode).toBe(EXIT_CODES.OK);
    expect(wizard.asked).toEqual(SETUP_FIELDS.map((one) => one.key));

    // **不带 `TOPOS_HOME` 再跑一条**：数据根这次只能来自刚写下的引导文件。
    const runCode = await runCli(['run', '干点活', '--session', 's1'], SILENT, {
      env: { TOPOS_ASCII: '1' },
      homedir: fakeHomedir,
      now: () => FIXED_TS,
      connect: createInProcessConnector({ modelTransport: fakeModel([saysTurn('好')]) }),
    });

    expect(runCode).toBe(EXIT_CODES.OK);
    expect(fs.existsSync(path.join(temp.home, 'users', '小明'))).toBe(true);
  });

  it('真实命令只创建两个 Agent 与团队，重跑不新增文件', async () => {
    const temp = home();
    const fakeHomedir = home().home;

    const firstCode = await runCli(['init'], SILENT, {
      env: { TOPOS_ASCII: '1' },
      isTty: true,
      homedir: fakeHomedir,
      runWizard: scriptedWizard({ ...ANSWERS, home: temp.home }).run,
    });

    const workspace = path.join(
      temp.home,
      'users',
      ANSWERS.userId,
      'workspaces',
      ANSWERS.workspaceId,
    );
    const expected = [
      path.join('experts', 'reviewer.json'),
      path.join('experts', 'builder.json'),
      path.join('teams', 'demo', 'TEAM.md'),
    ];
    expect(firstCode).toBe(EXIT_CODES.OK);
    expect(expected.map((relative) => fs.existsSync(path.join(workspace, relative)))).toEqual([
      true,
      true,
      true,
    ]);
    expect(fs.existsSync(path.join(workspace, 'workflows', 'look-first.md'))).toBe(false);

    const existing = path.join(workspace, 'workflows', 'kept', 'WORKFLOW.md');
    fs.mkdirSync(path.dirname(existing), { recursive: true });
    fs.writeFileSync(existing, 'existing workflow bytes\n', 'utf8');

    const secondCode = await runCli(['init'], SILENT, {
      env: { TOPOS_ASCII: '1' },
      isTty: true,
      homedir: fakeHomedir,
      runWizard: scriptedWizard({ ...ANSWERS, home: temp.home }).run,
    });

    expect(secondCode).toBe(EXIT_CODES.OK);
    expect(fs.readFileSync(existing, 'utf8')).toBe('existing workflow bytes\n');
  });

  it('引导文件落在用户主目录下，且只给属主读写', async () => {
    const temp = home();
    const fakeHomedir = home().home;

    await runCli(['init'], SILENT, {
      env: { TOPOS_ASCII: '1' },
      isTty: true,
      homedir: fakeHomedir,
      runWizard: scriptedWizard({ ...ANSWERS, home: temp.home }).run,
    });

    const file = bootstrapFile(fakeHomedir);
    expect(fs.existsSync(file)).toBe(true);
    if (process.platform !== 'win32') {
      expect((fs.statSync(file).mode & 0o777).toString(8)).toBe('600');
    }
  });

  it('中途放弃就什么都不写——半份配置比没有配置更难查', async () => {
    const temp = home();
    const fakeHomedir = home().home;

    const code = await runCli(['init'], SILENT, {
      env: bareEnv(temp),
      isTty: true,
      homedir: fakeHomedir,
      runWizard: async () => undefined,
    });

    expect(code).not.toBe(EXIT_CODES.OK);
    expect(fs.existsSync(path.join(temp.home, 'cli', 'config.json'))).toBe(false);
    expect(fs.existsSync(bootstrapFile(fakeHomedir))).toBe(false);
  });

  it('没有终端时不进向导——`init` 在管道里是参数错误，不是挂起', async () => {
    const temp = home();

    const code = await runCli(['init'], SILENT, {
      env: bareEnv(temp),
      isTty: false,
      homedir: home().home,
    });

    expect(code).toBe(EXIT_CODES.USAGE);
  });
});

describe('首启触发', () => {
  it('什么都没配 + 有终端：裸 `topos` 先走向导', async () => {
    const temp = home();
    const wizard = scriptedWizard({ ...ANSWERS, home: temp.home });

    await runCli([], SILENT, {
      env: bareEnv(temp),
      isTty: true,
      homedir: home().home,
      runWizard: wizard.run,
      // 向导走完之后会进持续会话；这里把会话那一段接成空实现，
      // 本条要验的是"向导有没有被问起"。
      repl: {
        openSession: async () => {
          throw new Error('stop-after-wizard');
        },
      },
    }).catch(() => undefined);

    expect(wizard.asked.length).toBeGreaterThan(0);
  });

  it('已经配好了就不再问——向导只在真的缺配置时出现', async () => {
    const temp = home();
    const wizard = scriptedWizard(ANSWERS);

    await runCli(['run', '干点活', '--session', 's2'], SILENT, {
      env: temp.env(),
      isTty: true,
      now: () => FIXED_TS,
      homedir: home().home,
      runWizard: wizard.run,
      connect: createInProcessConnector({ modelTransport: fakeModel([saysTurn('好')]) }),
    });

    expect(wizard.asked).toEqual([]);
  });

  it('没有终端时仍然是那句配置错误，**绝不挂起**，也不多说一句', async () => {
    const temp = home();
    const err: string[] = [];

    const code = await runCli(
      ['run', '干点活'],
      { out: () => undefined, err: (t) => err.push(t) },
      {
        env: bareEnv(temp),
        isTty: false,
        homedir: home().home,
        runWizard: () => {
          throw new Error('非交互路径不该问向导');
        },
      },
    );

    expect(code).toBe(EXIT_CODES.USAGE);
    // **只有一条**。断言条数而不是文案：非交互路径若也走一遍向导入口，
    // 用户会先收到一句"配置向导需要一个能打字的终端"——在 `--json` 或管道里
    // 那是纯噪音，而它恰恰是这条路径上唯一能观察到的差别。
    expect(err).toHaveLength(1);
  });
});
