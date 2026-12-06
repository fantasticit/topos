/**
 * **命令行与桌面端读同一份模型档案。**
 *
 * 在此之前是两套：命令行是单个端点（环境变量 + `cli/config.json` 的 `model` 段），
 * 桌面端是多档案（`models.json` 带 `currentId`）。同一台机器上要配两遍，且配出来的
 * 东西**结构都不一样**——"我在桌面端配好的模型"在命令行里根本不存在。
 *
 * ## 优先级
 *
 * 环境变量仍在最前：脚本化场景要能临时换个端点跑一次，而那不该污染共用的档案。
 * 其次是共用档案的当前档案；最后才是 `cli/config.json` 里的旧配置——它只为
 * 「升级之前配过」这一种情况留着。
 */
import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  SYSTEM_CONFIG_KEY,
  readSystemConfig,
  selectModelProfile,
  upsertModelChannel,
  upsertModelProfile,
} from '@topos/core';

import { runCli } from '@/cli.js';
import { ENV_KEYS } from '@/commands/config.js';
import { createInProcessConnector } from '@/commands/connect.js';
import { openProcess } from '@/commands/runtime.js';
import { resolveSettings, CLI_CONFIG_DOC_KEY, assertModelSettings } from '@/commands/settings.js';

import { callsToolTurn, fakeModel, makeHome, saysTurn } from '../fixtures/agent-home.js';
import type { TempHome } from '../fixtures/agent-home.js';

const homes: TempHome[] = [];

afterEach(async () => {
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

function home(): TempHome {
  const made = makeHome();
  homes.push(made);
  return made;
}

/** 往共用档案里写一个档案并选中它——这正是桌面端配完之后盘上的样子。 */
async function plantSharedProfile(
  temp: TempHome,
  overrides: {
    readonly currentId?: string | null;
    readonly purpose?: 'chat' | 'unclassified';
    readonly auth?: 'bearer' | 'none';
    readonly thinking?: unknown;
    readonly contextWindow?: number;
    readonly inputModalities?: readonly string[];
    readonly protocol?: 'openai-compatible' | 'anthropic-messages';
    readonly credentialHeader?: 'x-api-key' | 'authorization';
  } = {},
): Promise<void> {
  const env = { [ENV_KEYS.home]: temp.home };
  const runtime = openProcess({ home: temp.home, env });
  try {
    const doc = {
      bindings: {},
      channels: [
        {
          id: 'c1',
          displayName: '共用渠道',
          protocol: overrides.protocol ?? 'openai-compatible',
          baseUrl: 'http://127.0.0.1:8080',
          auth: overrides.auth ?? 'bearer',
          ...(overrides.credentialHeader === undefined
            ? {}
            : { credentialHeader: overrides.credentialHeader }),
        },
      ],
      profiles: [
        {
          id: 'p1',
          channelId: 'c1',
          displayName: '桌面端配的那个',
          remoteModelId: '共用模型',
          purpose: overrides.purpose ?? 'chat',
          inputModalities: overrides.inputModalities ?? ['text'],
          outputModalities: ['text'],
          defaults: {
            purpose: overrides.purpose ?? 'chat',
            temperature: 0.2,
            topP: 0.8,
            maxOutputTokens: 4096,
          },
          fillUsage: [],
          ...(overrides.contextWindow === undefined
            ? {}
            : { contextWindow: overrides.contextWindow }),
          ...(overrides.thinking === undefined ? {} : { thinking: overrides.thinking }),
        },
      ],
      channelSecrets: overrides.auth === 'none' ? {} : { c1: 'sk-共用' },
      currentId: overrides.currentId === undefined ? 'p1' : overrides.currentId,
    };
    await runtime.docs.write(
      SYSTEM_CONFIG_KEY,
      JSON.stringify({ version: 2, models: doc, workspaces: [] }),
    );
  } finally {
    runtime.dispose();
  }
}

async function settingsOf(
  temp: TempHome,
  extra: Readonly<Record<string, string>> = {},
): Promise<Awaited<ReturnType<typeof resolveSettings>>> {
  const env = { [ENV_KEYS.home]: temp.home, ...extra };
  const runtime = openProcess({ home: temp.home, env });
  try {
    /*
     * **`homedir` 必须注入到临时目录里。**
     *
     * 不注入的话，引导文件那一层会去读开发者本机真实的 `~/.topos/home.json`——
     * 那里面的 `user` 一旦不是 `local`，这些用例就会去另一个用户目录下找档案，
     * 然后以一种和产品缺陷一模一样的方式失败。这个坑本仓库踩过不止一次。
     */
    return await resolveSettings(runtime, env, { homedir: temp.home });
  } finally {
    runtime.dispose();
  }
}

describe('命令行读共用的模型档案', () => {
  it('模型默认思考只作用于原端点，临时覆盖端点不继承', async () => {
    const temp = home();
    await plantSharedProfile(temp, {
      thinking: { kind: 'toggle', mapping: 'enable_thinking', defaultValue: 'enabled' },
    });
    expect((await settingsOf(temp)).chatModelDefaults.thinking).toEqual({
      toggle: { parameter: 'enable_thinking', enabled: true },
    });
    const changed = await settingsOf(temp, { [ENV_KEYS.baseUrl]: 'http://127.0.0.1:9090' });
    expect(changed.chatModelDefaults.thinking).toBeUndefined();
    expect(changed.chatModelDefaults.temperature).toBe(0.2);
  });

  it('损坏配置可被诊断读取，但实际运行必须拒绝', async () => {
    const temp = home();
    await plantSharedProfile(temp, {
      thinking: { kind: 'toggle', mapping: 'enable_thinking', defaultValue: '' },
    });
    const settings = await settingsOf(temp);
    expect(settings.modelConfigurationError).toBeTypeOf('string');
    expect(() => assertModelSettings(settings)).toThrow();
    expect(settings.warnings).toContain(settings.modelConfigurationError);
  });
  it('桌面端配好的模型，命令行直接就能用', async () => {
    const temp = home();
    await plantSharedProfile(temp);

    const settings = await settingsOf(temp);

    expect(settings.endpoint).toEqual({
      baseUrl: 'http://127.0.0.1:8080',
      apiKey: 'sk-共用',
      model: '共用模型',
    });
  });

  it('共用渠道是 Anthropic Messages 时端点带上协议；环境变量临时换端点时不继承', async () => {
    const temp = home();
    await plantSharedProfile(temp, { protocol: 'anthropic-messages' });

    expect((await settingsOf(temp)).endpoint).toMatchObject({ protocol: 'anthropic-messages' });
    const changed = await settingsOf(temp, { [ENV_KEYS.baseUrl]: 'http://127.0.0.1:9090' });
    expect(changed.endpoint).not.toHaveProperty('protocol');
  });

  it('共用渠道声明凭证走 Authorization 时端点带上该声明', async () => {
    const temp = home();
    await plantSharedProfile(temp, {
      protocol: 'anthropic-messages',
      credentialHeader: 'authorization',
    });

    expect((await settingsOf(temp)).endpoint).toMatchObject({ credentialHeader: 'authorization' });
  });

  it.each(['chat', 'unclassified'] as const)(
    '桌面改用本机模型后命令行仍读取此前的 %s API 模型',
    async (purpose) => {
      const temp = home();
      await plantSharedProfile(temp, { purpose });
      const runtime = openProcess({ home: temp.home, env: { [ENV_KEYS.home]: temp.home } });
      try {
        const config = await readSystemConfig(runtime.docs);
        const api = config.models.profiles[0]!;
        const channel = {
          id: 'local',
          displayName: '本机',
          protocol: 'local-client',
          providerId: 'fixture',
          baseUrl: '',
          auth: 'none',
        } as const;
        const models = upsertModelProfile(upsertModelChannel(config.models, channel, undefined), {
          ...api,
          id: 'local-default',
          channelId: channel.id,
          purpose: 'chat',
          defaults: { purpose: 'chat' },
        });
        const selected = selectModelProfile(models, 'local-default');
        expect(selected?.currentId).toBe('local-default');
        await runtime.docs.write(
          SYSTEM_CONFIG_KEY,
          JSON.stringify({ ...config, models: selected }),
        );
      } finally {
        runtime.dispose();
      }
      expect((await settingsOf(temp)).endpoint).toMatchObject({
        model: '共用模型',
        apiKey: 'sk-共用',
      });

      const editor = openProcess({ home: temp.home, env: { [ENV_KEYS.home]: temp.home } });
      try {
        const config = await readSystemConfig(editor.docs);
        const models = upsertModelProfile(config.models, {
          ...config.models.profiles.find((profile) => profile.id === 'p1')!,
          purpose: 'embedding',
          defaults: { purpose: 'embedding' },
        });
        await editor.docs.write(SYSTEM_CONFIG_KEY, JSON.stringify({ ...config, models }));
      } finally {
        editor.dispose();
      }
      expect((await settingsOf(temp)).endpoint).toBeUndefined();
    },
  );

  it('环境变量仍然盖过共用档案——脚本化要能临时换个端点跑一次', async () => {
    const temp = home();
    await plantSharedProfile(temp);

    const settings = await settingsOf(temp, {
      [ENV_KEYS.baseUrl]: 'http://127.0.0.1:9',
      [ENV_KEYS.apiKey]: 'sk-临时',
      [ENV_KEYS.model]: '临时模型',
    });

    expect(settings.endpoint?.model).toBe('临时模型');
    expect(settings.chatModelDefaults).toEqual({});
  });

  it('TOPOS_MODEL 临时换模时，真实请求不携带原档案的参数预设', async () => {
    const temp = home();
    await plantSharedProfile(temp);
    const model = fakeModel([saysTurn('完成')]);

    const code = await runCli(
      ['run', '验证临时换模', '--session', 'temporary-model-defaults'],
      { out: () => undefined, err: () => undefined },
      {
        env: { ...temp.env(), [ENV_KEYS.model]: '临时模型' },
        now: () => 1_700_000_000_000,
        connect: createInProcessConnector({
          modelTransport: model,
          now: () => 1_700_000_000_000,
        }),
      },
    );

    expect(code).toBe(0);
    expect(model.requests[0]).toMatchObject({ model: '临时模型' });
    expect(model.requests[0]?.temperature).toBeUndefined();
    expect(model.requests[0]?.topP).toBeUndefined();
    expect(model.requests[0]?.maxOutputTokens).toBeUndefined();
  });

  it('当前模型的对话预设进入真实模型请求', async () => {
    const temp = home();
    await plantSharedProfile(temp);
    const model = fakeModel([saysTurn('完成')]);

    const code = await runCli(
      ['run', '验证模型预设', '--session', 'model-defaults'],
      {
        out: () => undefined,
        err: () => undefined,
      },
      {
        env: { ...temp.env(), [ENV_KEYS.model]: '' },
        now: () => 1_700_000_000_000,
        connect: createInProcessConnector({
          modelTransport: model,
          now: () => 1_700_000_000_000,
        }),
      },
    );

    expect(code).toBe(0);
    expect(model.requests[0]).toMatchObject({
      temperature: 0.2,
      topP: 0.8,
      maxOutputTokens: 4096,
    });
  });

  it('无认证渠道不要求 API Key，并把认证方式交给传输层', async () => {
    const temp = home();
    await plantSharedProfile(temp, { auth: 'none' });

    const settings = await settingsOf(temp);

    expect(settings.endpoint).toEqual({
      baseUrl: 'http://127.0.0.1:8080',
      apiKey: '',
      model: '共用模型',
      auth: 'none',
    });
    expect(settings.missing).not.toContain(ENV_KEYS.apiKey);
  });

  it('仅用环境变量指定本地端点和模型时不强制要求 API Key', async () => {
    const temp = home();

    const settings = await settingsOf(temp, {
      [ENV_KEYS.baseUrl]: 'http://127.0.0.1:11434/v1',
      [ENV_KEYS.model]: 'qwen3',
    });

    expect(settings.endpoint).toEqual({
      baseUrl: 'http://127.0.0.1:11434/v1',
      apiKey: '',
      model: 'qwen3',
      auth: 'none',
    });
    expect(settings.missing).not.toContain(ENV_KEYS.apiKey);
  });

  it('没选过当前档案就是没配——绝不随手挑一个顶上', async () => {
    const temp = home();
    await plantSharedProfile(temp, { currentId: null });

    const settings = await settingsOf(temp);

    // 挑错端点的账单比一条"还没配模型"贵得多。
    expect(settings.endpoint).toBeUndefined();
    expect(settings.missing.length).toBeGreaterThan(0);
  });

  it('档案里的用量口径与窗口也一并生效——它们本来就是同一份配置', async () => {
    const temp = home();
    const env = { [ENV_KEYS.home]: temp.home };
    const runtime = openProcess({ home: temp.home, env });
    try {
      await runtime.docs.write(
        SYSTEM_CONFIG_KEY,
        JSON.stringify({
          version: 1,
          models: {
            currentId: 'p1',
            profiles: [
              {
                id: 'p1',
                displayName: 'x',
                baseUrl: 'http://127.0.0.1:8080',
                model: 'm',
                fillUsage: ['cacheWriteTokens'],
                contextWindow: 128_000,
                usageScope: 'cache-excluded',
              },
            ],
            secrets: { p1: 'sk' },
          },
          workspaces: [],
        }),
      );
    } finally {
      runtime.dispose();
    }

    const settings = await settingsOf(temp);

    expect(settings.contextWindow).toBe(128_000);
    expect(settings.usageScope).toBe('cache-excluded');
    expect(settings.fillUsage).toEqual(['cacheWriteTokens']);
  });

  it('环境变量切到另一模型时不携带共用档案的窗口', async () => {
    const temp = home();
    await plantSharedProfile(temp, { contextWindow: 128_000 });

    const settings = await settingsOf(temp, { [ENV_KEYS.model]: '临时模型' });

    expect(settings.contextWindow).toBeUndefined();
  });

  it('升级之前配在 cli/config.json 里的仍然能用——不能让一次升级把人的配置弄丢', async () => {
    const temp = home();
    const env = { [ENV_KEYS.home]: temp.home };
    const runtime = openProcess({ home: temp.home, env });
    try {
      await runtime.docs.write(
        CLI_CONFIG_DOC_KEY,
        JSON.stringify({
          model: { baseUrl: 'http://127.0.0.1:7', apiKey: 'sk-旧', model: '旧模型' },
        }),
      );
    } finally {
      runtime.dispose();
    }

    const settings = await settingsOf(temp);

    expect(settings.endpoint?.model).toBe('旧模型');
  });

  it('共用档案盖过旧配置——迁移之后以共用那份为准', async () => {
    const temp = home();
    const env = { [ENV_KEYS.home]: temp.home };
    const runtime = openProcess({ home: temp.home, env });
    try {
      await runtime.docs.write(
        CLI_CONFIG_DOC_KEY,
        JSON.stringify({
          model: { baseUrl: 'http://127.0.0.1:7', apiKey: 'sk-旧', model: '旧模型' },
        }),
      );
    } finally {
      runtime.dispose();
    }
    await plantSharedProfile(temp);

    const settings = await settingsOf(temp);

    expect(settings.endpoint?.model).toBe('共用模型');
  });

  it.each([
    [['text', 'image'], true],
    [['text'], false],
  ] as const)('档案输入模态 %j：Read 读到的图随下一次请求发出 = %s', async (modalities, sent) => {
    const temp = home();
    await plantSharedProfile(temp, { inputModalities: modalities });
    const image = path.join(temp.home, 'shot.png');
    writeFileSync(image, new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]));
    const model = fakeModel([callsToolTurn('c1', 'Read', { path: image }), saysTurn('完成')]);

    const code = await runCli(
      ['run', '看图', '--session', 'read-image'],
      { out: () => undefined, err: () => undefined },
      {
        env: { ...temp.env(), [ENV_KEYS.model]: '' },
        now: () => 1_700_000_000_000,
        connect: createInProcessConnector({ modelTransport: model, now: () => 1_700_000_000_000 }),
      },
    );

    expect(code).toBe(0);
    expect(model.requests).toHaveLength(2);
    expect(model.requests[1]?.inlineMedia !== undefined).toBe(sent);
  });
});
