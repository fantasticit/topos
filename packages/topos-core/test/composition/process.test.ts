import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  BLOB_STORE_SEAM,
  CompositionError,
  DOC_STORE_SEAM,
  MODEL_TRANSPORT_SEAM,
  PATH_RESOLVER_SEAM,
  PREVIEW_SEAM,
  PROCESS_RUNNER_SEAM,
  PROMPT_FS_SEAM,
  SANDBOX_SEAM,
  SEARCH_RUNNER_SEAM,
  WORKSPACE_FS_SEAM,
  type StorageProvider,
  createProcessContext,
} from '@/composition';
import type { ModelTransport } from '@/model';
import type { EventStore } from '@/store';
import { AGENT_HOME_ENV_VAR } from '@/scope';

import { dropHome, makeHome, memoryDocStore, stubBlobStore, stubEventStore } from './support';

/**
 * 组合根的进程层：**唯一允许具体化接缝的地方**。
 *
 * 这里验证三件事——按配置选提供方、把提供方接进注册表、以及 dispose 之后
 * 这些注册确实消失。第三条不是洁癖：注册残留意味着一个已经关掉的进程上下文
 * 仍能被解析出来用，长程任务里这就是泄漏的起点。
 */
let home = '';

beforeEach(async () => {
  home = await makeHome('composition-process');
});

afterEach(async () => {
  await dropHome(home);
});

describe('组合根/进程层：AGENT_HOME 与提供方选择', () => {
  it('显式配置的 AGENT_HOME 优先于环境变量与主目录', () => {
    const context = createProcessContext({
      home,
      env: { [AGENT_HOME_ENV_VAR]: path.join(home, 'from-env') },
      homedir: path.join(home, 'from-homedir'),
    });

    expect(context.layout.root).toBe(context.home);
    expect(path.basename(context.home)).toBe(path.basename(home));
    context.dispose();
  });

  it('缺省提供方是本地盘：文档键直接用布局给出的绝对路径落到 AGENT_HOME 之内', async () => {
    const context = createProcessContext({ home });
    const paths = context.layout.workspace('u1', 'w1');

    await context.docs.write(paths.manifest, '{"probe":1}');

    expect(await readFile(paths.manifest, 'utf8')).toBe('{"probe":1}');
    context.dispose();
  });

  it('可注入自定义提供方：换存储后端不需要改组合根一行', async () => {
    const docs = memoryDocStore();
    const roots: string[] = [];
    const storage: StorageProvider = {
      id: 'in-memory',
      createDocStore: (root) => {
        roots.push(`docs:${root}`);
        return docs;
      },
      createBlobStore: (root) => {
        roots.push(`blobs:${root}`);
        return stubBlobStore();
      },
      // 载荷类型对存储是不透明的（`store/types.ts` 明写「store 不约束载荷类型」），
      // 替身因此对任何载荷都给同一条空流——本用例只关心提供方被怎么调用。
      createEventStore: <T>() => stubEventStore() as unknown as EventStore<T>,
    };
    const context = createProcessContext({ home, storage });

    await context.docs.write('probe.json', 'x');

    expect(context.storage.id).toBe('in-memory');
    // 文档面的根就是 AGENT_HOME 本身，对象面另辟一层：内容寻址的对象没有
    // "属于哪个会话"的位置感，塞进布局里会让同一份内容在每处各存一份。
    expect(roots).toEqual([`docs:${context.home}`, `blobs:${path.join(context.home, 'blobs')}`]);
    expect(docs.entries.get('probe.json')).toBe('x');
    context.dispose();
  });

  it('未知的提供方名在装配时就炸，不留到第一次读写才暴露', () => {
    // 配置来自外部（JSON / 环境变量），类型挡不住，只能在运行时挡。
    const boom = (): unknown =>
      createProcessContext({ home, storage: 's3' as unknown as StorageProvider });

    expect(boom).toThrow(CompositionError);
    expect(boom).toThrow(/s3/);
  });
});

describe('组合根/进程层：接缝注册与撤销', () => {
  it('进程级接缝都在注册表里，解析到的就是上下文上的同一份实例', () => {
    const context = createProcessContext({ home });
    const { services } = context.registry;

    expect(services.resolve(DOC_STORE_SEAM)).toBe(context.docs);
    expect(services.resolve(BLOB_STORE_SEAM)).toBe(context.blobs);
    expect(services.resolve(PATH_RESOLVER_SEAM)).toBe(context.pathResolver);
    expect(services.resolve(PROMPT_FS_SEAM)).toBe(context.promptFs);
    expect(services.resolve(SANDBOX_SEAM)).toBe(context.sandbox);
    expect(services.resolve(WORKSPACE_FS_SEAM)).toBe(context.workspaceFs);
    expect(services.resolve(PROCESS_RUNNER_SEAM)).toBe(context.runner);
    expect(services.resolve(SEARCH_RUNNER_SEAM)).toBe(context.searchRunner);
    context.dispose();
  });

  /**
   * 名单是**穷举**的，因为它守的是分层：进程级只放"换一个工作区不需要换"的东西。
   *
   * 逐个说明为什么这几个够格——将来往这个名单里加东西的人，得先能写出同样的一句话：
   *
   *  - `store.docs` / `store.blobs` / `path.resolver` / `prompt.fs`：端口与提供方，
   *    与工作区无关（`EventStore` **实例**才是工作区级的）；
   *  - `exec.sandbox`：后端选择是**主机事实**（这台机器有没有 Seatbelt / bwrap），
   *    工作区特有的那部分是 `SandboxPolicy.workspaceRoot`，它随每次调用携带；
   *  - `tools.workspaceFs`：怎么碰盘是主机事实，碰哪里由 `ToolContext.policy` 决定——
   *    与 `path.resolver` 同构；
   *  - `exec.runner` / `exec.searchRunner`：怎么起子进程是主机事实，cwd 随调用给。
   *
   * 反过来，**事件流与工作区资产来源都不在这里**：它们的根随工作区变，注册成进程级单例，
   * 第一个多工作区的宿主就会读到别人的会话日志、把别人的资产发给模型。
   */
  it('事件流与工作区资产来源不进进程注册表：进程级注册会造成层级错配', () => {
    const context = createProcessContext({ home });

    expect([...context.registry.services.registeredIds]).toEqual(
      [
        BLOB_STORE_SEAM.id,
        DOC_STORE_SEAM.id,
        PATH_RESOLVER_SEAM.id,
        // 预览接缝同样是主机事实：能认出哪些格式取决于这个部署接了什么提供方，
        // 换一个工作区不需要换它，而它取内容用的对象库本就是进程级的。
        PREVIEW_SEAM.id,
        PROCESS_RUNNER_SEAM.id,
        PROMPT_FS_SEAM.id,
        SANDBOX_SEAM.id,
        SEARCH_RUNNER_SEAM.id,
        WORKSPACE_FS_SEAM.id,
      ].sort(),
    );
    context.dispose();
  });

  it('没注入端点就不登记它：解析不到与"解析到一个空的"是两回事', () => {
    const bare = createProcessContext({ home });

    expect([...bare.registry.services.registeredIds]).not.toContain(MODEL_TRANSPORT_SEAM.id);
    expect(bare.transport).toBeUndefined();
    bare.dispose();

    const transport: ModelTransport = { id: 'fake' };
    const wired = createProcessContext({ home, transport });

    expect(wired.registry.services.resolve(MODEL_TRANSPORT_SEAM)).toBe(transport);
    wired.dispose();
  });

  it('两个子进程端口是两份实例：共用一份会让"这两条路径其实是一条"看不出来', () => {
    const context = createProcessContext({ home });

    // 一条穿沙箱、一条不穿（design D5）。默认实现相同，但身份必须不同。
    expect(context.runner).not.toBe(context.searchRunner);
    context.dispose();
  });

  it('dispose 撤销全部注册，此后接缝解析不到——关掉的进程上下文不该还能被用', () => {
    const context = createProcessContext({ home });

    context.dispose();

    expect(context.registry.services.registeredIds).toEqual([]);
    expect(context.disposed).toBe(true);
  });

  it('dispose 幂等：清理发生在异常路径上，没人保证只调一次', () => {
    const context = createProcessContext({ home });
    const extra = context.registry.services.register(DOC_STORE_SEAM, context.docs);

    context.dispose();
    context.dispose();

    // 第二次撤销没有误伤此后同名的新注册——这类 bug 现场看起来像"注册莫名丢了"。
    expect(context.registry.services.has(DOC_STORE_SEAM)).toBe(true);
    extra();
  });

  it('注册表可由外部注入：后端适配器已有一份注册面时不必再开一份', () => {
    const first = createProcessContext({ home });
    const second = createProcessContext({ home, registry: first.registry });

    expect(second.registry).toBe(first.registry);
    second.dispose();
    first.dispose();
  });
});
