/**
 * 两层配置的解析（`commands/settings.ts`）。
 *
 * 在此之前，命令行的配置面**只有环境变量**一个来源，`readConfig(env)` 是个同步
 * 纯函数。加进来的第二个来源必须回答三个问题，本文件逐条钉死：
 *
 *  1. **谁压过谁**——沿用 `ws.ts` 早就定下的裁决：环境变量是这一条命令上的话，
 *     配置文件是上一次的话，所以环境变量赢。
 *  2. **合并到哪一层**——**逐字段**，不是整块。端点三项里换掉一个 model 而复用
 *     文件里的 baseUrl 与密钥，是命令行上最常见的一次性覆盖；整块替换会让
 *     `TOPOS_MODEL=x` 这条命令连密钥一起丢掉，然后报"缺少端点配置"。
 *  3. **AGENT_HOME 自己从哪儿来**——它有鸡生蛋：配置文档住在 `AGENT_HOME` 里，
 *     而 `AGENT_HOME` 的位置本身要可配。因此它单独走一个**引导文件**，
 *     固定在 `~/.topos/home.json`，用 `node:fs` 直读（`DocStore` 得先知道根在哪，
 *     这一步用不上它）。
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { ENV_KEYS } from '@/commands/config.js';
import { openProcess } from '@/commands/runtime.js';
import {
  CLI_CONFIG_DOC_KEY,
  bootstrapFile,
  readBootstrapHome,
  resolveHome,
  resolveSettings,
  loadSettings,
  writeBootstrapHome,
  writeCliConfig,
} from '@/commands/settings.js';
import { SELECTION_DOC_KEY } from '@/commands/ws.js';

import { makeHome } from '../fixtures/agent-home.js';
import type { TempHome } from '../fixtures/agent-home.js';

const homes: TempHome[] = [];

function home(): TempHome {
  const made = makeHome();
  homes.push(made);
  return made;
}

/** 一个假的用户主目录：引导文件要落在它下面，绝不碰真实的 `~`。 */
function fakeHomedir(): string {
  const made = home();
  return made.home;
}

afterEach(async () => {
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

/** 只留下我们要测的键，免得真实环境里的 `TOPOS_*` 漏进来。 */
function envOf(extra: Readonly<Record<string, string>> = {}): Record<string, string> {
  return { ...extra };
}

async function settingsOf(
  temp: TempHome,
  extra: Readonly<Record<string, string>> = {},
): Promise<Awaited<ReturnType<typeof resolveSettings>>> {
  const env = envOf({ [ENV_KEYS.home]: temp.home, ...extra });
  const runtime = openProcess({ home: temp.home, env });
  try {
    /*
     * **`homedir` 隔离到临时目录。**
     *
     * 不隔离的话，引导文件那一层会去读开发者本机真实的 `~/.topos/home.json`——
     * 里面的 `user` 一旦不是 `local`，这些用例就会以一种和产品缺陷一模一样的方式
     * 失败，而在干净机器上照样绿。专门测引导文件的那几条自己传 `deps`，盖过这里。
     */
    return await resolveSettings(runtime, env, { homedir: temp.home });
  } finally {
    runtime.dispose();
  }
}

async function writeConfig(temp: TempHome, doc: unknown): Promise<void> {
  const env = envOf({ [ENV_KEYS.home]: temp.home });
  const runtime = openProcess({ home: temp.home, env });
  try {
    await runtime.docs.write(CLI_CONFIG_DOC_KEY, JSON.stringify(doc));
  } finally {
    runtime.dispose();
  }
}

describe('settings：什么都没配时的落点', () => {
  it('用户与工作区落在内置默认上，端点为"这台机器还跑不了模型"', async () => {
    const temp = home();

    const settings = await settingsOf(temp);

    expect(settings.userId).toBe('local');
    expect(settings.workspaceId).toBe('default');
    expect(settings.endpoint).toBeUndefined();
    // 凭据不在这张单子上：本地端点根本不校验它，缺它不算"这台机器跑不了模型"。
    expect(settings.missing).toEqual([ENV_KEYS.baseUrl, ENV_KEYS.model]);
    expect(settings.sources.userId).toBe('default');
  });
});

describe('settings：配置文件真的被读进来了', () => {
  it('端点三项全来自文件时，这台机器就跑得了模型', async () => {
    const temp = home();
    await writeConfig(temp, {
      userId: '小明',
      model: { baseUrl: 'http://127.0.0.1:11434/v1', apiKey: 'sk-file', model: 'm-file' },
    });

    const settings = await settingsOf(temp);

    expect(settings.userId).toBe('小明');
    expect(settings.endpoint).toEqual({
      baseUrl: 'http://127.0.0.1:11434/v1',
      apiKey: 'sk-file',
      model: 'm-file',
    });
    expect(settings.missing).toEqual([]);
    expect(settings.sources.userId).toBe('file');
    expect(settings.sources.apiKey).toBe('file');
  });

  /**
   * **只有地址与模型名也算配好。** 本地端点（Ollama、LM Studio）不要凭据，而这条路
   * 此前把密钥当第三项必填，于是本地用户在命令行上永远停在"还没配模型"。
   */
  it('端点缺凭据照样成立，密钥给空串', async () => {
    const temp = home();
    await writeConfig(temp, {
      model: { baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen3' },
    });

    const settings = await settingsOf(temp);

    expect(settings.endpoint).toEqual({
      baseUrl: 'http://127.0.0.1:11434/v1',
      apiKey: '',
      model: 'qwen3',
      auth: 'none',
    });
    expect(settings.missing).toEqual([]);
  });

  it('工作区仍然读 `cli/selection.json`——**不另存一份**', async () => {
    // 两份工作区选择（一份在 selection.json、一份在 config.json）必然分叉，
    // 而分叉那天 `topos ws list` 打的星号会指向一个当前并没在用的工作区。
    const temp = home();
    const env = envOf({ [ENV_KEYS.home]: temp.home });
    const runtime = openProcess({ home: temp.home, env });
    try {
      await runtime.docs.write(SELECTION_DOC_KEY, JSON.stringify({ workspaceId: 'ws-selected' }));
    } finally {
      runtime.dispose();
    }

    const settings = await settingsOf(temp);

    expect(settings.workspaceId).toBe('ws-selected');
    expect(settings.sources.workspaceId).toBe('file');
  });

  it('文档坏了当作"没配"，但**如实说出来**，不静默', async () => {
    const temp = home();
    await writeConfig(temp, '这不是一个对象');
    const env = envOf({ [ENV_KEYS.home]: temp.home });
    const runtime = openProcess({ home: temp.home, env });
    try {
      await runtime.docs.write(CLI_CONFIG_DOC_KEY, '{ 半截');
    } finally {
      runtime.dispose();
    }

    const settings = await settingsOf(temp);

    expect(settings.endpoint).toBeUndefined();
    // 静默吞掉的话，用户看到的是"我明明配过密钥"与"缺少模型端点配置"同时成立。
    expect(settings.warnings.length).toBeGreaterThan(0);
  });
});

describe('settings：环境变量压过配置文件，且逐字段', () => {
  it('同一项两边都有时取环境变量', async () => {
    const temp = home();
    await writeConfig(temp, {
      userId: 'from-file',
      model: { baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'sk-file', model: 'm-file' },
    });

    const settings = await settingsOf(temp, {
      [ENV_KEYS.user]: 'from-env',
      [ENV_KEYS.model]: 'm-env',
    });

    expect(settings.userId).toBe('from-env');
    expect(settings.sources.userId).toBe('env');
    expect(settings.endpoint?.model).toBe('m-env');
    expect(settings.sources.model).toBe('env');
  });

  it('**逐字段**：环境变量只换掉 model，文件里的 baseUrl 与密钥照旧生效', async () => {
    // 整块替换的话，`TOPOS_MODEL=x topos run …` 会连密钥一起丢掉，
    // 然后以"缺少模型端点配置"退出——而用户只是想换个模型跑一次。
    const temp = home();
    await writeConfig(temp, {
      model: { baseUrl: 'http://127.0.0.1:11434/v1', apiKey: 'sk-file', model: 'm-file' },
    });

    const settings = await settingsOf(temp, { [ENV_KEYS.model]: 'm-env' });

    expect(settings.endpoint).toEqual({
      baseUrl: 'http://127.0.0.1:11434/v1',
      apiKey: 'sk-file',
      model: 'm-env',
    });
    expect(settings.sources.baseUrl).toBe('file');
    expect(settings.sources.model).toBe('env');
  });
});

describe('settings：AGENT_HOME 的引导层', () => {
  it('引导文件说了数据根在哪，就用它', () => {
    const homedir = fakeHomedir();
    const target = path.join(homedir, 'data-root');
    writeBootstrapHome(target, { homedir });

    expect(resolveHome(envOf(), { homedir })).toBe(target);
    expect(readBootstrapHome({ homedir })).toBe(target);
  });

  it('`TOPOS_HOME` 压过引导文件——一次性的显式指定赢过上一次的持久设置', () => {
    const homedir = fakeHomedir();
    writeBootstrapHome(path.join(homedir, 'data-root'), { homedir });

    expect(resolveHome(envOf({ [ENV_KEYS.home]: '/tmp/explicit' }), { homedir })).toBe(
      '/tmp/explicit',
    );
  });

  it('没有引导文件时不猜：交给 core 去落到 `~/.topos`', () => {
    const homedir = fakeHomedir();

    expect(resolveHome(envOf(), { homedir })).toBeUndefined();
  });

  it('引导文件坏了当作没有，命令不该因此打不开', () => {
    const homedir = fakeHomedir();
    fs.mkdirSync(path.dirname(bootstrapFile(homedir)), { recursive: true });
    fs.writeFileSync(bootstrapFile(homedir), '{ 半截', 'utf8');

    expect(readBootstrapHome({ homedir })).toBeUndefined();
  });

  // Windows 的 stat 权限位是模拟值；同一约束已在 core 的 DocStore 用例中按平台处理。
  it.skipIf(process.platform === 'win32')('引导文件自己也只给属主读写', () => {
    const homedir = fakeHomedir();

    writeBootstrapHome(path.join(homedir, 'data-root'), { homedir });

    const mode = fs.statSync(bootstrapFile(homedir)).mode & 0o777;
    expect(mode.toString(8)).toBe('600');
  });
});

describe('settings：写盘', () => {
  it('写进配置文档的密钥读得回来，且文件只给属主读写', async () => {
    const temp = home();
    const env = envOf({ [ENV_KEYS.home]: temp.home });
    const runtime = openProcess({ home: temp.home, env });
    try {
      await writeCliConfig(runtime, {
        userId: 'u1',
        model: { baseUrl: 'http://127.0.0.1:11434/v1', apiKey: 'sk-written', model: 'm1' },
      });
    } finally {
      runtime.dispose();
    }

    const settings = await settingsOf(temp);
    expect(settings.endpoint?.apiKey).toBe('sk-written');

    const file = path.join(temp.home, 'cli', 'config.json');
    if (process.platform !== 'win32') {
      expect((fs.statSync(file).mode & 0o777).toString(8)).toBe('600');
    }
  });

  it('写入是合并而不是覆盖：只改模型不该把用户名抹掉', async () => {
    const temp = home();
    const env = envOf({ [ENV_KEYS.home]: temp.home });
    const runtime = openProcess({ home: temp.home, env });
    try {
      await writeCliConfig(runtime, { userId: 'u1' });
      await writeCliConfig(runtime, {
        model: { baseUrl: 'http://127.0.0.1:11434/v1', apiKey: 'sk-2', model: 'm2' },
      });
    } finally {
      runtime.dispose();
    }

    const settings = await settingsOf(temp);
    expect(settings.userId).toBe('u1');
    expect(settings.endpoint?.model).toBe('m2');
  });
});

it('无显式数据根时，后续上下文继续使用已解析的主目录', async () => {
  const homedir = fakeHomedir();
  const settings = await loadSettings({}, { homedir });
  expect(settings.home).toBe(path.join(homedir, '.topos'));
  const reopened = openProcess({ home: settings.home, env: {} });
  try {
    await reopened.docs.write('cli/selection.json', '{"workspaceId":"isolated"}');
    expect(fs.readFileSync(path.join(homedir, '.topos', 'cli', 'selection.json'), 'utf8')).toBe(
      '{"workspaceId":"isolated"}',
    );
  } finally {
    reopened.dispose();
  }
});
