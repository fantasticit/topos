/**
 * **一份读不出来的配置，不许被下一次写入抹掉。**
 *
 * `readSystemConfig` 解析失败时退回空表——这个决定本身是对的，理由写在它的注释里：
 * 抛出的代价是整个客户端起不来，用户连改配置的界面都进不去。
 *
 * 但它下游是**读改写**：`openWorkspaceContext` 每次新建工作区都
 * `readSystemConfig` → `registerWorkspaceEntry` → `writeSystemConfig`。于是用户手改
 * `config.json` 多打一个逗号之后，下一次启动就把模型档案、明文密钥、既有工作空间
 * 登记**全部覆盖掉**，一个字的提示都没有。
 *
 * 所以坏掉的那份字节要先**隔离存档**再退回空表：退回空表让客户端起得来，
 * 存档让"我明明配过密钥"这句话有地方对证。
 */
import { describe, expect, it } from 'vitest';

import {
  EMPTY_SYSTEM_CONFIG,
  readSystemConfig,
  registerWorkspaceEntry,
  writeSystemConfig,
  SYSTEM_CONFIG_KEY,
  SYSTEM_CONFIG_DAMAGED_KEY,
} from '@/composition/system-config.js';
import type { DocStore } from '@/store/types.js';

/** 一个内存 DocStore：判据落在"盘上还有哪些键、内容是什么"。 */
function memoryDocs(
  seed: Record<string, string> = {},
): DocStore & { dump: () => Record<string, string> } {
  const map = new Map(Object.entries(seed));
  return {
    read: async (key) => map.get(key) ?? null,
    write: async (key, value) => {
      map.set(key, value);
    },
    delete: async (key) => map.delete(key),
    exists: async (key) => map.has(key),
    list: async () => [...map.keys()],
    dump: () => Object.fromEntries(map),
  } as DocStore & { dump: () => Record<string, string> };
}

const BROKEN = '{"version":1,"models":{"secrets":{"p1":"sk-真的密钥"}},}';

describe('配置坏掉的时候', () => {
  it('照常起得来：退回空表，不抛', async () => {
    const docs = memoryDocs({ [SYSTEM_CONFIG_KEY]: BROKEN });

    expect(await readSystemConfig(docs)).toEqual(EMPTY_SYSTEM_CONFIG);
  });

  it('坏掉那份字节被原样存档，密钥找得回来', async () => {
    const docs = memoryDocs({ [SYSTEM_CONFIG_KEY]: BROKEN });

    await readSystemConfig(docs);

    expect(await docs.read(SYSTEM_CONFIG_DAMAGED_KEY)).toBe(BROKEN);
  });

  it('之后那次读改写把配置覆盖了，存档仍在——这才是它存在的理由', async () => {
    const docs = memoryDocs({ [SYSTEM_CONFIG_KEY]: BROKEN });

    const config = await readSystemConfig(docs);
    await writeSystemConfig(
      docs,
      registerWorkspaceEntry(config, { id: 'w1', name: 'w1', root: '/tmp/w1' }),
    );

    // 现役那份已经是新的了（客户端得能用），但旧字节没丢。
    expect(await docs.read(SYSTEM_CONFIG_KEY)).toContain('w1');
    expect(await docs.read(SYSTEM_CONFIG_DAMAGED_KEY)).toBe(BROKEN);
  });

  it('第二次损坏不覆盖第一次的存档——那份才带着原始密钥', async () => {
    const docs = memoryDocs({ [SYSTEM_CONFIG_KEY]: BROKEN });

    await readSystemConfig(docs);
    // 客户端照常跑起来，一次读改写把现役那份换成了没有密钥的新配置；
    // 一周后用户又改坏一次。
    await docs.write(SYSTEM_CONFIG_KEY, '{"version":1,"models":{},}');
    await readSystemConfig(docs);

    expect(await docs.read(SYSTEM_CONFIG_DAMAGED_KEY)).toBe(BROKEN);
  });

  it('配置好好的时候不留存档——不许每次启动都写一份垃圾', async () => {
    const docs = memoryDocs({
      [SYSTEM_CONFIG_KEY]: JSON.stringify({ version: 1, models: {}, workspaces: [] }),
    });

    await readSystemConfig(docs);

    expect(await docs.exists(SYSTEM_CONFIG_DAMAGED_KEY)).toBe(false);
  });

  it('压根没有配置文件时也不留存档', async () => {
    const docs = memoryDocs();

    await readSystemConfig(docs);

    expect(await docs.exists(SYSTEM_CONFIG_DAMAGED_KEY)).toBe(false);
  });
});

/**
 * 数组里混进 `null` 或别的类型时同样不许把整棵配置带走。
 * `JSON.parse(raw) as Partial<SystemConfig>` 那个断言把"元素是任意 JSON 值"
 * 这件事从类型系统里抹掉了，于是 `workspaceEntryOf` 读 `null.id` 当场抛。
 */
describe('数组元素是垃圾的时候', () => {
  it('挑掉不合规的那几条，剩下的照常认', async () => {
    const docs = memoryDocs({
      [SYSTEM_CONFIG_KEY]: JSON.stringify({
        version: 1,
        models: { currentId: 'p1', profiles: [null, { id: 'p1' }, 7], secrets: {} },
        workspaces: [null, { id: 'w1', name: 'w1', root: '/tmp/w1' }, 'x'],
      }),
    });

    const config = await readSystemConfig(docs);

    expect(config.workspaces.map((one) => one.id)).toEqual(['w1']);
    expect(config.models.profiles.map((one) => one.id)).toEqual(['p1']);
  });
});
