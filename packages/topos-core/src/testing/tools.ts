/**
 * 工具面测试的共用夹具。
 *
 * 两条原则：
 *
 *  1. **文件系统用真的**。工具面要守的边界（工作区根、软链、`..`）恰恰是文件系统
 *     语义与词法语义的差异，把文件系统 mock 掉就等于把被测的那条边界抹掉。
 *  2. **进程与沙箱用替身**。「沙箱报告 partial」「运行器没起来」这类主机形态在真机上
 *     不可复现，只有替身能确定地造出来；需要真进程的用例另行显式启动。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createNodePathResolver } from '../node/path-resolver.js';
import { createNodeWorkspaceFs } from '../node/workspace-fs.js';
import { createLocalBlobStore } from '../store/index.js';
import { createReadLedger } from '../tools/ledger.js';
import type { ToolContext } from '../tools/types.js';

export interface ToolContextFixture {
  /** 临时区根：工作区与对象库都在它下面，清理一次全带走。 */
  readonly base: string;
  /** 工作区根（已解析的真实路径）。 */
  readonly root: string;
  readonly ctx: ToolContext;
  /** 在工作区内写一个文件，返回绝对路径。 */
  file(relative: string, contents: string): string;
  /** 读工作区内的文件（绕过工具，用来断言磁盘上真实发生了什么）。 */
  disk(relative: string): string;
  exists(relative: string): boolean;
  cleanup(): void;
}

/**
 * `mkdtemp` 之后必须再 realpath：macOS 的 tmpdir 自身是软链（`/var` → `/private/var`），
 * 不解析的话工作区根与工具解析出来的路径差一个前缀，边界断言测的就不是边界了。
 */
export function makeToolContext(name: string): ToolContextFixture {
  const base = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), `topos-tools-${name}-`)),
  );
  const root = path.join(base, 'ws');
  fs.mkdirSync(root, { recursive: true });

  const ctx: ToolContext = {
    // 对象库刻意放在工作区**之外**：它是 AGENT_HOME 的东西，落进工作区会被
    // Glob 之类的工具当成用户文件列出来。
    blobs: createLocalBlobStore({ root: path.join(base, 'blobs') }),
    fs: createNodeWorkspaceFs(),
    ledger: createReadLedger(),
    policy: { mode: 'workspace-write', workspaceRoot: root },
    resolver: createNodePathResolver(),
  };

  return {
    base,
    root,
    ctx,
    file(relative: string, contents: string): string {
      const target = path.join(root, relative);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, contents);
      return target;
    },
    disk: (relative: string) => fs.readFileSync(path.join(root, relative), 'utf8'),
    exists: (relative: string) => fs.existsSync(path.join(root, relative)),
    cleanup: () => fs.rmSync(base, { recursive: true, force: true }),
  };
}
