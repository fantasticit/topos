/*
 * **core 的夹具的一份副本**（源头：`packages/topos-core/test/`）。
 *
 * 为什么是副本而不是引过去：core 的夹具用 `@/` 指自己的 `src`，而本包的 `@/` 指本包的
 * `src`——**一个别名不可能同时指两个包**。vitest 的解析能凑合（运行时按别名换路径），
 * `tsc` 不能：类型检查里 `@/store` 会解析到本包，当场一堆"没有这个导出"。
 *
 * **代价如实说**：源头变了这份副本会漂移，而没有任何东西会报错——它甚至可能继续绿着，
 * 只是测的不再是生产里那条链。正确的收口是把这类夹具下沉成一个可发布的测试工具包；
 * 在那之前，改 core 的组合根或它的夹具时要顺手看一眼这里。这笔账记在
 * `openspec/changes/topos-pluggable-core/tasks.md` 的「收口后新增的账」里，**还在变大**。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { SessionEvent } from '@core/session';
import type { BlobStore, DocKey, DocStore, EventStore } from '@core/store';

/** 一次性 AGENT_HOME：组合根只认路径，用真目录跑完整链路比替身更有说服力。 */
export async function makeHome(label: string): Promise<string> {
  return mkdtemp(path.join(tmpdir(), `topos-${label}-`));
}

export async function dropHome(home: string): Promise<void> {
  await rm(home, { recursive: true, force: true });
}

/**
 * 内存版 `DocStore`：用来验证「换存储后端只换提供方」这句话不是空话。
 *
 * 它必须实现 `list`——接缝的方法是契约的一部分，少一个就换不上去。
 */
export function memoryDocStore(): DocStore & { readonly entries: Map<DocKey, string> } {
  const entries = new Map<DocKey, string>();
  const normalize = (key: DocKey): DocKey => key.replaceAll('\\', '/');
  return {
    entries,
    async read(key) {
      return entries.get(normalize(key)) ?? null;
    },
    async write(key, contents) {
      entries.set(normalize(key), contents);
    },
    async exists(key) {
      return entries.has(normalize(key));
    },
    async delete(key) {
      return entries.delete(normalize(key));
    },
    async list(prefix = '') {
      const scope = prefix === '' ? '' : `${normalize(prefix)}/`;
      return [...entries.keys()].filter((key) => key.startsWith(scope)).sort();
    },
  };
}

/** 只为占住提供方的三个面而存在的替身：本用例不验证它们的行为。 */
export function stubBlobStore(): BlobStore {
  return {
    put: async () => ({ locator: '0'.repeat(64), bytes: 0 }),
    get: async () => new Uint8Array(),
    stat: async () => undefined,
  };
}

export function stubEventStore(): EventStore<SessionEvent> {
  async function* empty(): AsyncGenerator<never> {
    // 空流：本用例只关心提供方被怎么调用，不关心它读出什么。
  }
  return {
    append: async () => ({ from: 1, to: 0 }),
    read: () => empty(),
    segments: async () => [],
    lastSeq: async () => 0,
  };
}
