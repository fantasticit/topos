import type { ContinuationRecord } from './continuation-types.js';
import type { ExternalManager } from './task-manager.js';
import type { ExternalTask } from './task-types.js';
import type { ProviderUsage, ProviderResult } from './ports.js';

const MAX_SUMMARY_CHARACTERS = 16 * 1024;
export class SummaryFailure extends Error {
  public constructor(
    message: string,
    public readonly usage?: ProviderUsage,
  ) {
    super(message);
  }
}
const SUMMARY_PROMPT =
  '当前是只读交接摘要轮次，不执行原任务，不调用协作工具，不修改文件。请只返回 JSON 对象，字段为 goal（字符串）、constraints、completed、pending、evidence、uncertainties（均为字符串数组）。记录用户目标与约束、完成事项及证据位置、未完成工作与下一步、文件和提交引用、失败及结果不确定的操作。没有证据的结论明确注明，绝不声称未完成操作已经成功。最多约 4000 tokens、16384 字符。';

export async function generateSummary(
  manager: ExternalManager,
  task: ExternalTask,
  entry: ContinuationRecord,
  signal: AbortSignal,
): Promise<{ text: string; usage?: ProviderUsage }> {
  const adapter = manager.options.adapters[task.profile.provider];
  if (!adapter.summaryIsolation) {
    throw new Error('当前适配器没有可用的只读摘要模式，已使用记录恢复。');
  }
  let usage: ProviderUsage | undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    const prompt =
      attempt === 0
        ? SUMMARY_PROMPT
        : `${SUMMARY_PROMPT}\n上一次格式校验未通过，请重新输出这六个字段，不执行任何业务操作。`;
    let output;
    try {
      output = await summaryAttempt(manager, task, entry, prompt, signal, attempt);
    } catch (error) {
      throw new SummaryFailure(
        error instanceof Error ? error.message : '摘要请求失败。',
        addUsage(usage, error instanceof SummaryFailure ? error.usage : undefined),
      );
    }
    usage = addUsage(usage, output.usage);
    if (validSummary(output.text)) {
      return { text: output.text, ...(usage ? { usage } : {}) };
    }
  }
  throw new SummaryFailure('两次摘要未形成有效的交接结构，已保留原始记录。', usage);
}

async function summaryAttempt(
  manager: ExternalManager,
  task: ExternalTask,
  entry: ContinuationRecord,
  prompt: string,
  signal: AbortSignal,
  attempt: number,
) {
  const controller = new AbortController();
  const cancel = () => controller.abort(signal.reason);
  signal.addEventListener('abort', cancel, { once: true });
  const timeout = setTimeout(() => controller.abort(new Error('摘要请求超时。')), 60_000);
  let text = '';
  try {
    if (signal.aborted) {
      cancel();
    }
    await manager.options.journal.append(task, {
      kind: 'summary',
      at: Date.now(),
      data: { id: entry.id, operation: 'input', attempt },
      text: prompt,
    });
    let result: ProviderResult;
    try {
      result = await manager.options.adapters[task.profile.provider].run({
        profile: task.profile,
        cwd: task.directory.cwd,
        prompt,
        purpose: attempt ? 'summary-repair' : 'summary',
        sessionId: entry.sourceSessionId,
        access: { level: 'read-only' },
        signal: controller.signal,
        async emit(event) {
          if (event.kind === 'text') {
            text += event.text;
            if (text.length > MAX_SUMMARY_CHARACTERS) {
              controller.abort(new Error('摘要超过大小限制。'));
            }
          }
        },
      });
    } catch (error) {
      const blob = await manager.options.journal.result(text.slice(0, MAX_SUMMARY_CHARACTERS));
      await manager.options.journal.append(task, {
        kind: 'summary',
        at: Date.now(),
        blob,
        data: {
          id: entry.id,
          operation: 'result',
          attempt,
          result: {
            status: 'failed',
            error: error instanceof Error ? error.message : '摘要进程异常退出。',
          },
        },
      });
      throw error;
    }
    const output = text.slice(0, MAX_SUMMARY_CHARACTERS);
    const blob = await manager.options.journal.result(output);
    await manager.options.journal.append(task, {
      kind: 'summary',
      at: Date.now(),
      blob,
      data: { id: entry.id, operation: 'result', attempt, result },
    });
    if (controller.signal.aborted || result.status !== 'completed') {
      throw new SummaryFailure(
        result.error ?? '只读摘要未完成，使用已记录内容恢复。',
        result.usage,
      );
    }
    return { text: output, ...(result.usage ? { usage: result.usage } : {}) };
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', cancel);
  }
}

function validSummary(text: string): boolean {
  try {
    const value = JSON.parse(text);
    return (
      typeof value.goal === 'string' &&
      value.goal.trim() !== '' &&
      ['constraints', 'completed', 'pending', 'evidence', 'uncertainties'].every(
        (key) =>
          Array.isArray(value[key]) &&
          value[key].every((entry: unknown) => typeof entry === 'string'),
      )
    );
  } catch {
    return false;
  }
}

function addUsage(
  a: ProviderUsage | undefined,
  b: ProviderUsage | undefined,
): ProviderUsage | undefined {
  if (!a) {
    return b;
  }
  if (!b) {
    return a;
  }
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cachedInputTokens: a.cachedInputTokens + b.cachedInputTokens,
    cacheWriteInputTokens: a.cacheWriteInputTokens + b.cacheWriteInputTokens,
  };
}
