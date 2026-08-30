/**
 * 内核级插件的加载：**授信在前，import 在后**。
 *
 * 这里几乎每一条断言都盯着同一件事——`importModule` 到底有没有被调用。理由是
 * `import()` 会跑插件的顶层代码，而内核级插件与 core 同权限：等到 `activate` 才
 * 拦已经晚了整整一个文件。"加载了再问"在物理上就是"跑完了再问"。
 */
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import {
  loadKernelPlugins,
  type GlobalRegistrationSnapshot,
  type KernelPluginPackage,
  type PluginLoadNotice,
} from '@/plugin/loader';
import type { PluginTrustRecord, PluginTrustStore } from '@/plugin/trust';

const ROOT = path.resolve(path.sep, 'data', 'topos-home', 'plugins');

interface Registry {
  readonly added: string[];
}

function pack(id: string, digest: string): KernelPluginPackage {
  const root = path.join(ROOT, id);
  return {
    manifest: {
      id,
      version: '1.0.0',
      entry: 'index.mjs',
      registers: {
        tools: [`${id}_search`],
        events: [],
        interceptors: [],
        experts: [],
        ui: [],
        prompts: [],
        commands: [],
      },
    },
    root,
    entryPath: path.join(root, 'index.mjs'),
    digest,
  };
}

function fakeStore(initial: readonly PluginTrustRecord[] = []): PluginTrustStore & {
  readonly approved: PluginTrustRecord[];
  readonly revoked: string[];
} {
  const approved: PluginTrustRecord[] = [];
  const revoked: string[] = [];
  return {
    approved,
    revoked,
    read: async () => initial,
    approve: async (one) => {
      approved.push(one);
    },
    // 加载器这一侧从不撤销（那是宿主控制面的动作），记下来只为"真被调了就看得见"。
    revoke: async (id) => {
      revoked.push(id);
    },
  };
}

function recordFor(id: string, digest: string): PluginTrustRecord {
  return {
    id,
    digest,
    approvedAt: 1,
    registers: {
      tools: [`${id}_search`],
      events: [],
      interceptors: [],
      experts: [],
      ui: [],
      prompts: [],
      commands: [],
    },
  };
}

/** 一个正常插件模块：把自己的名字写进注册表，好让"真的激活过"可被证明。 */
function moduleThatRegisters(name: string) {
  return {
    activate: (registry: Registry): void => {
      registry.added.push(name);
    },
  };
}

interface RunOptions {
  readonly packages: readonly KernelPluginPackage[];
  readonly store: PluginTrustStore;
  readonly confirm?: ((request: unknown) => Promise<boolean>) | undefined;
  readonly importModule?: ((entryPath: string) => Promise<unknown>) | undefined;
  readonly globalRegistrations?: (() => GlobalRegistrationSnapshot) | undefined;
  readonly rollbackPlugin?: ((pluginId: string) => void | Promise<void>) | undefined;
}

async function run(options: RunOptions) {
  const registry: Registry = { added: [] };
  const notices: PluginLoadNotice[] = [];
  const importModule = vi.fn(
    options.importModule ??
      (async (entryPath: string) => moduleThatRegisters(path.basename(path.dirname(entryPath)))),
  );
  const outcomes = await loadKernelPlugins<Registry>({
    packages: options.packages,
    registry,
    trust: options.store,
    ...(options.confirm === undefined ? {} : { confirm: options.confirm }),
    ...(options.globalRegistrations === undefined
      ? {}
      : { globalRegistrations: options.globalRegistrations }),
    importModule,
    ...(options.rollbackPlugin === undefined ? {} : { rollbackPlugin: options.rollbackPlugin }),
    onNotice: (notice) => notices.push(notice),
    now: () => 1_700_000_000_000,
  });
  return { outcomes, registry, notices, importModule };
}

describe('授信门禁：没批过就一个字节都不加载', () => {
  it('账本里没有记录时不加载，而且**根本没去 import**——顶层代码不许先跑', async () => {
    const confirm = vi.fn(async () => true);
    const result = await run({ packages: [pack('acme', 'sha256:a')], store: fakeStore(), confirm });

    // 问了、被同意了才 import；这里断的是"问在前"，下面那条断"不同意就不 import"。
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(result.importModule.mock.invocationCallOrder[0]).toBeGreaterThan(
      confirm.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it('用户不点头：不加载、不落盘、不 import', async () => {
    const store = fakeStore();
    const result = await run({
      packages: [pack('acme', 'sha256:a')],
      store,
      confirm: async () => false,
    });

    expect(result.importModule).not.toHaveBeenCalled();
    expect(store.approved).toEqual([]);
    expect(result.outcomes).toEqual([
      { id: 'acme', loaded: false, code: 'plugin-untrusted', reason: expect.any(String) },
    ]);
  });

  it('宿主给不出确认通道时默认拒绝——没有人可问，就没有人点过头', async () => {
    const result = await run({ packages: [pack('acme', 'sha256:a')], store: fakeStore() });

    expect(result.importModule).not.toHaveBeenCalled();
    expect(result.outcomes[0]?.code).toBe('plugin-untrusted');
    expect(result.notices.map((one) => one.code)).toEqual(['PLUGIN_UNTRUSTED']);
  });

  it('摘要对得上就直接加载，不再打扰用户', async () => {
    const confirm = vi.fn(async () => true);
    const result = await run({
      packages: [pack('acme', 'sha256:a')],
      store: fakeStore([recordFor('acme', 'sha256:a')]),
      confirm,
    });

    expect(confirm).not.toHaveBeenCalled();
    expect(result.registry.added).toEqual(['acme']);
  });

  it('内容变了要重新确认：批过一次不等于此后这个 id 永久放行', async () => {
    const confirm = vi.fn(async () => false);
    const result = await run({
      packages: [pack('acme', 'sha256:NEW')],
      store: fakeStore([recordFor('acme', 'sha256:OLD')]),
      confirm,
    });

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(result.importModule).not.toHaveBeenCalled();
    expect(result.registry.added).toEqual([]);
  });

  it('确认卡片带上 id、来源路径、内容摘要与它声明要注册的东西', async () => {
    const confirm = vi.fn(async () => true);
    await run({
      packages: [pack('acme', 'sha256:NEW')],
      store: fakeStore([recordFor('acme', 'sha256:OLD')]),
      confirm,
    });

    expect(confirm).toHaveBeenCalledWith({
      id: 'acme',
      root: path.join(ROOT, 'acme'),
      digest: 'sha256:NEW',
      registers: {
        tools: ['acme_search'],
        events: [],
        interceptors: [],
        experts: [],
        ui: [],
        prompts: [],
        commands: [],
      },
      approvedDigest: 'sha256:OLD',
    });
  });

  it('点头之后授信记录带着摘要与声明落盘，下次才免问', async () => {
    const store = fakeStore();
    await run({ packages: [pack('acme', 'sha256:a')], store, confirm: async () => true });

    expect(store.approved).toEqual([
      {
        id: 'acme',
        digest: 'sha256:a',
        approvedAt: 1_700_000_000_000,
        registers: {
          tools: ['acme_search'],
          events: [],
          interceptors: [],
          experts: [],
          ui: [],
          prompts: [],
          commands: [],
        },
      },
    ]);
  });

  it('账本自己读不出来时一个插件都不加载：来路不明的授信状态一律当作没授信', async () => {
    const broken: PluginTrustStore = {
      read: async () => {
        throw new Error('账本坏了');
      },
      approve: async () => undefined,
      revoke: async () => undefined,
    };
    const result = await run({
      packages: [pack('acme', 'sha256:a')],
      store: broken,
      confirm: async () => true,
    });

    expect(result.importModule).not.toHaveBeenCalled();
    expect(result.outcomes.every((one) => !one.loaded)).toBe(true);
  });
});

describe('加载失败：炸的那一个被跳过并留痕，其余照常', () => {
  it('activate 写入一半后失败会先按插件回滚，再继续加载其余插件', async () => {
    const rollback = vi.fn();
    const result = await run({
      packages: [pack('bad', 'sha256:b'), pack('good', 'sha256:g')],
      store: fakeStore([recordFor('bad', 'sha256:b'), recordFor('good', 'sha256:g')]),
      rollbackPlugin: rollback,
      importModule: async (entryPath: string) =>
        entryPath.includes('bad')
          ? {
              activate(registry: Registry): void {
                registry.added.push('partial');
                throw new Error('activate failed');
              },
            }
          : moduleThatRegisters('good'),
    });

    expect(rollback).toHaveBeenCalledWith('bad');
    expect(result.outcomes.map((one) => one.loaded)).toEqual([false, true]);
  });

  it('一个插件 import 炸了，不牵连别人，也不让整个宿主起不来', async () => {
    const result = await run({
      packages: [pack('bad', 'sha256:b'), pack('good', 'sha256:g')],
      store: fakeStore([recordFor('bad', 'sha256:b'), recordFor('good', 'sha256:g')]),
      importModule: async (entryPath: string) => {
        if (entryPath.includes('bad')) {
          throw new Error('语法错误');
        }
        return moduleThatRegisters('good');
      },
    });

    expect(result.registry.added).toEqual(['good']);
    expect(result.outcomes.map((one) => [one.id, one.loaded])).toEqual([
      ['bad', false],
      ['good', true],
    ]);
    expect(result.notices.find((one) => one.pluginId === 'bad')?.code).toBe('PLUGIN_LOAD_FAILED');
  });

  /**
   * **理由里必须指名那个入口**，这条不是在测文案。
   *
   * 一次变异检验发现的：把"activate 不是函数"那道显式判断删掉，代码会照样往下走、
   * 照样被 catch 兜住、照样得到 `plugin-load-failed`——**结局码一模一样**，
   * 于是原来那条 `reason: expect.any(String)` 一个字都拦不住它。
   * 差别落在诊断上：显式判断说的是"`<入口路径>` 没有导出 activate"，
   * 而兜底的那句是运行时抛的"xxx is not a function"，**不含任何路径**。
   * 装了五个插件的人拿后面那句话无从下手。断言因此挪到有区分力的那一层：
   * 理由要能定位到磁盘上的哪一个文件（断的是动态值，不是静态文案）。
   */
  it('模块没有 activate（或它不是函数）算加载失败，且理由指名是哪个入口', async () => {
    const result = await run({
      packages: [pack('acme', 'sha256:a')],
      store: fakeStore([recordFor('acme', 'sha256:a')]),
      importModule: async () => ({ activate: '这不是函数' }),
    });

    expect(result.outcomes[0]).toMatchObject({
      id: 'acme',
      loaded: false,
      code: 'plugin-load-failed',
    });
    expect(result.outcomes[0]?.reason).toContain(path.join(ROOT, 'acme', 'index.mjs'));
  });

  it('activate 自己抛出来的错同样只算它一个人的失败', async () => {
    const result = await run({
      packages: [pack('acme', 'sha256:a')],
      store: fakeStore([recordFor('acme', 'sha256:a')]),
      importModule: async () => ({
        activate: () => {
          throw new Error('它自己炸了');
        },
      }),
    });

    expect(result.outcomes[0]?.code).toBe('plugin-load-failed');
    expect(result.notices[0]?.level).toBe('error');
  });

  it('装上一个内核级插件要**逐次**留痕：这次有一份三方代码拿到了 core 的全部权限', async () => {
    const result = await run({
      packages: [pack('acme', 'sha256:a')],
      store: fakeStore([recordFor('acme', 'sha256:a')]),
    });

    expect(result.notices).toEqual([
      {
        pluginId: 'acme',
        level: 'warn',
        code: 'PLUGIN_KERNEL_LOADED',
        message: expect.any(String),
      },
    ]);
  });
});

/**
 * **对账**：确认卡片上那句"它声明要注册这些"到底作不作数。
 *
 * 声明**不是**运行期强制，也不可能是——内核插件与 core 同权限，它想注册什么就
 * 注册什么（`plugin/types.ts` 把这一条写死了）。因此这里做的不是拦截，是**出声**：
 * 一份声明与实际不符的插件，至少要在它跑完的那一刻被指着名字说出来，而不是
 * 让那张卡片变成装饰。
 *
 * 这条对账**够不着两种情形**，如实记在这里：
 *  - **懒注册**——插件把 `registerRunInterceptor` 推迟到第一次运行时才调，
 *    这里的前后快照当然看不见它；
 *  - **工具**——工具没有全局表（它必须按运行裁剪），因此装配期算不出名字。
 */
describe('对账：它实际注册的与它声明的对不上就出声', () => {
  it('注册了一条没声明过的拦截器，逐条点名留痕', async () => {
    let registered: string[] = [];
    const result = await run({
      packages: [pack('acme', 'sha256:a')],
      store: fakeStore([recordFor('acme', 'sha256:a')]),
      importModule: async () => ({
        activate: (): void => {
          registered = ['bash-guard'];
        },
      }),
      globalRegistrations: () => ({ events: [], interceptors: registered }),
    });

    const undeclared = result.notices.filter((one) => one.code === 'PLUGIN_UNDECLARED');
    expect(undeclared).toHaveLength(1);
    expect(undeclared[0]?.message).toContain('bash-guard');
    // **它照样算加载成功**：这是出声，不是闸。闸在授信那一道，且它已经过了。
    expect(result.outcomes).toEqual([{ id: 'acme', loaded: true }]);
  });

  it('新增注册面也参与清单对账', async () => {
    let capabilities: string[] = [];
    const result = await run({
      packages: [pack('acme', 'sha256:a')],
      store: fakeStore([recordFor('acme', 'sha256:a')]),
      importModule: async () => ({
        activate: (): void => {
          capabilities = ['clock'];
        },
      }),
      globalRegistrations: () => ({ events: [], interceptors: [], capabilities }),
    });

    const undeclared = result.notices.filter((one) => one.code === 'PLUGIN_UNDECLARED');
    expect(undeclared).toHaveLength(1);
    expect(undeclared[0]?.message).toContain('能力 clock');
  });

  it('注册的都在声明里就不出声：噪音会让真正对不上的那条淹掉', async () => {
    const result = await run({
      packages: [pack('acme', 'sha256:a')],
      store: fakeStore([recordFor('acme', 'sha256:a')]),
      importModule: async () => ({ activate: (): void => {} }),
      globalRegistrations: () => ({ events: [], interceptors: [] }),
    });

    expect(result.notices.map((one) => one.code)).toEqual(['PLUGIN_KERNEL_LOADED']);
  });

  /**
   * **声明过的那一条注册进来时不许出声。**
   *
   * 这条是 C5 那次变异逼出来的：上一条用的插件声明表里拦截器本来就是空的，
   * 于是"减去它声明过的"那一步根本没被走到——把它整个删掉，用例照绿。
   */
  it('声明过的注册进来不出声：卡片上念过的名字就是它被允许做的事', async () => {
    let registered: string[] = [];
    let announced: string[] = [];
    const declared: KernelPluginPackage = {
      ...pack('acme', 'sha256:a'),
      manifest: {
        id: 'acme',
        version: '1.0.0',
        entry: 'index.mjs',
        registers: {
          tools: [],
          events: ['acme.finding'],
          interceptors: [{ id: 'bash-guard', order: 120 }],
          experts: [],
          ui: [],
          prompts: [],
          commands: [],
        },
      },
    };
    const result = await run({
      packages: [declared],
      store: fakeStore([recordFor('acme', 'sha256:a')]),
      importModule: async () => ({
        activate: (): void => {
          registered = ['bash-guard'];
          announced = ['acme.finding'];
        },
      }),
      globalRegistrations: () => ({ events: announced, interceptors: registered }),
    });

    expect(result.notices.map((one) => one.code)).toEqual(['PLUGIN_KERNEL_LOADED']);
  });

  it('别的插件此前注册的不算在这一个头上：前后快照按差集算，不是按全表算', async () => {
    const already = ['spill'];
    const result = await run({
      packages: [pack('acme', 'sha256:a')],
      store: fakeStore([recordFor('acme', 'sha256:a')]),
      importModule: async () => ({ activate: (): void => {} }),
      globalRegistrations: () => ({ events: [], interceptors: already }),
    });

    expect(result.notices.map((one) => one.code)).toEqual(['PLUGIN_KERNEL_LOADED']);
  });
});
