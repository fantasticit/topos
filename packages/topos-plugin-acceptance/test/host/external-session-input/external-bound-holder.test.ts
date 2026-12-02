/**
 * **引擎会话归本机编程助手插件所有**（design §23.15 S-APP-12）：会话一旦被引擎认领，平台的召唤
 * 入口不得把专家包塞进这条会话——只回错误码与归属插件标识，绑定原样留着。
 *
 * 「绑定之后一句都没说就停用插件」那条旧用例随固定会话绑定入口一并下线：引擎会话在第一句
 * 认领时才绑定，认领即写归属，见 `external-held-session.test.ts`。
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { expect, it } from 'vitest';

import { readExternalBinding } from '@topos/plugin-local-engines';

import { dispatchControl } from '@/control.js';
import { readSessionSummon } from '@/session-summon.js';

import { EXTERNAL_AGENT_OWNER, engineSubmit } from '../../fixtures/external-engine-submit.js';
import { externalTasks } from '../../fixtures/external-owner.js';
import { pollExternal } from '../../fixtures/external-poll.js';
import { ToposHost } from '../../fixtures/external-test-host.js';
import { externalWireFixture } from '../../fixtures/external-wire-fixture.js';

it('引擎会话里召唤专家包被拒：只回错误码与归属插件标识，绑定原样留着', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-bound-summon-'));
  const fixture = await externalWireFixture(home);
  await writeFile(path.join(fixture.project, 'release'), '');
  const host = new ToposHost({
    home,
    homedir: home,
    env: { ...process.env },
    processSupervisor: fixture.supervisor(),
  });
  try {
    await host.createWorkspace('workspace', '工作空间');
    await host.createSession('external', 'workspace');
    await engineSubmit(host, 'external', '第一句');
    await pollExternal(async () => (await externalTasks(host, 'external'))[0]?.status, {
      timeout: 10000,
    }).toBe('completed');
    const scope = { userId: host.userId, workspaceId: 'workspace' };
    const bound = await readExternalBinding(host.process.docs, 'external', scope);
    expect(bound?.engineModel).toMatchObject({ engineId: 'codex' });

    const reply = (await dispatchControl(host, {
      jsonrpc: '2.0',
      id: 1,
      method: 'summon.select',
      params: {
        workspaceId: 'workspace',
        sessionId: 'external',
        provider: 'expert-package',
        id: 'ui-designer',
      },
    })) as { error?: { data?: Record<string, unknown> } };
    const workspace = await host.workspaceOf('workspace');

    expect(reply.error?.data).toMatchObject({
      code: 'SUMMON_SESSION_HELD',
      pluginId: EXTERNAL_AGENT_OWNER,
    });
    expect(await readSessionSummon(workspace, 'external')).toBeUndefined();
    expect(await readExternalBinding(host.process.docs, 'external', scope)).toEqual(bound);
  } finally {
    await host.closePluginDataScopes();
    await host.releaseSessionLocks();
    host.dispose();
    await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}, 30000);
