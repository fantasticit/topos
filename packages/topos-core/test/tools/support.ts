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

import type { ConfinedArgv, SandboxEnforcement, SandboxPolicy, SandboxSeam } from '@/exec/sandbox';
import { SandboxUnavailableError } from '@/exec/sandbox';
import { createNodePathResolver } from '@/node/path-resolver';
import { createNodeWorkspaceFs } from '@/node/workspace-fs';
import { createLocalBlobStore } from '@/store';
import type { ProcessRunRequest, ProcessRunResult, ProcessRunner } from '@/tools';
import { createReadLedger, type ToolContext } from '@/tools';

export interface Fixture {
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
export function makeFixture(name: string): Fixture {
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

export interface RecordingSandbox extends SandboxSeam {
  /** 每次 `confine` 的入参。**空数组就是「这条路径根本没碰沙箱」的证据**。 */
  readonly calls: { readonly argv: readonly string[]; readonly policy: SandboxPolicy }[];
}

export interface RecordingSandboxOptions {
  readonly enforcement?: SandboxEnforcement | undefined;
  /** 为真时 `confine` 抛 `SANDBOX_UNAVAILABLE`，复现「本机没有可用后端」。 */
  readonly unavailable?: boolean | undefined;
}

/** 包装痕迹取自真后端的形态：前缀一个可辨认的运行器，便于断言启动的不是原 argv。 */
export function recordingSandbox(options: RecordingSandboxOptions = {}): RecordingSandbox {
  const calls: { argv: readonly string[]; policy: SandboxPolicy }[] = [];
  return {
    calls,
    confine(argv: readonly string[], policy: SandboxPolicy): ConfinedArgv {
      calls.push({ argv, policy });
      if (options.unavailable === true) {
        throw new SandboxUnavailableError(['stub']);
      }
      return {
        argv: ['/usr/bin/stub-confine', policy.mode, policy.workspaceRoot, ...argv],
        backend: 'stub',
        denialSignatures: ['stub: denied'],
        enforcement: options.enforcement ?? 'full',
        runnerFailureRules: [{ allowedExitCodes: [125], fatalSignatures: ['stub: fatal'] }],
      };
    },
  };
}

export interface ScriptedRunner {
  readonly runner: ProcessRunner;
  /** 每次 `run` 的入参。断言「启动的是包装后的 argv」与「压根没启动」都靠它。 */
  readonly requests: ProcessRunRequest[];
}

const IDLE: ProcessRunResult = {
  exitCode: 0,
  outputTruncated: false,
  stderr: '',
  stdout: '',
  timedOut: false,
};

export function scriptedRunner(
  reply:
    Partial<ProcessRunResult> | ((request: ProcessRunRequest) => Partial<ProcessRunResult>) = {},
): ScriptedRunner {
  const requests: ProcessRunRequest[] = [];
  return {
    requests,
    runner: {
      run(request: ProcessRunRequest): Promise<ProcessRunResult> {
        requests.push(request);
        const scripted = typeof reply === 'function' ? reply(request) : reply;
        return Promise.resolve({ ...IDLE, ...scripted });
      },
    },
  };
}
