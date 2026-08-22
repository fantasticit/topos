/**
 * 工具用例的支架：**真临时工作区 + 真路径解析器 + 真 `WorkspaceFs`**。
 *
 * 不用假的。本包要验的头两条是「越界的路径拦不拦得住」「只读运行下有没有真的落字节」，
 * 而这两条恰恰是假 resolver 证明不了的——边界判定的实现是「先 realpath 再词法规范化」，
 * 一个返回原样字符串的替身会让 `uploads/../../etc/passwd` 与软链穿越**全部放行**，
 * 而用例照样全绿。产物插件的边界用例（`artifact-e2e.test.ts`）用的也是真解析器。
 *
 * 唯一的替身是 `VisionPort`：那是本包刻意不认识的那一半（出网），它的失败形态
 * （401、空正文、回了 WebP）在真端点上不可确定地复现。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { SandboxExecutionPolicy, ToolContext } from '@topos/core';
import { createNodePathResolver } from '@core/node/path-resolver';
import { createNodeWorkspaceFs } from '@core/node/workspace-fs';

export interface Workspace {
  readonly root: string;
  readonly context: ToolContext;
  /** 在工作区里放一个文件，返回它的绝对路径。 */
  put(relative: string, bytes: Uint8Array): string;
  /** 读回工作区里的一个文件；不存在即 `undefined`。 */
  read(relative: string): Uint8Array | undefined;
  /**
   * 在工作区**之外**放一个文件，返回绝对路径。
   *
   * 读那一层没有边界（`topos-sandbox` D9），而"没有边界"要有样本才证明得了：
   * 拿工作区里的路径去测，一份仍然拦读的实现照样绿。
   */
  outside(name: string, bytes: Uint8Array): string;
  cleanup(): void;
}

export interface WorkspaceOptions {
  readonly mode?: SandboxExecutionPolicy['mode'];
}

export function makeWorkspace(options: WorkspaceOptions = {}): Workspace {
  // realpath：macOS 上 /var 是指向 /private/var 的软链，不解一次的话边界判定与
  // 用例自己算出来的路径对不上，而那种失败看起来像是"边界拦错了"。
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'topos-imgtool-')));
  const elsewhere = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'topos-outside-')),
  );
  const context = {
    policy: { mode: options.mode ?? 'workspace-write', workspaceRoot: root },
    resolver: createNodePathResolver(),
    fs: createNodeWorkspaceFs(),
    blobs: {},
    ledger: { markRead: (): void => undefined },
  } as unknown as ToolContext;
  return {
    root,
    context,
    put(relative, bytes) {
      const at = path.join(root, relative);
      fs.mkdirSync(path.dirname(at), { recursive: true });
      fs.writeFileSync(at, bytes);
      return at;
    },
    read(relative) {
      const at = path.join(root, relative);
      return fs.existsSync(at) ? new Uint8Array(fs.readFileSync(at)) : undefined;
    },
    outside(name, bytes) {
      const at = path.join(elsewhere, name);
      fs.writeFileSync(at, bytes);
      return at;
    },
    cleanup() {
      fs.rmSync(root, { recursive: true, force: true });
      fs.rmSync(elsewhere, { recursive: true, force: true });
    },
  };
}

/** PNG 文件头 + 一点填充。**按文件头认格式**是本包的判据，夹具必须是真的头。 */
export function pngBytes(fill = 16): Uint8Array {
  return new Uint8Array([0x89, 0x50, 0x4e, 0x47, ...new Array<number>(fill).fill(0)]);
}

/** WebP：前 4 字节 `RIFF`，偏移 8 处是 `WEBP`。 */
export function webpBytes(): Uint8Array {
  return new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x00,
  ]);
}

/** 一坨不是任何已知图片格式的字节。 */
export function junkBytes(): Uint8Array {
  return new Uint8Array([0x00, 0x01, 0x02, 0x03, 0x04, 0x05]);
}
