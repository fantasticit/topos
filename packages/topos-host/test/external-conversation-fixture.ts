import type { ProcessSupervisor } from '@topos/plugin-external-agent';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
export function mixedSupervisor(
  native: ProcessSupervisor,
  holdFirst = false,
  exitGate?: Promise<void>,
  failure?: string,
  fileOutput?: { name: string; content: string; wait?: Promise<void>; linkOnly?: boolean },
) {
  const starts: string[] = [];
  const prompts: string[] = [];
  const supervisor: ProcessSupervisor = {
    dispose: () => native.dispose(),
    async launch(options) {
      if (!['codex', 'claude', 'gemini'].includes(options.command)) {
        return native.launch(options);
      }
      starts.push(options.command);
      let finish!: (exit: { code: number }) => void;
      const output = (value: unknown) => options.stdout(Buffer.from(`${JSON.stringify(value)}\n`));
      return {
        exited: new Promise((resolve) => {
          finish = resolve;
        }),
        async write(text) {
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
            if (failure !== undefined) {
              output({
                method: 'error',
                params: { error: { message: failure }, willRetry: false },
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
