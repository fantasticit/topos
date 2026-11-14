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
          const request = JSON.parse(text) as {
            id: number;
            method: string;
            params?: { input?: { text: string }[] };
          };
          if (request.method === 'model/list') {
            output({ id: request.id, result: { data: [] } });
          }
          if (request.method === 'initialize') {
            output({ id: request.id, result: {} });
          }
          if (request.method === 'turn/interrupt') {
            output({ id: request.id, result: {} });
          }
          if (request.method.startsWith('thread/')) {
            output({ id: request.id, result: { thread: { id: 'codex-original' } } });
          }
          if (request.method === 'turn/start') {
            prompts.push(request.params!.input![0]!.text);
            output({ id: request.id, result: { turn: { id: 'turn' } } });
            if (fileOutput) {
              if (!fileOutput.linkOnly) {
                output({
                  method: 'item/started',
                  params: { item: { id: 'file', type: 'fileChange', changes: [] } },
                });
              }
              const file = path.join(options.cwd, fileOutput.name);
              await writeFile(file, fileOutput.content);
              if (!fileOutput.linkOnly) {
                output({
                  method: 'item/completed',
                  params: {
                    item: {
                      id: 'file',
                      type: 'fileChange',
                      status: 'completed',
                      changes: [{ path: file, kind: { type: 'add' }, diff: fileOutput.content }],
                    },
                  },
                });
              }
              if (fileOutput.linkOnly) {
                output({
                  method: 'item/completed',
                  params: {
                    item: {
                      id: 'answer',
                      type: 'agentMessage',
                      text: `[FILE](${file.replaceAll('\\', '/')})`,
                    },
                  },
                });
              }
              await fileOutput.wait;
            }
            const message =
              typeof failure === 'function'
                ? await failure(request.params!.input![0]!.text)
                : failure;
            if (message !== undefined) {
              output({
                method: 'error',
                params: { error: { message }, willRetry: false },
              });
              return;
            }
            if (holdFirst && starts.length === 1) {
              return;
            }
            output({
              method: 'item/agentMessage/delta',
              params: { itemId: 'answer', delta: 'CODEX_REPLY' },
            });
            output({
              method: 'turn/completed',
              params: { turn: { id: 'turn', status: 'completed' } },
            });
          }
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
