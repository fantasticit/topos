/**
 * P2-6 接线：从任务管理器的真实入口，Codex 引擎会话的每一句进同一个常驻 app-server（会话键 = 外部
 * 任务标识），不开每轮消息桥；列模型的 control 有常驻进程时直接用它的目录，不另起检查进程。
 */
import { describe, expect, it } from 'vitest';

import type { PluginBackgroundServiceContext } from '@topos/plugin-node-api';

import { createDirectSubmitter } from '@/direct.js';
import type { EngineModelRow } from '@/engine/engine-models.js';
import { createExternalProfileCheckContributions } from '@/node/profile-check-control.js';
import { createCodexAdapter } from '@/providers/codex.js';
import { bindExternalSession } from '@/session-binding.js';
import { createExternalManager } from '@/task-manager.js';
import { fakeAppServer } from '@test/fixtures/engine/fake-codex-app-server.js';
import { managerFixture } from '@test/manager-fixture.js';

describe('Codex 引擎会话的轮次接线', () => {
  it('两句同一进程同一 thread：第二句不再 thread/start 或 resume，不开消息桥', async () => {
    const fixture = managerFixture();
    const server = fakeAppServer();
    const codex = createCodexAdapter(server, {});
    const opened: string[] = [];
    const manager = createExternalManager({
      ...fixture.options,
      adapters: { codex, claude: codex, gemini: codex, antigravity: codex },
      async openBridge(task) {
        opened.push(task.id);
        return undefined;
      },
    });
    fixture.connect(manager.executor);
    await bindExternalSession(fixture.docs, {
      engine: 'external',
      userId: 'local',
      workspaceId: 'workspace',
      sessionId: 'engine-session',
      agent: 'engine:codex',
      project: fixture.request.project,
      engineModel: {
        engineId: 'codex',
        ref: 'codex:gpt-a',
        model: 'gpt-a',
        permission: 'ask-outside',
      },
    });
    const submit = createDirectSubmitter(manager, async () => []);
    try {
      for (const text of ['第一句', '第二句']) {
        const task = await submit('engine-session', 'workspace', text, async () => true);
        await manager.wait(task.id, 'engine-session');
      }
      expect(server.processes).toHaveLength(1);
      expect(server.requestsOf('thread/start')).toHaveLength(1);
      expect(server.requestsOf('thread/resume')).toHaveLength(0);
      expect(server.requestsOf('turn/start')).toHaveLength(2);
      expect(server.requestsOf('model/list')).toHaveLength(1);
      expect(opened).toEqual([]);
    } finally {
      await manager.dispose();
      await codex.dispose?.();
    }
  });
});

describe('列模型 control：常驻进程的目录优先', () => {
  it('常驻宿主给出行时直接返回，不经检查请求起进程；给不出时才走检查进程', async () => {
    const launches: unknown[] = [];
    let hosted: readonly EngineModelRow[] | undefined = [
      {
        ref: 'codex:gpt-a',
        displayName: 'GPT A',
        sourceId: 'openai',
        sourceTitle: 'OpenAI',
        sourceKind: 'openai',
        ready: true,
        permissionLevels: ['ask-outside'],
      },
    ];
    const contributions = createExternalProfileCheckContributions(async () => hosted);
    const context: PluginBackgroundServiceContext = {
      home: '/tmp/topos-engine-models',
      environment: { PATH: '/usr/bin' },
      runtime: { docs: {} } as NonNullable<PluginBackgroundServiceContext['runtime']>,
      processes: {
        async launch(options) {
          launches.push(options);
          throw Object.assign(new Error('denied'), { code: 'grant-missing' });
        },
      },
    };
    const handle = await contributions.background.start(context);
    try {
      const method = 'external-agent.engines.codex.models';
      const first = (await contributions.control.handle({ home: '/tmp' }, method, {
        engineId: 'codex',
      })) as { models: { ref: string }[] };
      expect(first.models.map((row) => row.ref)).toEqual(['codex:gpt-a']);
      expect(launches).toHaveLength(0);
      hosted = undefined;
      await contributions.control.handle({ home: '/tmp' }, method, { engineId: 'codex' });
      expect(launches).toHaveLength(1);
    } finally {
      await handle.close();
    }
  });
});
