/**
 * `presented` 回放条目穿过真实 Host 的 `session.replay`（G2 / U5）。
 *
 * 来源优先级：活动 owner 的投影 → 事件上封存的描述符 → `other`。一个合成插件为它的
 * 命名空间事件登记投影（自报一个伪造的 owner），日志里同一条事件还封存着一份描述符：
 * owner 在时取投影、owner 由平台按注册者填写；owner 撤销后不查询任何在线投影器，
 * 由封存描述符还原，owner 取自事件类型。生产首个封存描述符的写入者是 C1/C4/C5。
 */
import { describe, expect, it } from 'vitest';

import { openSessionLog } from '@topos/core';
import type { SessionEvent } from '@topos/core';
import type { SessionReplay } from '@topos/core/observability';
import { parseToposPluginManifest, pluginEventType, pluginKeyOf } from '@topos/plugin-contract';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import type { JsonRpcResponse } from '@/types.js';
import { startRuntimePlugins } from '@host-test/runtime-plugins.js';
import { openWorkspace, withHost } from '@host-test/support.js';

const OWNER = '@fixture/presented-owner';
const CARD = pluginEventType(OWNER, 'card');
const SEALED = { title: '封存描述', tag: '合成' };
const USAGE = {
  inputTokens: 1,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  turns: 1,
  wallMs: 1,
};

const manifest = parseToposPluginManifest(
  JSON.stringify({
    name: OWNER,
    version: '0.0.1',
    toposPlugin: {
      protocol: '1.0',
      runtime: { entry: 'dist/plugin.js' },
      capability: {
        key: 'presented-owner',
        title: 'presented-owner',
        description: 'presented fixture',
        defaultEnabled: true,
        dependencies: [],
        requires: [],
        modelSlots: [],
      },
      declares: {
        tools: [],
        prompts: [],
        controls: [],
        surfaces: [],
        appActions: [],
        events: [{ id: CARD }],
        interceptors: [],
        backgroundServices: [],
        providedSlots: [],
        consumedSlots: [],
      },
    },
  }),
);

const events = [
  { type: 'run.model', runId: 'r1', model: 'demo' },
  {
    type: 'extension',
    extType: CARD,
    payload: { secret: '不得透传' },
    uiPresentation: { version: 1, kind: 'descriptor', descriptor: SEALED },
  },
  { type: 'run.settled', runId: 'r1', status: 'ok', usage: USAGE, steps: 1 },
] as const satisfies readonly SessionEvent[];

function entriesOf(response: JsonRpcResponse): SessionReplay['runs'][number]['entries'] {
  if (!('result' in response)) {
    throw new Error(`RPC 失败：${JSON.stringify(response)}`);
  }
  return (response.result as { readonly replay: SessionReplay }).replay.runs[0]?.entries ?? [];
}

function replay(host: ToposHost): Promise<JsonRpcResponse> {
  return dispatchControl(host, {
    jsonrpc: '2.0',
    id: 1,
    method: 'session.replay',
    params: { sessionId: 'presented' },
  });
}

describe('presented 回放条目的来源优先级', () => {
  it('owner 在时取 owner 投影并由平台填 owner；撤销后由封存描述符还原', async () => {
    const fixture = await startRuntimePlugins([
      {
        manifest,
        activate(registrar) {
          registrar.register('event', CARD, {
            replayEntry: () => ({
              kind: 'presented',
              eventType: 'extension',
              extType: CARD,
              owner: 'p_forged',
              display: { title: 'owner 投影', tag: '合成' },
            }),
          });
        },
      },
    ]);
    try {
      await withHost(
        async (host) => {
          await openWorkspace(host);
          const workspace = await host.workspaceOf('w1');
          await openSessionLog({ store: workspace.events, sessionId: 'presented' }).append(events);

          expect(entriesOf(await replay(host))).toEqual([
            {
              kind: 'presented',
              seq: 2,
              eventType: 'extension',
              extType: CARD,
              owner: pluginKeyOf(OWNER),
              display: { title: 'owner 投影', tag: '合成' },
            },
          ]);

          await fixture.runtime.revoke();
          const revoked = entriesOf(await replay(host));
          expect(revoked).toEqual([
            {
              kind: 'presented',
              seq: 2,
              eventType: 'extension',
              extType: CARD,
              owner: pluginKeyOf(OWNER),
              display: SEALED,
            },
          ]);
          expect(JSON.stringify(revoked)).not.toContain('不得透传');
        },
        {
          pluginCatalog: fixture.runtime.catalog,
          pluginContributions: fixture.runtime.registry,
        },
      );
    } finally {
      await fixture.dispose();
    }
  });
});
