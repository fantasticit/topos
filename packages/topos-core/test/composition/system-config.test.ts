/**
 * **一份系统配置：`<home>/config.json`**（默认即 `~/.topos/config.json`）。
 *
 * 从前是三份，各在各的地方、结构还都不一样：命令行的端点在 `cli/config.json`，
 * 桌面端的模型档案在 `users/<uid>/models.json`，桌面端选中的工作区在
 * `desktop/config.json`。同一台机器上要配两遍，且"我在桌面端配好的模型"在命令行里
 * 根本不存在。
 *
 * ## 里面放什么
 *
 * **模型数组 + 工作空间登记**，两样都是"这台机器上有什么"这类事实。外部资产与专家不在
 * 里面：它们的正文是 markdown 与 JSON 文件，靠各自所有者扫描目录发现，
 * 往配置里再抄一份清单只会多一处会过期的真相。
 *
 * ## 工作空间登记为什么必须有
 *
 * 工作空间现在可以是用户自己挑的任意文件夹，那个路径不写下来就没人知道——
 * 目录扫描找得到 `~/topos/` 底下的，找不到用户指到别处的那些。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  EMPTY_SYSTEM_CONFIG,
  SYSTEM_CONFIG_KEY,
  createProcessContext,
  readSystemConfig,
  registerWorkspaceEntry,
  removeWorkspaceEntry,
  visibleWorkspaceEntries,
  writeSystemConfig,
  type SystemConfig,
} from '@/composition';

const homes: string[] = [];

afterEach(async () => {
  await Promise.all(homes.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function openFresh() {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-sysconf-'));
  homes.push(home);
  return { home, process: createProcessContext({ home }) };
}

describe('系统配置的落点', () => {
  it('就叫 config.json，且在 home 根下——默认即 ~/.topos/config.json', () => {
    expect(SYSTEM_CONFIG_KEY).toBe('config.json');
  });

  it('没有这个文件时读出一份空的，不抛——第一次开机是正常状态', async () => {
    const { process: runtime } = await openFresh();
    try {
      const config = await readSystemConfig(runtime.docs);

      expect(config.models.profiles).toEqual([]);
      expect(config.workspaces).toEqual([]);
    } finally {
      runtime.dispose();
    }
  });

  it('坏掉的 config.json 退回空的，不抛——抛的代价是客户端连配置界面都进不去', async () => {
    const { process: runtime } = await openFresh();
    try {
      await runtime.docs.write(SYSTEM_CONFIG_KEY, '{ 这不是 JSON');

      const config = await readSystemConfig(runtime.docs);

      expect(config.workspaces).toEqual([]);
    } finally {
      runtime.dispose();
    }
  });

  it('写进去再读出来是同一份', async () => {
    const { process: runtime } = await openFresh();
    try {
      const config: SystemConfig = {
        version: 2,
        models: {
          currentId: 'p1',
          /*
           * 读回来会补上它（`modelsOf` 是显式重建对象）：没有任何能力指派过模型时
           * 就是一张空表。这一行不在，`modelsOf` 漏列一行也不会红——而漏列的现象是
           * 用户配好的扩展模型指派重启之后没了。
           */
          bindings: {},
          channels: [
            {
              id: 'c1',
              displayName: '本地渠道',
              protocol: 'openai-compatible',
              baseUrl: 'http://127.0.0.1:9',
              auth: 'bearer',
            },
          ],
          profiles: [
            {
              id: 'p1',
              channelId: 'c1',
              displayName: '甲',
              remoteModelId: 'm',
              purpose: 'chat',
              inputModalities: ['text'],
              outputModalities: ['text'],
              defaults: { purpose: 'chat' },
              fillUsage: [],
            },
          ],
          channelSecrets: { c1: 'sk' },
        },
        workspaces: [{ id: 'w1', name: '我的项目', root: '/tmp/我的项目' }],
      };
      await writeSystemConfig(runtime.docs, config);

      expect(await readSystemConfig(runtime.docs)).toEqual(config);
    } finally {
      runtime.dispose();
    }
  });

  it('隐藏工作区不再进入列表，但登记与路径保持不变', async () => {
    const { process: runtime } = await openFresh();
    try {
      const config: SystemConfig = {
        ...EMPTY_SYSTEM_CONFIG,
        workspaces: [{ id: 'w1', name: '项目', root: '/tmp/项目', hidden: true }],
      };
      await writeSystemConfig(runtime.docs, config);

      const stored = await readSystemConfig(runtime.docs);
      expect(stored.workspaces).toEqual(config.workspaces);
      expect(visibleWorkspaceEntries(stored)).toEqual([]);
    } finally {
      runtime.dispose();
    }
  });

  it('完整保留扩展配置口袋——core 不解释插件命名空间', async () => {
    const { process: runtime } = await openFresh();
    try {
      await runtime.docs.write(
        SYSTEM_CONFIG_KEY,
        JSON.stringify({
          version: 2,
          models: { currentId: null, bindings: {}, profiles: [], secrets: {} },
          workspaces: [],
          extensions: {
            'fixture.extension': {
              version: 1,
              entries: [{ id: 'local-tools', enabled: false }],
            },
          },
        }),
      );

      expect((await readSystemConfig(runtime.docs)).extensions).toEqual({
        'fixture.extension': {
          version: 1,
          entries: [{ id: 'local-tools', enabled: false }],
        },
      });
    } finally {
      runtime.dispose();
    }
  });

  it('读取并再次写入更高版本时不降级版本，也不把双层模型配置当旧格式折叠', async () => {
    const { process: runtime } = await openFresh();
    try {
      await runtime.docs.write(
        SYSTEM_CONFIG_KEY,
        JSON.stringify({
          version: 3,
          models: {
            currentId: 'p1',
            bindings: {},
            channels: [
              {
                id: 'c1',
                displayName: '未来渠道',
                protocol: 'openai-compatible',
                baseUrl: 'http://127.0.0.1:9/v1',
                auth: 'none',
              },
            ],
            profiles: [
              {
                id: 'p1',
                channelId: 'c1',
                displayName: '未来模型',
                remoteModelId: 'future-model',
                purpose: 'chat',
                inputModalities: ['text'],
                outputModalities: ['text'],
                defaults: { purpose: 'chat' },
                fillUsage: [],
              },
            ],
            channelSecrets: {},
          },
          workspaces: [],
        }),
      );

      const config = await readSystemConfig(runtime.docs);
      await writeSystemConfig(runtime.docs, config);
      const stored = JSON.parse((await runtime.docs.read(SYSTEM_CONFIG_KEY)) ?? '{}') as {
        version?: number;
      };

      expect(config.version).toBe(3);
      expect(config.models.profiles[0]?.remoteModelId).toBe('future-model');
      expect(stored.version).toBe(3);
    } finally {
      runtime.dispose();
    }
  });

  it('v2 档案缺少 defaults 时按用途补成可运行的空预设', async () => {
    const { process: runtime } = await openFresh();
    try {
      await runtime.docs.write(
        SYSTEM_CONFIG_KEY,
        JSON.stringify({
          version: 2,
          models: {
            currentId: 'chat',
            bindings: {},
            channels: [
              {
                id: 'local',
                displayName: '本地渠道',
                protocol: 'openai-compatible',
                baseUrl: 'http://127.0.0.1:11434/v1',
                auth: 'none',
              },
            ],
            profiles: ['chat', 'embedding', 'acme.render'].map((purpose) => ({
              id: purpose,
              channelId: 'local',
              displayName: purpose,
              remoteModelId: purpose,
              purpose,
              inputModalities: ['text'],
              outputModalities: purpose === 'acme.render' ? ['image'] : ['text'],
              fillUsage: [],
            })),
            channelSecrets: {},
          },
          workspaces: [],
        }),
      );

      const config = await readSystemConfig(runtime.docs);

      expect(config.models.profiles.map((profile) => profile.defaults)).toEqual([
        { purpose: 'chat' },
        { purpose: 'embedding' },
        { purpose: 'acme.render' },
      ]);
    } finally {
      runtime.dispose();
    }
  });
});

describe('模型资料库开关', () => {
  const base = (catalogAutoUpdate?: boolean): SystemConfig => ({
    version: 2,
    models: {
      currentId: null,
      bindings: {},
      channels: [],
      profiles: [],
      channelSecrets: {},
      ...(catalogAutoUpdate === undefined ? {} : { catalogAutoUpdate }),
    },
    workspaces: [],
  });

  it('关闭状态读盘后还在——这一格漏了就等于用户关不掉出网', async () => {
    const { process: runtime } = await openFresh();
    try {
      await writeSystemConfig(runtime.docs, base(false));
      expect((await readSystemConfig(runtime.docs)).models.catalogAutoUpdate).toBe(false);
    } finally {
      await runtime.dispose();
    }
  });

  it('没写过时保持缺席，由读取方按开启解释', async () => {
    const { process: runtime } = await openFresh();
    try {
      await writeSystemConfig(runtime.docs, base());
      expect((await readSystemConfig(runtime.docs)).models.catalogAutoUpdate).toBeUndefined();
    } finally {
      await runtime.dispose();
    }
  });
});

describe('工作空间登记', () => {
  const empty: SystemConfig = {
    version: 2,
    models: {
      currentId: null,
      bindings: {},
      channels: [],
      profiles: [],
      channelSecrets: {},
    },
    workspaces: [],
  };

  it('登记一个带自定义路径的——不写下来就没人知道它在哪', () => {
    const next = registerWorkspaceEntry(empty, { id: 'w1', name: '我的项目', root: '/tmp/x' });

    expect(next.workspaces).toEqual([{ id: 'w1', name: '我的项目', root: '/tmp/x' }]);
  });

  it('同 id 是替换而不是追加——改一次路径不该留下两条互相矛盾的登记', () => {
    const once = registerWorkspaceEntry(empty, { id: 'w1', name: '旧', root: '/tmp/旧' });
    const twice = registerWorkspaceEntry(once, { id: 'w1', name: '新', root: '/tmp/新' });

    expect(twice.workspaces).toHaveLength(1);
    expect(twice.workspaces[0]?.root).toBe('/tmp/新');
  });

  it('不带 root 的照样登记——那表示它用缺省落点', () => {
    const next = registerWorkspaceEntry(empty, { id: 'w1', name: '默认的' });

    expect(next.workspaces[0]?.root).toBeUndefined();
  });

  it('注销一个之后就不在了', () => {
    const once = registerWorkspaceEntry(empty, { id: 'w1', name: 'x' });

    expect(removeWorkspaceEntry(once, 'w1').workspaces).toEqual([]);
  });

  it('注销一个本来就没有的，不抛——幂等', () => {
    expect(() => removeWorkspaceEntry(empty, '从来没有过')).not.toThrow();
  });

  it('**其余字段原样保留**：登记一个工作空间不该把模型配置抹掉', () => {
    const withModel: SystemConfig = {
      ...empty,
      models: {
        currentId: 'p1',
        bindings: {},
        channels: [],
        profiles: [],
        channelSecrets: { c1: 'sk' },
      },
    };

    const next = registerWorkspaceEntry(withModel, { id: 'w1', name: 'x' });

    expect(next.models).toEqual(withModel.models);
  });
});
