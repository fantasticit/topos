/**
 * 产物与资料库测试的共用夹具。
 *
 * 两条原则与工具面夹具一致：
 *  1. **存储用真的**。产物的全部性质（快照、去重、只追加索引、墓碑）都是存储行为，
 *     换成内存替身等于把被测的东西替掉。
 *  2. **时钟与 id 注入**。保留策略按时间淘汰，版本链按顺序成链——两者都必须可确定复现。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { ArtifactOrigin, ArtifactRecord } from '@/artifact';
import { createArtifactLibrary, type ArtifactLibrary } from '@/library';
import { createNodeWorkspaceFs } from '@core/node/workspace-fs';
import { createLocalBlobStore, createLocalEventStore, type BlobStore } from '@core/store/index';
import type { WorkspaceFs } from '@topos/core';

export interface LibraryFixture {
  /** 临时区根：AGENT_HOME 与工作区都在它下面，清理一次全带走。 */
  readonly base: string;
  /** 资料库所在目录（**在工作区根之外**）。 */
  readonly libraryDir: string;
  /** 对象库目录（进程级，跨工作区去重）。 */
  readonly blobsDir: string;
  /** 工作区根，即沙箱边界。 */
  readonly root: string;
  readonly blobs: BlobStore;
  readonly fs: WorkspaceFs;
  readonly library: ArtifactLibrary;
  /** 当前时刻，测试可直接赋值推进。 */
  clock: number;
  /** 在工作区内写一个文件（绕过工具面，直接落盘），返回绝对路径。 */
  file(relative: string, contents: string | Uint8Array): string;
  /** 删除工作区内的文件。 */
  remove(relative: string): void;
  /** 按同一份配置再开一个资料库实例：断言「读的是盘上的索引，不是内存里的缓存」。 */
  reopen(): ArtifactLibrary;
  /** 直接读索引流的原始记录，用来断言「只追加」。 */
  records(): Promise<readonly ArtifactRecord[]>;
  cleanup(): void;
}

export interface FixtureOptions {
  readonly workspaceId?: string;
  readonly startAt?: number;
}

/** 起始时刻取一个固定值，让「过期」与「未过期」在断言里一眼可算。 */
export const FIXTURE_EPOCH = 1_700_000_000_000;

export function makeLibraryFixture(name: string, options: FixtureOptions = {}): LibraryFixture {
  // macOS 的 tmpdir 自身是软链（`/var` → `/private/var`），不 realpath 的话
  // 工作区根与解析出来的路径差一个前缀，边界断言测的就不是边界了。
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), `topos-lib-${name}-`)));
  const root = path.join(base, 'ws', 'files');
  const libraryDir = path.join(base, 'ws', 'library');
  const blobsDir = path.join(base, 'blobs');
  fs.mkdirSync(root, { recursive: true });

  const blobs = createLocalBlobStore({ root: blobsDir });
  const workspaceFs = createNodeWorkspaceFs();
  const state = { clock: options.startAt ?? FIXTURE_EPOCH, seq: 0 };

  const open = (): ArtifactLibrary =>
    createArtifactLibrary({
      workspaceId: options.workspaceId ?? 'ws-1',
      index: createLocalEventStore<ArtifactRecord>({ root: libraryDir }),
      blobs,
      now: () => state.clock,
      newId: () => {
        state.seq += 1;
        return `art-${String(state.seq).padStart(3, '0')}`;
      },
    });

  const fixture: LibraryFixture = {
    base,
    libraryDir,
    blobsDir,
    root,
    blobs,
    fs: workspaceFs,
    library: open(),
    get clock(): number {
      return state.clock;
    },
    set clock(value: number) {
      state.clock = value;
    },
    file(relative: string, contents: string | Uint8Array): string {
      const target = path.join(root, relative);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, contents);
      return target;
    },
    remove(relative: string): void {
      fs.rmSync(path.join(root, relative), { force: true });
    },
    reopen: open,
    async records(): Promise<readonly ArtifactRecord[]> {
      const store = createLocalEventStore<ArtifactRecord>({ root: libraryDir });
      const found: ArtifactRecord[] = [];
      for await (const record of store.read('index')) {
        found.push(record.value);
      }
      return found;
    },
    cleanup: () => fs.rmSync(base, { recursive: true, force: true }),
  };
  return fixture;
}

/** 一份最小溯源。测试只在关心的那一维上覆写它。 */
export function originOf(overrides: Partial<ArtifactOrigin> = {}): ArtifactOrigin {
  return { sessionId: 'sess-1', runId: 'run-1', via: 'publish', ...overrides };
}

export function bytesOf(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

export function textOf(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}
