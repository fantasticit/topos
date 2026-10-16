/**
 * 四件工具的用例夹具。**真临时目录 + core 真正的 `WorkspaceFs` 与路径解析器**
 * （形态照抄 `@topos/plugin-artifact` 的 `test/support/tools.ts`，连它导出 `makeFixture`
 * 让多份用例共用的做法一并照抄）。
 *
 * 单独转出来，是因为吃它的已经不止一份用例了：正常路径在 `tools.test.ts`，
 * 失败路径在 `tools-failure-paths.test.ts`。夹具各写一份的话，两处对
 * 「工作区根长什么样」的假设迟早分叉，而分叉之后边界断言测的就不是边界了。
 *
 * 把文件系统 mock 掉之后，"幂等"与"只增不改"这两条恰恰都不再被测——它们是**盘上的
 * 事实**，不是某个替身被调过几次。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { Tool, ToolContext } from '@topos/core';
import {
  createLocalBlobStore,
  createNodePathResolver,
  createNodeWorkspaceFs,
  makeToolContext,
} from '@topos/core/testing';

import { createWikiTools } from '@/tools';

/**
 * 注入给工具的"现在"，取**本地时刻的正午**（`new Date(2026, 7, 22, 12, 0, 0)`）：
 * 日志条目的日期按本地日算（时间线是给人读的），而正午在任何时区都还落在同一天，
 * 用例因此与跑它的机器所在时区无关。
 */
export const NOW = new Date(2026, 7, 22, 12, 0, 0);
export const TODAY = '2026-08-22';

/** 一段**不是合法 UTF-8** 的字节，用来证明图片是按字节原样落盘的。 */
export const PNG_BYTES = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff,
]);

/** 沙箱模式。从 `ToolContext` 上取，不另引一个类型——两处写法迟早对不上。 */
type SandboxMode = ToolContext['policy']['mode'];

export interface FixtureOptions {
  /** 这次运行的沙箱模式，缺省 `workspace-write`。 */
  readonly mode?: SandboxMode;
  /**
   * 覆盖策略上的工作区根。**留这个口子只为摆一个算不出落点的根**
   * （相对路径、空白），那是 `wikiLayout` 抛 `WikiError` 的唯一入口。
   */
  readonly workspaceRoot?: string;
}

export interface Fixture {
  /** 临时目录本身。工作区根是它下面的 `ws/`，于是"工作区之外"摆得出来。 */
  readonly base: string;
  readonly root: string;
  readonly ctx: ToolContext;
  /** 按名字取一件工具，时钟注入成 {@link NOW}。 */
  tool(name: string, imageUnderstanding?: boolean): Tool;
  /** 同 {@link tool}，但**不注入时钟**——走 `wiki_ingest` 缺省的那只 `new Date()`。 */
  liveTool(name: string): Tool;
  /** 换一个沙箱模式的上下文，其余一模一样。 */
  ctxWith(mode: SandboxMode): ToolContext;
  file(relative: string, contents: string): string;
  bytes(relative: string, content: Uint8Array): string;
  /** 在工作区里造一条软链。`target` 是绝对路径。 */
  link(relative: string, target: string): string;
  /** 在工作区**之外**造一个真目录，返回绝对路径。 */
  outside(name: string): string;
  /** 在工作区**之外**造一份真文件，返回绝对路径。 */
  outsideFile(relative: string, contents: string): string;
  disk(relative: string): string;
  diskBytes(relative: string): Uint8Array;
  exists(relative: string): boolean;
  list(relative: string): readonly string[];
}

const made: Fixture[] = [];

/** `afterEach` 里调它。一条用例摆两个工作区（"建过"与"没建过"）是正常的，故收的是一批。 */
export function cleanupFixtures(): void {
  for (const one of made) {
    fs.rmSync(one.base, { recursive: true, force: true });
  }
  made.length = 0;
}

function pick(tools: readonly Tool[], name: string): Tool {
  const found = tools.find((one) => one.name === name);
  if (found === undefined) {
    throw new Error(`夹具里没有这件工具：${name}`);
  }
  return found;
}

/**
 * `mkdtemp` 之后必须再 realpath：macOS 的 tmpdir 自身是软链（`/var` → `/private/var`），
 * 不解析的话工作区根与工具解析出来的路径差一个前缀，边界断言测的就不是边界了。
 */
export function makeFixture(name: string, options: FixtureOptions = {}): Fixture {
  const base = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), `topos-wiki-${name}-`)),
  );
  const root = path.join(base, 'ws');
  fs.mkdirSync(root, { recursive: true });
  const policy = {
    mode: options.mode ?? ('workspace-write' as SandboxMode),
    workspaceRoot: options.workspaceRoot ?? root,
  };
  const ctx: ToolContext = {
    // 对象库刻意放在工作区**之外**：它是数据根的东西，落进工作区会被当成用户文件。
    blobs: createLocalBlobStore({ root: path.join(base, 'blobs') }),
    fs: createNodeWorkspaceFs(),
    ledger: readLedger(),
    policy,
    resolver: createNodePathResolver(),
  };
  const fixture: Fixture = {
    base,
    root,
    ctx,
    tool: (toolName: string, imageUnderstanding = false): Tool =>
      pick(createWikiTools({ imageUnderstanding, now: () => NOW }), toolName),
    liveTool: (toolName: string): Tool => pick(createWikiTools(), toolName),
    ctxWith: (mode: SandboxMode): ToolContext => ({ ...ctx, policy: { ...policy, mode } }),
    file(relative: string, contents: string): string {
      const target = path.join(root, relative);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, contents);
      return target;
    },
    bytes(relative: string, content: Uint8Array): string {
      const target = path.join(root, relative);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content);
      return target;
    },
    link(relative: string, target: string): string {
      const at = path.join(root, relative);
      fs.mkdirSync(path.dirname(at), { recursive: true });
      fs.symlinkSync(target, at);
      return at;
    },
    outside(outsideName: string): string {
      const at = path.join(base, outsideName);
      fs.mkdirSync(at, { recursive: true });
      return at;
    },
    outsideFile(relative: string, contents: string): string {
      const at = path.join(base, relative);
      fs.mkdirSync(path.dirname(at), { recursive: true });
      fs.writeFileSync(at, contents);
      return at;
    },
    disk: (relative: string) => fs.readFileSync(path.join(root, relative), 'utf8'),
    diskBytes: (relative: string) => new Uint8Array(fs.readFileSync(path.join(root, relative))),
    exists: (relative: string) => fs.existsSync(path.join(root, relative)),
    list(relative: string): readonly string[] {
      const dir = path.join(root, relative);
      return fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
    },
  };
  made.push(fixture);
  return fixture;
}

/** 先把知识库建起来——除 `wiki_init` 自己那几条之外，每条用例的前置。 */
export async function initialized(name: string): Promise<Fixture> {
  const fixture = makeFixture(name);
  const result = await fixture.tool('wiki_init').execute({}, fixture.ctx);
  if (!result.ok) {
    throw new Error(`夹具建不起来：${result.output}`);
  }
  return fixture;
}

/** 盘上那个目录里有几个条目。工作区之外的目录用它，`Fixture.list` 只看工作区里面。 */
export function entriesAt(absoluteDir: string): readonly string[] {
  return fs.existsSync(absoluteDir) ? fs.readdirSync(absoluteDir).sort() : [];
}

/**
 * 读账本是 core 的内部零件、不对外公开；这里借 testing 面的 `makeToolContext` 拿一份新的，
 * 它顺带建的临时目录立刻清掉，账本本身是纯内存的，不受影响。
 */
function readLedger(): ToolContext['ledger'] {
  const probe = makeToolContext('wiki-ledger');
  probe.cleanup();
  return probe.ctx.ledger;
}
