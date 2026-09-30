import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import type { ProcessSupervisor } from '@topos/plugin-external-agent';
import { createNodeProcessSupervisor } from '@topos/plugin-external-agent/node';
import { ToposHost } from '@test/test-host.js';
import { externalRuntimeFor } from '@/external-agent-runtime.js';

it('真实宿主在正文前推送思考流，思考不混入最终结果和共享正文', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-thinking-'));
  const native = createNodeProcessSupervisor();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const supervisor: ProcessSupervisor = {
    dispose: () => native.dispose(),
    launch: async (options) => {
      if (options.command !== 'claude') {
        return native.launch(options);
      }
      if (options.args.length === 1 && options.args[0] === '--help') {
        options.stdout(
          Buffer.from(
            '--print --output-format --verbose --include-partial-messages --permission-mode --permission-prompts --mcp-config',
            'utf8',
          ),
        );
        return {
          exited: Promise.resolve({ code: 0 }),
          stop: async () => {},
          end: () => {},
          write: async () => {},
        };
      }
      let finish!: (exit: { code: number }) => void;
      const output = (value: unknown) => options.stdout(Buffer.from(`${JSON.stringify(value)}\n`));
      return {
        exited: new Promise((resolve) => {
          finish = resolve;
        }),
        stop: async () => {
          release();
          finish({ code: 0 });
        },
        end: () => finish({ code: 0 }),
        write: async () => {
          output({ type: 'system', subtype: 'init', session_id: 'external' });
          output({
            type: 'stream_event',
            event: {
              type: 'content_block_delta',
              delta: { type: 'thinking_delta', thinking: 'PUBLIC_CLI_THOUGHT' },
            },
          });
          await gate;
          output({
            type: 'assistant',
            message: { content: [{ type: 'text', text: 'FINAL_REPLY' }] },
          });
          output({ type: 'result', subtype: 'success', is_error: false });
        },
      };
    },
  };
  const host = new ToposHost({ home, homedir: home, externalSupervisor: supervisor });
  try {
    await host.createWorkspace('workspace');
    await host.createSession('parent', 'workspace');
    await host.submit('parent', '@agent{claude} TASK', 'read-only');
    await pollExternal(() => JSON.stringify(host.sessions.framesAfter('parent', 0))).toContain(
      'PUBLIC_CLI_THOUGHT',
    );
    expect(host.sessions.require('parent').phase).toBe('running');
    expect(JSON.stringify(host.sessions.framesAfter('parent', 0))).not.toContain('FINAL_REPLY');
    release();
    await pollExternal(() => host.sessions.require('parent').phase).toBe('idle');
    const runtime = externalRuntimeFor(host);
    const [task] = await runtime.manager.repository.list('parent', 'workspace');
    expect(await runtime.manager.options.journal.text(task!.result!)).toBe('FINAL_REPLY');
  } finally {
    release();
    await host.closeExternalAgents();
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
import { pollExternal } from '@test/external-poll.js';
