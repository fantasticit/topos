/**
 * **给一块能力指派模型**（`plugin.set-model`）。
 *
 * 模型指派住在通用绑定表里，键由声明它的包拥有；平台不为具体能力增加具名字段。
 *
 * 这份用例守的是新那条路的三件事：
 *
 *  1. **它是通用的**——入参只包含「哪一块、哪一格槽、指到哪个档案」；
 *  2. **写不进脏东西**——槽必须属于那一块，档案必须真的存在（悄悄写进去的现象是
 *     卡片显示「已配置」，而第一次用它才报「没有这个档案」）；
 *  3. **两块互不干扰**——指派其中一块不会顺手改掉另一块，那是两次不同的授权、
 *     两份不同的账单。
 */
import { describe, expect, it } from 'vitest';

import { EMPTY_MODEL_DOC, upsertModelChannel, upsertModelProfile } from '@topos/core';

import { dispatchControl } from '@/control.js';
import { mutateModelDoc, readModelDoc } from '@/model-doc.js';

import { withHost } from './support.js';
import { syntheticPluginCatalog, syntheticPluginManifest } from './synthetic-plugin.js';

type Host = Parameters<typeof dispatchControl>[0];

const READER = 'fixture.reader-model';
const WRITER = 'fixture.writer-model';
const PLUGIN_CATALOG = syntheticPluginCatalog([
  syntheticPluginManifest({
    id: '@fixture/model-reader',
    key: 'model-reader',
    modelSlots: [
      {
        key: READER,
        title: '读取模型',
        hint: '用于读取。',
        requirements: {
          anyOf: [{ purpose: 'chat', inputModalities: ['text'], outputModalities: ['text'] }],
        },
      },
    ],
  }),
  syntheticPluginManifest({
    id: '@fixture/model-writer',
    key: 'model-writer',
    modelSlots: [
      {
        key: WRITER,
        title: '写入模型',
        hint: '用于写入。',
        requirements: {
          anyOf: [
            {
              purpose: 'fixture.render',
              inputModalities: ['text'],
              outputModalities: ['image'],
            },
          ],
        },
      },
    ],
  }),
]);

const PROFILE = {
  id: 'v1',
  channelId: 'c1',
  displayName: '看图的那个',
  remoteModelId: 'qwen-vl',
  purpose: 'chat' as const,
  inputModalities: ['text', 'image'] as const,
  outputModalities: ['text'] as const,
  defaults: { purpose: 'chat' as const },
  fillUsage: [],
};
const DRAW = {
  ...PROFILE,
  id: 'd1',
  displayName: '画图的那个',
  remoteModelId: 'gpt-image-1',
  purpose: 'fixture.render' as const,
  inputModalities: ['text'] as const,
  outputModalities: ['image'] as const,
  defaults: { purpose: 'fixture.render' as const },
};

async function plantProfiles(host: Host, apiKey: string | null = 'sk'): Promise<void> {
  const channel = upsertModelChannel(
    EMPTY_MODEL_DOC,
    {
      id: 'c1',
      displayName: '测试渠道',
      protocol: 'openai-compatible',
      baseUrl: 'http://127.0.0.1:11434/v1',
      auth: 'bearer',
    },
    apiKey ?? undefined,
  );
  const one = upsertModelProfile(channel, PROFILE);
  await mutateModelDoc(host.process.docs, () => ({
    doc: upsertModelProfile(one, DRAW),
    result: undefined,
  }));
}

async function setModel(
  host: Host,
  params: Record<string, unknown>,
): Promise<{ ok: boolean; rows: readonly { id: string; needsConfig?: string }[] }> {
  const reply = await dispatchControl(host, {
    jsonrpc: '2.0',
    id: 1,
    method: 'plugin.set-model',
    params,
  });
  if (!('result' in reply)) {
    return { ok: false, rows: [] };
  }
  return {
    ok: true,
    rows: (
      reply.result as readonly {
        capability: { key: string };
        enablement: { needsConfig?: string };
      }[]
    ).map((row) => ({ id: row.capability.key, ...row.enablement })),
  };
}

async function bindingsOf(host: Host): Promise<Readonly<Record<string, string>>> {
  return (await readModelDoc(host.process.docs)).bindings;
}

describe('plugin.set-model', () => {
  it('指派之后落在绑定表里，而回执是整张能力表', async () => {
    await withHost(
      async (host) => {
        await plantProfiles(host);

        const { ok, rows } = await setModel(host, {
          pluginId: '@fixture/model-reader',
          key: READER,
          profileId: 'v1',
        });

        expect(ok).toBe(true);
        expect(await bindingsOf(host)).toEqual({ [READER]: 'v1' });
        /*
         * **回执给整张表**，与 `plugin.set-enabled` 同一条理由：这一下会改变某一行的
         * 「还差一件配置」，只回被点的那一行的话，界面上别的行要等下次刷新才跟上。
         */
        expect(rows.find((one) => one.id === 'model-reader')?.needsConfig).toBeUndefined();
      },
      { pluginCatalog: PLUGIN_CATALOG },
    );
  });

  /**
   * **两块是两次不同的指派。** 共用一格的后果很具体：用户为一块能力挑了一个模型，
   * 另一块的指派被顺手改掉，而界面上看不出任何区别。
   */
  it('指派一块不会动到另一块', async () => {
    await withHost(
      async (host) => {
        await plantProfiles(host);
        await setModel(host, { pluginId: '@fixture/model-reader', key: READER, profileId: 'v1' });

        await setModel(host, { pluginId: '@fixture/model-writer', key: WRITER, profileId: 'd1' });

        expect(await bindingsOf(host)).toEqual({ [READER]: 'v1', [WRITER]: 'd1' });
      },
      { pluginCatalog: PLUGIN_CATALOG },
    );
  });

  it('不给档案即取消指派，且只取消那一格', async () => {
    await withHost(
      async (host) => {
        await plantProfiles(host);
        await setModel(host, { pluginId: '@fixture/model-reader', key: READER, profileId: 'v1' });
        await setModel(host, { pluginId: '@fixture/model-writer', key: WRITER, profileId: 'd1' });

        await setModel(host, { pluginId: '@fixture/model-reader', key: READER });

        expect(await bindingsOf(host)).toEqual({ [WRITER]: 'd1' });
      },
      { pluginCatalog: PLUGIN_CATALOG },
    );
  });

  /**
   * **指向不存在的档案要当场报错，不许悄悄写进去。** 写进去之后卡片上显示「已配置」，
   * 而第一次用它才报「没有这个档案」——那时用户早忘了自己删过一个档案。
   */
  it('指向不存在的档案报错，绑定表一个字节都不动', async () => {
    await withHost(
      async (host) => {
        await plantProfiles(host);

        const { ok } = await setModel(host, {
          pluginId: '@fixture/model-reader',
          key: READER,
          profileId: '没有这个',
        });

        expect(ok).toBe(false);
        expect(await bindingsOf(host)).toEqual({});
      },
      { pluginCatalog: PLUGIN_CATALOG },
    );
  });

  it('宿主拒绝把用途或模态不兼容的配置写进能力绑定', async () => {
    await withHost(
      async (host) => {
        await plantProfiles(host);

        const { ok } = await setModel(host, {
          pluginId: '@fixture/model-reader',
          key: READER,
          profileId: 'd1',
        });

        expect(ok).toBe(false);
        expect(await bindingsOf(host)).toEqual({});
      },
      { pluginCatalog: PLUGIN_CATALOG },
    );
  });

  it('宿主拒绝把缺少 Bearer 密钥的配置写进能力绑定', async () => {
    await withHost(
      async (host) => {
        await plantProfiles(host, null);

        const { ok } = await setModel(host, {
          pluginId: '@fixture/model-reader',
          key: READER,
          profileId: 'v1',
        });

        expect(ok).toBe(false);
        expect(await bindingsOf(host)).toEqual({});
      },
      { pluginCatalog: PLUGIN_CATALOG },
    );
  });

  it('能力列表不把落盘但已缺少凭据的绑定显示为可用配置', async () => {
    await withHost(
      async (host) => {
        await plantProfiles(host, null);
        await mutateModelDoc(host.process.docs, (doc) => ({
          doc: { ...doc, bindings: { [READER]: 'v1' } },
          result: undefined,
        }));

        const reply = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 1,
          method: 'plugin.list',
          params: {},
        });
        const rows =
          'result' in reply
            ? (reply.result as readonly {
                id: string;
                enablement: {
                  needsConfig?: string;
                  models?: readonly { profileId: string | null }[];
                };
              }[])
            : [];
        const state = rows.find((row) => row.id === '@fixture/model-reader')?.enablement;

        expect(state?.needsConfig).toBeDefined();
        expect(state?.models?.[0]?.profileId).toBeNull();
      },
      { pluginCatalog: PLUGIN_CATALOG },
    );
  });

  /**
   * **槽必须属于那一块。** 不校验的话任何客户端都能往绑定表里写任意键，而那张表是
   * 用户 `config.json` 的一部分——脏键会一直留在那儿，没有任何一处会清它。
   */
  it('往一块能力里写它没声明过的槽，拒掉', async () => {
    await withHost(
      async (host) => {
        await plantProfiles(host);

        const { ok } = await setModel(host, {
          pluginId: '@fixture/model-reader',
          key: WRITER,
          profileId: 'v1',
        });

        expect(ok).toBe(false);
        expect(await bindingsOf(host)).toEqual({});
      },
      { pluginCatalog: PLUGIN_CATALOG },
    );
  });

  /** 不认识的能力标识同样拒掉，而不是造一格出来。 */
  it('不认识的能力标识拒掉', async () => {
    await withHost(
      async (host) => {
        await plantProfiles(host);

        const { ok } = await setModel(host, {
          pluginId: '@fixture/没有这一块',
          key: READER,
          profileId: 'v1',
        });

        expect(ok).toBe(false);
        expect(await bindingsOf(host)).toEqual({});
      },
      { pluginCatalog: PLUGIN_CATALOG },
    );
  });
});
