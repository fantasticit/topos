import { readFileSync } from 'node:fs';
import { EXTERNAL_MESSAGE_EVENT, EXTERNAL_RESULT_EVENT } from '@/session-events.js';
import type { PluginRegistrar } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import plugin from '@/plugin.js';

describe('外部 Agent 插件入口', () => {
  it('注册工具、提示词、事件、运行拦截器与会话输入认领', async () => {
    const register = vi.fn();
    const manifest = JSON.parse(
      readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
    ).toposPlugin;
    await plugin.activate({ register, manifest } as unknown as PluginRegistrar);

    expect(register.mock.calls.map((call) => call.slice(0, 2))).toEqual([
      ['tool', 'external_agent_list'],
      ['tool', 'external_agent_dispatch'],
      ['tool', 'external_agent_send'],
      ['tool', 'external_agent_inspect'],
      ['tool', 'external_agent_wait'],
      ['tool', 'external_agent_cancel'],
      ['prompt', 'external-agent'],
      ['event', EXTERNAL_MESSAGE_EVENT],
      ['event', EXTERNAL_RESULT_EVENT],
      ['interceptor', 'topos.external-agent'],
      ['input-transform', 'external-agent-mention'],
      ['lifecycle', 'external-runtime'],
      ['session-input', 'external-session-input'],
      ['session-projection', 'external-session'],
      ['run', 'external-runtime'],
      ['consumed-slot', '@topos/plugin-work.executors'],
      ['consumed-slot', '@topos/plugin-team.member-runtimes'],
      ['background-service', 'external-agent.profile-check'],
      ['control', 'external-agent.list'],
      ['control', 'external-agent.upsert'],
      ['control', 'external-agent.remove'],
      ['control', 'external-agent.context-policy'],
      ['control', 'external-agent.incremental-context'],
      ['control', 'external-agent.binding'],
      ['control', 'external-agent.mentions.list'],
      ['control', 'external-agent.tasks'],
      ['control', 'external-agent.inspect'],
      ['control', 'external-agent.logs'],
      ['control', 'external-agent.input'],
      ['control', 'external-agent.cancel'],
      ['control', 'external-agent.diff'],
      ['control', 'external-agent.merge'],
      ['control', 'external-agent.read-conversation'],
      ['control', 'external-agent.resume-pending'],
      ['control', 'external-agent.handoffs-pause'],
      ['control', 'external-agent.continuation-pause'],
      ['control', 'external-agent.monitor'],
      ['control', 'external-agent.session.bind'],
      ['control', 'external-agent.check'],
      ['control', 'external-agent.engines.codex.models'],
      ['control', 'external-agent.engines.claude.models'],
      ['control', 'external-agent.engines.codex.quota'],
      ['control', 'external-agent.engines.claude.quota'],
      ['control', 'external-agent.readiness'],
      ['topic', 'external-agent.monitor.changed'],
      ['cli-command', 'external-agent'],
      // 本插件自己的八块隔离界面（design §23.15）。
      ['surface', 'agent-runtimes'],
      ['surface', 'agent-conversation'],
      ['surface', 'agent-runs'],
      ['surface', 'task-details'],
      ['surface', 'turn-footer'],
      ['surface', 'grant-row'],
      ['surface', 'session-identity'],
      ['surface', 'session-directory'],
    ]);

    for (const eventType of [EXTERNAL_MESSAGE_EVENT, EXTERNAL_RESULT_EVENT]) {
      const descriptor = register.mock.calls.find(
        (call) => call[0] === 'event' && call[1] === eventType,
      )?.[2] as {
        project?: unknown;
        replayEntry(value: unknown): unknown;
      };
      // 模型判定在写入时封存，事件贡献不再携带在线模型投影器。
      expect(descriptor.project).toBeUndefined();
      expect(
        descriptor.replayEntry({
          type: 'extension',
          extType: eventType,
          payload: { text: '只暴露模型已读正文', taskId: 'private-task' },
        }),
      ).toEqual({
        kind: 'other',
        eventType: 'extension',
        extType: eventType,
        extensionPayload: { text: '只暴露模型已读正文' },
      });
    }
  });
});
