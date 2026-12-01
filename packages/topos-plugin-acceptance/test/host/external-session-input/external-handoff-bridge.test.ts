import { EXTERNAL_MESSAGE_EVENT } from '@topos/plugin-external-agent';
import { expect, it } from 'vitest';
import { createNodeProcessSupervisor } from '@topos/plugin-external-agent/node';
import type { ProcessSupervisor } from '@topos/plugin-external-agent';
import { ToposHost } from '../../fixtures/external-test-host.js';
import { realpath } from 'node:fs/promises';
import { createEngineSession, externalTasks, sessionOf } from '../../fixtures/external-owner.js';
import { mixedSupervisor } from '../../fixtures/external-conversation-fixture.js';
import { pollExternal } from '../../fixtures/external-poll.js';
import { disposeTestHost, tempHome } from '@host-test/support.js';
import type { AgentEnvelope } from '@/types.js';

/*
 * P1-g：`@` 派发入口已删。P2-6 起模型优先的引擎会话（Codex 与 Claude 一样）持有常驻会话，
 * 按设计不再开每轮消息桥（`slices/p2-6.md` §3 第 2 条，插件侧 `p26-codex-host-wire` 守着）。
 * 每轮一个进程、仍开消息桥的用户直发入口是固定到本机运行时的会话，桥接验收改从这里进入。
 */
it('固定运行时的会话把轮次桥接交给外部进程，发布的消息只进入所属对话', async () => {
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
    const workspace = await host.workspaceOf('workspace');
    await createEngineSession(host, {
      workspaceId: 'workspace',
      sessionId: 'owner',
      agent: 'codex',
      project: await realpath(workspace.scope.root),
    });
    host.attach(listener, 'owner');
    await host.submit('owner', '发布结论', 'danger-full-access');
    await pollExternal(() => host.requests.list('owner').length).toBe(1);
    host.requests.answer('owner', host.requests.list('owner')[0]!.id, {
      type: 'input',
      outcome: 'answered',
      choiceId: 'authorize-task',
    });
    await pollExternal(() => published).toBe(true);
    await pollExternal(async () => (await externalTasks(host, 'owner'))[0]?.status).toBe(
      'completed',
    );
    const session = await sessionOf(host, 'workspace', 'owner');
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
