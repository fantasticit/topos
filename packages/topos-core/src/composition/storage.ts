/**
 * 存储提供方的选择（seam 三角色里的 **Service Provider** 侧）。
 *
 * 本文件与 `process.ts` / `workspace.ts` 是全包**仅有的**具体化接缝的地方
 * （design §4.1）。其余模块一律只接收已装配好的接缝——这条由
 * test/composition/seam-construction.test.ts 对真实源码树静态扫描强制。
 *
 * 提供方按**根目录**创建实例，而不是自带根：根来自 `AGENT_HOME` 布局与工作区布局，
 * 属于作用域层的事实。提供方若自带根，同一个后端就没法既服务进程级文档、
 * 又服务某个工作区的事件流。
 *
 * 三个面为什么捆在一个提供方里：它们描述的是**同一个存储世界**。
 * 允许"文档在本地盘、对象在 S3"这种拆分，只需实现一个转发型 `StorageProvider`，
 * 而不必在接口上先把它拆开——先拆开就得处处传三个参数。
 */
import type { SessionEvent } from '../session/types.js';
import {
  createLocalBlobStore,
  createLocalDocStore,
  createLocalEventStore,
  type BlobStore,
  type DocStore,
  type EventStore,
} from '../store/index.js';

import { CompositionError } from './errors.js';
import { guardedDocuments, guardedEvents } from '../store/local/guarded-storage.js';

export interface StorageProvider {
  /** 提供方标识，出现在诊断与遥测里。 */
  readonly id: string;
  /** 具名文档：根是 `AGENT_HOME`。 */
  createDocStore(root: string): DocStore;
  /** 二进制对象：根是 `AGENT_HOME/blobs`。 */
  createBlobStore(root: string): BlobStore;
  /**
   * 事件流：根是 `<workspace>/sessions`（会话日志）或插件在工作区下自有的只追加索引，
   * **一个工作区各一份**。
   *
   * 载荷类型由调用方给，缺省是会话事件。存储本身不认识载荷（`StreamId` 是不透明键，
   * 记录只要求可序列化），认得它的是这里——组合根本就该同时认识两边。
   * 泛型而不是两个方法：两条流要的是**同一种存储能力**（只追加、分片、按序号读），
   * 各开一个方法只会逼每个提供方把同一份实现抄两遍。
   */
  createEventStore<T = SessionEvent>(
    root: string,
    options?: {
      readonly recoverDuplicateSequences?: readonly string[];
    },
  ): EventStore<T>;
}

/** 配置形态：内置名，或直接给一个实现。 */
export type StorageSelector = 'local' | StorageProvider;

const LOCAL_STORAGE: StorageProvider = Object.freeze({
  id: 'local',
  createDocStore: (root: string) => createLocalDocStore({ root }),
  createBlobStore: (root: string) => createLocalBlobStore({ root }),
  createEventStore: <T>(
    root: string,
    options?: { readonly recoverDuplicateSequences?: readonly string[] },
  ) => createLocalEventStore<T>({ root, ...options }),
});

function isProvider(value: unknown): value is StorageProvider {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as StorageProvider).createDocStore === 'function'
  );
}

/**
 * 按配置选出提供方。**不导出**给包外：能拿到它就能在组合根之外造接缝，
 * 那正是这一节要禁的事。包外要换后端，实现 `StorageProvider` 传进
 * `createProcessContext` 即可。
 *
 * 未知的名字在**装配时**就抛错，不留到第一次读写：配置来自 JSON 或环境变量，
 * 类型系统挡不住，而"跑了二十分钟才发现存储没接上"是最贵的那种失败。
 */
export function selectStorageProvider(
  selector: StorageSelector = 'local',
  home?: string,
): StorageProvider {
  if (selector === 'local') {
    if (home !== undefined) {
      return {
        ...LOCAL_STORAGE,
        createDocStore: (root) => guardedDocuments(home, LOCAL_STORAGE.createDocStore(root)),
        createEventStore: <T>(
          root: string,
          options?: { readonly recoverDuplicateSequences?: readonly string[] },
        ) => guardedEvents(home, root, LOCAL_STORAGE.createEventStore<T>(root, options)),
      };
    }
    return LOCAL_STORAGE;
  }
  if (isProvider(selector)) {
    return selector;
  }
  throw new CompositionError(
    'UNKNOWN_STORAGE_PROVIDER',
    `未知的存储提供方：${JSON.stringify(selector)}；内置只有 'local'，` +
      '其余请传入实现了 StorageProvider 的对象。',
  );
}
