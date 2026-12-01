import { EXTERNAL_LANGUAGE_DIRECTIVE } from '@topos/plugin-external-agent';

/**
 * 交付文本里**正文那一段**——把恒定的语言规矩后缀精确剥掉。
 *
 * 每一轮末尾都跟着 `EXTERNAL_LANGUAGE_DIRECTIVE`（插件的 `task-execution.ts` 加的）。
 * 那一段**确实进了模型请求，因此也确实该记进日志**（「模型可见即已记录」）——所以
 * 要改的是这些断言，不是实现。它们守的各自是别的事：交付了几轮、追加队列有没有被
 * 取消带走、日志与真正发出去那份对不对得上。把这句规矩再钉一遍只会让它们和
 * 插件那侧「带没带语言规矩」那条用例在同一件事上互相绑死。
 *
 * **常量从包入口引，不在这里抄一份字面量**：抄一份的话两处会各自变，而改错那一次
 * 的现象是「用例仍然绿、断的却是一句已经不存在的话」。
 */
export function promptBody(text: string): string {
  const suffix = `\n\n${EXTERNAL_LANGUAGE_DIRECTIVE}`;
  return text.endsWith(suffix) ? text.slice(0, -suffix.length) : text;
}

import type { ProcessSupervisor } from '@topos/plugin-external-agent';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
export function mixedSupervisor(
  native: ProcessSupervisor,
  holdFirst = false,
  exitGate?: Promise<void>,
  failure?: string | ((text: string) => string | Promise<string | undefined> | undefined),
  fileOutput?: { name: string; content: string; wait?: Promise<void>; linkOnly?: boolean },
) {
  const starts: string[] = [];
  const prompts: string[] = [];
  const codex = codexAppServer({ holdFirst, exitGate, failure, fileOutput, prompts });
  const supervisor: ProcessSupervisor = {
    dispose: () => native.dispose(),
    async launch(options) {
      if (!['codex', 'claude', 'gemini', 'agy'].includes(options.command)) {
        return native.launch(options);
      }
      if (options.args[0] === '--help') {
        options.stdout(
          Buffer.from(
            '--print --output-format --verbose --include-partial-messages --permission-mode --permission-prompts --resume --model --effort --add-dir --approval-mode --skip-trust --include-directories --input-format --conversation --dangerously-skip-permissions --mcp-config',
          ),
        );
        return {
          exited: Promise.resolve({ code: 0 }),
          write: async () => {},
          end() {},
          stop: async () => {},
        };
      }
      starts.push(options.command);
      let finish!: (exit: { code: number }) => void;
      const output = (value: unknown) => options.stdout(Buffer.from(`${JSON.stringify(value)}\n`));
      return {
        exited: new Promise((resolve) => {
          finish = resolve;
        }),
        async write(text) {
          if (options.command === 'agy') {
            prompts.push((JSON.parse(text) as { message: { content: string } }).message.content);
            output({ event: 'init', conversation_id: 'antigravity-original' });
            if (fileOutput) {
              const file = path.join(options.cwd, fileOutput.name);
              await writeFile(file, fileOutput.content);
              output({
                event: 'step_update',
                step_update: {
                  conversation_id: 'antigravity-original',
                  step_index: 1,
                  state: 'DONE',
                  step_type: 'tool',
                  tool_name: 'write_to_file',
                  tool_info: {
                    name: 'write_to_file',
                    parameters: { TargetFile: file },
                    output: 'WRITTEN',
                  },
                },
              });
            }
            output({
              event: 'step_update',
              step_update: {
                conversation_id: 'antigravity-original',
                step_index: 2,
                state: 'DONE',
                step_type: 'agent_response',
                text_delta: 'ANTIGRAVITY_REPLY',
                usage: { input_tokens: 100, output_tokens: 9, cache_read_tokens: 50 },
              },
            });
            output({
              event: 'result',
              result: { conversation_id: 'antigravity-original', status: 'SUCCESS' },
            });
            return;
          }
          if (options.command === 'gemini') {
            prompts.push(text);
            output({ type: 'init', session_id: 'gemini-original', model: 'gemini-test' });
            if (fileOutput) {
              const file = path.join(options.cwd, fileOutput.name);
              await writeFile(file, fileOutput.content);
              output({
                type: 'tool_use',
                tool_id: 'gemini-file',
                tool_name: 'write_file',
                parameters: { file_path: file, content: fileOutput.content },
              });
              output({
                type: 'tool_result',
                tool_id: 'gemini-file',
                status: 'success',
                output: 'WRITTEN',
              });
            }
            output({ type: 'message', role: 'assistant', content: 'GEMINI_REPLY', delta: true });
            output({
              type: 'result',
              status: 'success',
              stats: { input_tokens: 100, output_tokens: 9, cached: 50 },
            });
            return;
          }
          if (options.command === 'claude') {
            prompts.push(text);
            output({ type: 'system', subtype: 'init', session_id: 'claude-original' });
            output({
              type: 'assistant',
              message: { content: [{ type: 'text', text: 'CLAUDE_REPLY' }] },
            });
            output({ type: 'result', subtype: 'success', is_error: false });
            return;
          }
          codex(text, options.cwd, output);
        },
        end() {
          finish({ code: 0 });
        },
        async stop() {
          if (starts.length === 1) {
            await exitGate;
          }
          finish({ code: 0 });
        },
      };
    },
  };
  return { supervisor, starts, prompts };
}

type CodexFailure = string | ((text: string) => string | Promise<string | undefined> | undefined);
type CodexFileOutput = { name: string; content: string; wait?: Promise<void>; linkOnly?: boolean };
type CodexOutput = (value: unknown) => void;

interface CodexRequest {
  readonly id: number;
  readonly method: string;
  readonly params?: { threadId?: string; turnId?: string; input?: { text: string }[] };
}

/**
 * 假的 `codex app-server`（线协议层，最小实现）。
 *
 * 引擎会话的 Codex 轮次进**常驻** app-server：一个进程承载多个 thread，宿主按通知里的
 * `threadId` 把事件路由回所属会话，停止只发 `turn/interrupt`、不停进程。所以这里：
 *
 *  - `thread/start` 每次给一个新标识，`thread/resume` 沿用原标识；轮次通知都带 `threadId`；
 *  - 「按住」的是整份夹具的**第一轮**（不是第一个进程——常驻时只有一个进程）；按住的那一轮
 *    收到 `turn/interrupt` 后，等 `exitGate` 放行才交回 `interrupted` 终态；
 *  - 请求处理不阻塞写入：轮次在后台跑完，同一进程上其他请求照常应答。
 *
 * 每轮一个进程的那条路（召唤、成员任务、摘要）同样走这份应答，协议一致。
 */
function codexAppServer(options: {
  holdFirst: boolean;
  exitGate: Promise<void> | undefined;
  failure: CodexFailure | undefined;
  fileOutput: CodexFileOutput | undefined;
  prompts: string[];
}) {
  let threads = 0;
  let turns = 0;
  /** threadId → 被按住、尚未交回终态的轮次标识。 */
  const held = new Map<string, string>();

  async function fileChange(
    cwd: string,
    threadId: string,
    output: CodexOutput,
    file: CodexFileOutput,
  ) {
    const target = path.join(cwd, file.name);
    if (!file.linkOnly) {
      output({
        method: 'item/started',
        params: { threadId, item: { id: 'file', type: 'fileChange', changes: [] } },
      });
    }
    await writeFile(target, file.content);
    const item = file.linkOnly
      ? { id: 'answer', type: 'agentMessage', text: `[FILE](${target.replaceAll('\\', '/')})` }
      : {
          id: 'file',
          type: 'fileChange',
          status: 'completed',
          changes: [{ path: target, kind: { type: 'add' }, diff: file.content }],
        };
    output({ method: 'item/completed', params: { threadId, item } });
    await file.wait;
  }

  async function turn(request: CodexRequest, cwd: string, output: CodexOutput) {
    const threadId = request.params!.threadId!;
    const text = request.params!.input![0]!.text;
    const turnId = `turn-${++turns}`;
    const first = turns === 1;
    options.prompts.push(text);
    output({ id: request.id, result: { turn: { id: turnId } } });
    if (options.fileOutput) {
      await fileChange(cwd, threadId, output, options.fileOutput);
    }
    const message =
      typeof options.failure === 'function' ? await options.failure(text) : options.failure;
    if (message !== undefined) {
      output({ method: 'error', params: { threadId, error: { message }, willRetry: false } });
      return;
    }
    if (options.holdFirst && first) {
      held.set(threadId, turnId);
      return;
    }
    output({
      method: 'item/agentMessage/delta',
      params: { threadId, itemId: 'answer', delta: 'CODEX_REPLY' },
    });
    output({
      method: 'turn/completed',
      params: { threadId, turn: { id: turnId, status: 'completed' } },
    });
  }

  async function interrupt(request: CodexRequest, output: CodexOutput) {
    output({ id: request.id, result: {} });
    const threadId = request.params!.threadId!;
    const turnId = held.get(threadId);
    if (turnId === undefined || turnId !== request.params!.turnId) {
      return;
    }
    held.delete(threadId);
    await options.exitGate;
    output({
      method: 'turn/completed',
      params: { threadId, turn: { id: turnId, status: 'interrupted' } },
    });
  }

  function answer(request: CodexRequest, output: CodexOutput): boolean {
    const results: Record<string, () => unknown> = {
      'model/list': () => ({ data: [] }),
      initialize: () => ({}),
      'thread/start': () => ({ thread: { id: `codex-thread-${++threads}` } }),
      'thread/resume': () => ({ thread: { id: request.params!.threadId } }),
      'thread/unsubscribe': () => ({ status: 'unsubscribed' }),
    };
    const result = results[request.method];
    if (result === undefined) {
      return false;
    }
    output({ id: request.id, result: result() });
    return true;
  }

  return (text: string, cwd: string, output: CodexOutput): void => {
    const request = JSON.parse(text) as CodexRequest;
    if (answer(request, output)) {
      return;
    }
    if (request.method === 'turn/start') {
      void turn(request, cwd, output);
    } else if (request.method === 'turn/interrupt') {
      void interrupt(request, output);
    }
  };
}
