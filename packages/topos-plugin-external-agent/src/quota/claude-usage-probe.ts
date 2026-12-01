/**
 * **没有活动会话时读一次 Claude Code 用量：起一个不发任何消息的受监督进程（P2-10）。**
 *
 * 用户裁决（`specs/engine/boundary.md`「P1/P2 取舍」）：无活动会话时打开模型菜单可起一次不发消息的
 * Claude 进程读额度，至少间隔 60 秒（限频在 `claude-quota.ts`）。实测形状见
 * `research/recordings/claude-catalog-1796132881724.jsonl`（初始化后约 1.5 秒拿到用量）。
 *
 *  - 进程只经本插件的同步启动桥由平台监督启动（`providers/claude-spawn.ts`），与引擎会话共用同一个
 *    运行时监督口；SDK 自带启动不走。
 *  - **持久输入一句都不推**，读完即关：没有模型调用、没有工具执行。
 *  - 在主目录启动、只加载用户设置：不进任何工作区，不读项目设置与项目钩子——这次启动不属于任何
 *    工作区的引擎授权。用量接口要连订阅服务（`sdk.d.ts:4729` 注释「from the claude.ai usage
 *    endpoint」），所以走允许联网的运行请求，而不是声明不联网的检查请求。
 */
import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';

import type { ProcessSupervisor } from '../ports.js';
import { spawnSupervisedClaude, type SupervisedClaude } from '../providers/claude-spawn.js';
import { providerEnvironment } from '../providers/shared.js';
import { readClaudeUsage } from './claude-quota.js';

export interface ClaudeUsageProbe {
  readonly supervisor: ProcessSupervisor;
  readonly env: Readonly<Record<string, string>>;
  /** 引擎的命令名；平台据它找到已授权的可执行文件。 */
  readonly command: string;
  /** 主目录。 */
  readonly cwd: string;
}

/** 永不交出消息的输入：SDK 保持流式会话打开，直到 `close`。 */
function silentInput(): { readonly input: AsyncIterable<SDKUserMessage>; close(): void } {
  let finish!: () => void;
  const closed = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const done = (): Promise<IteratorResult<SDKUserMessage>> =>
    closed.then(() => ({ value: undefined, done: true }));
  return {
    input: {
      [Symbol.asyncIterator]: () => ({ next: done, return: done }),
    },
    close: () => finish(),
  };
}

export async function probeClaudeUsage(target: ClaudeUsageProbe): Promise<unknown> {
  const { query } = await import('@anthropic-ai/claude-agent-sdk');
  const silent = silentInput();
  const spawned: SupervisedClaude[] = [];
  const session = query({
    prompt: silent.input,
    options: {
      cwd: target.cwd,
      pathToClaudeCodeExecutable: target.command,
      env: { ...providerEnvironment(target.env) },
      settingSources: ['user'],
      permissionPrompts: 'none',
      spawnClaudeCodeProcess: (options) => {
        const child = spawnSupervisedClaude(
          { supervisor: target.supervisor, command: target.command, cwd: target.cwd, stderr() {} },
          options,
        );
        spawned.push(child);
        return child;
      },
    },
  });
  // 消息流不消费也要排空，避免 SDK 内部缓冲堆积；退出或关闭时自然结束。
  const drained = (async () => {
    try {
      // 不发消息就不会有模型输出；初始化等系统消息直接丢弃。
      while (!(await session.next()).done) {
        continue;
      }
    } catch {
      // 进程退出或被关闭：由下面的读取结果决定成败。
    }
  })();
  try {
    return await readClaudeUsage(session);
  } finally {
    silent.close();
    session.close();
    await Promise.allSettled(spawned.map(async (child) => (await child.launched)?.stop()));
    await drained;
  }
}
