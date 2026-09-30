import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { describe, expect, it } from 'vitest';
import { ToposHost } from '@test/test-host.js';
import { dispatchControl } from '@/control.js';
import { externalRuntimeFor } from '@/external-agent-runtime.js';
import { createNodeProcessSupervisor } from '@topos/plugin-external-agent/node';
import type { ProcessSupervisor } from '@topos/plugin-external-agent';

describe('桌面外部引擎接线', () => {
  it('没有 Topos 主模型时，通过正常提交和授权入口执行外部会话', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-external-host-'));
    const project = path.join(home, 'project');
    await mkdir(project);
    const native = createNodeProcessSupervisor();
    let launches = 0;
    const supervisor: ProcessSupervisor = {
      async dispose() {
        await native.dispose();
      },
      async launch(options) {
        if (options.command !== 'codex') {
          return native.launch(options);
        }
        launches++;
        let resolve!: (exit: { code: number }) => void;
        return {
          exited: new Promise((done) => {
            resolve = done;
          }),
          async write(input) {
            const request = JSON.parse(input) as { id: number; method: string };
            const output = (value: unknown) =>
              options.stdout(Buffer.from(`${JSON.stringify(value)}\n`));
            if (request.method === 'model/list') {
              output({ id: request.id, result: { data: [] } });
            }
            if (request.method === 'initialize') {
              output({ id: request.id, result: {} });
            }
            if (request.method === 'thread/start') {
              output({ id: request.id, result: { thread: { id: 'external-thread' } } });
            }
            if (request.method === 'turn/start') {
              output({ id: request.id, result: { turn: { id: 'turn-1' } } });
              output({
                method: 'item/agentMessage/delta',
                params: { itemId: 'message-1', delta: '执行结果' },
              });
              output({
                method: 'turn/completed',
                params: { turn: { id: 'turn-1', status: 'completed' } },
              });
            }
          },
          end() {},
          async stop() {
            resolve({ code: 0 });
          },
        };
      },
    };
    const host = new ToposHost({ home, homedir: home, externalSupervisor: supervisor });
    try {
      await host.createWorkspace('workspace', '工作空间');
      host.selectWorkspace('workspace');
      const created = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'session.create',
        params: { sessionId: 'direct-external', engine: { agent: 'codex', project } },
      });
      expect('result' in created).toBe(true);
      await host.submit('direct-external', '执行任务', 'danger-full-access');
      await pollExternal(() => host.requests.list('direct-external').length).toBe(1);
      expect(launches).toBe(0);
      const approval = host.requests.list('direct-external')[0]!;
      host.requests.answer('direct-external', approval.id, {
        type: 'input',
        outcome: 'answered',
        choiceId: 'authorize-task',
      });
      const runtime = externalRuntimeFor(host);
      await pollExternal(
        async () => (await runtime.manager.repository.list('direct-external'))[0]?.status,
      ).toBe('completed');
      expect(launches).toBe(1);
      const task = (await runtime.manager.repository.list('direct-external'))[0]!;
      expect(await runtime.manager.options.journal.text(task.result!)).toBe('执行结果');
    } finally {
      await externalRuntimeFor(host).close();
      host.dispose();
      await rm(home, { recursive: true, force: true });
    }
  });
});
import { pollExternal } from '@test/external-poll.js';
