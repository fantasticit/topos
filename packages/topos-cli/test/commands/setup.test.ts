/**
 * 配置向导的**逻辑层**（`commands/setup.ts`）。
 *
 * 向导拆成两半：这一半是纯函数（字段、默认值、校验、下一步），另一半是
 * 一个只管画和收按键的组件。分开的理由与 `render/input.tsx` 里那条一样——
 * 键位与校验若写在钩子里，就只能靠渲染整棵树来测，而"用户名里带个斜杠会怎样"
 * 这种问题值得用一行断言回答，不值得起一个终端。
 *
 * **落盘那一步也在这里**，不在组件里：`src/render/` 一行 `node:fs` 都不许有
 * （`layer-boundaries.test.ts` 守着），而这不是洁癖——非交互模式、stdio 服务端、
 * 测试进程里根本没有终端。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { openProcess } from '@/commands/runtime.js';
import {
  SETUP_FIELDS,
  advance,
  applySetup,
  defaultSetupValues,
  isComplete,
  type SetupValues,
} from '@/commands/setup.js';
import { resolveSettings } from '@/commands/settings.js';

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

function fieldOf(key: string): (typeof SETUP_FIELDS)[number] {
  const found = SETUP_FIELDS.find((one) => one.key === key);
  if (found === undefined) {
    throw new Error(`没有这个字段：${key}`);
  }
  return found;
}

describe('setup：默认值', () => {
  it('用户名默认取系统用户名', () => {
    const values = defaultSetupValues({ username: '小明', homedir: '/home/xiaoming' }, {});

    expect(values.userId).toBe('小明');
  });

  it('系统用户名带着路径分隔符时**不拿它当默认值**——那是个建不出来的目录名', () => {
    // Windows 上 `os.userInfo().username` 可能是 `DOMAIN\user` 这种形态。
    const values = defaultSetupValues({ username: 'DOMAIN\\user', homedir: '/h' }, {});

    expect(values.userId).toBe('local');
  });

  it('已经配过的值优先于系统默认——重跑向导是**改配置**，不是从头来过', () => {
    const values = defaultSetupValues(
      { username: '小明', homedir: '/h' },
      { userId: '既有用户', model: { baseUrl: 'http://127.0.0.1:1/v1', model: 'm-old' } },
    );

    expect(values.userId).toBe('既有用户');
    expect(values.model).toBe('m-old');
  });

  it('密钥**不预填**：屏幕上不重现一把已经存着的密钥', () => {
    const values = defaultSetupValues(
      { username: 'u', homedir: '/h' },
      { model: { apiKey: 'sk-existing' } },
    );

    expect(values.apiKey).toBe('');
  });
});

describe('setup：逐字段校验', () => {
  it('用户名不接受路径分隔符与 `..`', () => {
    const field = fieldOf('userId');

    expect(field.validate('好名字')).toBeUndefined();
    expect(field.validate('a/b')).toBeDefined();
    expect(field.validate('..')).toBeDefined();
    expect(field.validate('  ')).toBeDefined();
  });

  it('端点地址得是个能解析的 URL', () => {
    const field = fieldOf('baseUrl');

    expect(field.validate('http://127.0.0.1:11434/v1')).toBeUndefined();
    expect(field.validate('随便写点什么')).toBeDefined();
  });

  it('数据根得是绝对路径——相对路径会随着你在哪个目录里敲命令而变', () => {
    const field = fieldOf('home');

    expect(field.validate('/tmp/topos-data')).toBeUndefined();
    expect(field.validate('./data')).toBeDefined();
  });
});

describe('setup：一步一步走', () => {
  const values: SetupValues = {
    userId: 'u',
    home: '/tmp/h',
    workspaceId: 'default',
    baseUrl: 'http://127.0.0.1:11434/v1',
    apiKey: 'sk-x',
    model: 'm',
  };

  it('填对了就前进一步', () => {
    const next = advance({ index: 0, values, error: undefined }, '小明');

    expect(next.index).toBe(1);
    expect(next.values.userId).toBe('小明');
    expect(next.error).toBeUndefined();
  });

  it('填错了**停在原地并说明原因**，不是跳过去', () => {
    const next = advance({ index: 0, values, error: undefined }, 'a/b');

    expect(next.index).toBe(0);
    expect(next.error).toBeDefined();
    // 错误的值不该被记下来：留着它，用户回头会以为自己已经填过了。
    expect(next.values.userId).toBe('u');
  });

  it('直接回车即接受默认值', () => {
    const next = advance({ index: 0, values, error: undefined }, '');

    expect(next.index).toBe(1);
    expect(next.values.userId).toBe('u');
  });

  it('走完最后一个字段就算完成', () => {
    const last = SETUP_FIELDS.length - 1;

    expect(isComplete(advance({ index: last, values, error: undefined }, ''))).toBe(true);
    expect(isComplete({ index: last, values, error: undefined })).toBe(false);
  });
});

describe('setup：落盘', () => {
  it('写完之后，解析出来的设置就是刚才填的那些', async () => {
    const temp = home();
    const runtime = openProcess({ home: temp.home, env: {} });
    try {
      await applySetup(runtime, {
        userId: '小明',
        home: temp.home,
        workspaceId: 'ws-1',
        baseUrl: 'http://127.0.0.1:11434/v1',
        apiKey: 'sk-new',
        model: 'm-new',
      });

      const settings = await resolveSettings(runtime, {});
      expect(settings.userId).toBe('小明');
      expect(settings.workspaceId).toBe('ws-1');
      expect(settings.endpoint).toEqual({
        baseUrl: 'http://127.0.0.1:11434/v1',
        apiKey: 'sk-new',
        model: 'm-new',
      });
    } finally {
      runtime.dispose();
    }
  });

  it('留空的密钥不覆盖已经存着的那把', async () => {
    const temp = home();
    const runtime = openProcess({ home: temp.home, env: {} });
    const base = {
      userId: 'u',
      home: temp.home,
      workspaceId: 'default',
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: 'm',
    };
    try {
      await applySetup(runtime, { ...base, apiKey: 'sk-kept' });
      // 第二次重跑向导：密钥那一格不预填，用户直接回车跳过。
      await applySetup(runtime, { ...base, apiKey: '', model: 'm-2' });

      const settings = await resolveSettings(runtime, {});
      expect(settings.endpoint?.apiKey).toBe('sk-kept');
      expect(settings.endpoint?.model).toBe('m-2');
    } finally {
      runtime.dispose();
    }
  });
});
