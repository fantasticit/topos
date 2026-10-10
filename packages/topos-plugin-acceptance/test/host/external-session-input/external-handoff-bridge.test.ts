import { EXTERNAL_MESSAGE_EVENT } from '@topos/plugin-external-agent';
import { expect, it } from 'vitest';
import { createNodeProcessSupervisor } from '@topos/plugin-external-agent/node';
import type { ProcessSupervisor } from '@topos/plugin-external-agent';
import { ToposHost } from '../../fixtures/external-test-host.js';
import { externalRuntimeFor } from '@/external-agent-runtime.js';
import { mixedSupervisor } from '../../fixtures/external-conversation-fixture.js';
import { pollExternal } from '../../fixtures/external-poll.js';
import { disposeTestHost, tempHome } from '@host-test/support.js';
import type { AgentEnvelope } from '@/types.js';

it('正式 @ 入口把轮次桥接交给外部进程，发布的消息只进入所属对话', async () => {
  const home = await tempHome();
  const base = mixedSupervisor(createNodeProcessSupervisor());
  let published = false;
  const supervisor: ProcessSupervisor = {
    dispose: () => base.supervisor.dispose(),
    async launch(options) {
      const child = await base.supervisor.launch(options);
      if (options.command !== 'codex') {
        return child;
      }
      let url = '';
      return {
        ...child,
        async write(text) {
          const rpc = JSON.parse(text);
          if (rpc.method === 'thread/start') {
            url = rpc.params.config['mcp_servers.topos_conversation'].url;
          }
          if (rpc.method === 'turn/start') {
            const response = await fetch(url, {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${options.env.TOPOS_BRIDGE_TOKEN}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                jsonrpc: '2.0',
                id: 1,
                method: 'tools/call',
                params: {
                  name: 'agent_post_message',
                  arguments: { requestId: 'public', text: 'PUBLIC_RESULT' },
                },
              }),
            });
            const answer = (await response.json()) as { result: { isError?: boolean } };
            expect(answer.result.isError).not.toBe(true);
            published = true;
          }
          await child.write(text);
        },
      };
    },
  };
  const host = new ToposHost({ home, homedir: home, processSupervisor: supervisor });
  const envelopes: AgentEnvelope[] = [];
  const listener = (event: AgentEnvelope) => envelopes.push(event);
  host.onEnvelope(listener);
  try {
    await host.createWorkspace('workspace', '工作空间');
    host.selectWorkspace('workspace');
    await host.createSession('owner', 'workspace');
    host.attach(listener, 'owner');
    await host.submit('owner', '@agent{codex} 发布结论', 'read-only');
    await pollExternal(() => published).toBe(true);
    const runtime = externalRuntimeFor(host);
    await pollExternal(async () => (await runtime.listTasks('owner'))[0]?.status).toBe('completed');
    const session = await runtime.openSession('workspace', 'owner');
    const entries = await session.log.records();
    expect(
      entries.some(
        ({ value }) =>
          value.type === 'extension' &&
          value.extType === EXTERNAL_MESSAGE_EVENT &&
          value.payload.text === 'PUBLIC_RESULT',
      ),
    ).toBe(true);
    expect(
      envelopes.some(
        (event) =>
          event.type === 'frame' &&
          event.sessionId === 'owner' &&
          JSON.stringify(event.frame).includes('PUBLIC_RESULT'),
      ),
    ).toBe(true);
  } finally {
    await host.closePluginDataScopes();
    await disposeTestHost(host, home);
  }
});
