/**
 * **S0 根因：列模型走检查请求，授权入口必须授权的正是检查请求。**
 *
 * 宿主按「插件 × 请求 × 程序」记进程授权。列模型只用检查请求（`local-engines-check`）；它没被
 * 授权时，宿主拒绝启动（`grant-missing-or-revoked`），本插件按「未授权不显示」交回空表，下拉里
 * 一行引擎都没有。授权入口发出的请求标识还要与列模型启动用的那个是同一个（两处常量逐字相等）。这里用一份假的授权账本把「授权入口 → 宿主账本 → 列模型」串起来：
 * 账本里有什么由授权入口真实发出的请求决定，进程启动按账本放行或拒绝。
 */
import { describe, expect, it } from 'vitest';

import type { DocKey, DocStore } from '@topos/core';
import type {
  DuplexProcess,
  PluginBackgroundServiceContext,
  PluginProcessLaunch,
} from '@topos/plugin-node-api';

import { engineCheckProfile, externalEngineOf } from '@/engine/engines.js';
import { createExternalProfileCheckContributions } from '@/node/profile-check-control.js';
import { LOCAL_ENGINES_CHECK_REQUEST } from '@/node/profile-check-control.js';
import {
  createLocalEnginesPort,
  LOCAL_ENGINES_CHECK_REQUEST_ID,
  LOCAL_ENGINES_LOGIN_REQUEST_ID,
} from '@/surface/data/port.js';

const CLAUDE = externalEngineOf('claude-cli')!;

function memoryDocs(): DocStore {
  const values = new Map<string, string>();
  return {
    read: async (key) => values.get(key as string) ?? null,
    write: async (key, contents) => void values.set(key as string, contents),
    exists: async (key) => values.has(key as string),
    delete: async (key) => values.delete(key as string),
    list: async () => [...values.keys()] as DocKey[],
    runExclusive: async (_key, task) => task(),
  };
}

/** 本机 Claude Code 的列模型应答（SDK 控制协议的 `models`）。 */
function claudeProcess(options: PluginProcessLaunch): DuplexProcess {
  let exit!: (value: { code: number }) => void;
  const exited = new Promise<{ code: number }>((resolve) => {
    exit = resolve;
  });
  return {
    exited,
    async write(text) {
      const message = JSON.parse(text);
      options.stdout(
        new TextEncoder().encode(
          `${JSON.stringify({
            type: 'control_response',
            response: {
              subtype: 'success',
              request_id: message.request_id,
              response: { models: [{ value: 'sonnet', displayName: 'Sonnet' }] },
            },
          })}\n`,
        ),
      );
    },
    end() {},
    async stop() {
      exit({ code: 0 });
    },
  };
}

/** 宿主的进程授权账本替身：授权口写入，启动按它放行；没授权的请求以平台拒绝码拒绝。 */
function grantLedger() {
  const granted = new Set<string>();
  const authorizeCalls: { readonly requestId: string; readonly executableId: string }[][] = [];
  const keyOf = (requestId: string, executableId: string) => `${requestId}\0${executableId}`;
  return {
    grant: (requestId: string, executableId: string) =>
      void granted.add(keyOf(requestId, executableId)),
    authorizeCalls,
    client: {
      async callControl(): Promise<unknown> {
        throw new Error('本用例不调插件 control');
      },
      async call(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown> {
        expect(method).toBe('process-grants.authorize');
        const requests = (params?.requests ?? []) as {
          readonly requestId: string;
          readonly executableId: string;
        }[];
        authorizeCalls.push(requests);
        for (const request of requests) {
          granted.add(keyOf(request.requestId, request.executableId));
        }
        return { authorized: true };
      },
    },
    async launch(options: PluginProcessLaunch): Promise<DuplexProcess> {
      if (!granted.has(keyOf(options.requestId, options.executableId))) {
        throw Object.assign(new Error('进程授权缺失'), { code: 'grant-missing-or-revoked' });
      }
      return claudeProcess(options);
    },
  };
}

async function listedRows(ledger: ReturnType<typeof grantLedger>) {
  const contributions = createExternalProfileCheckContributions();
  const context: PluginBackgroundServiceContext = {
    home: '/tmp/topos-local-engines-grant',
    environment: { PATH: '/usr/bin' },
    runtime: { docs: memoryDocs() } as NonNullable<PluginBackgroundServiceContext['runtime']>,
    processes: { launch: (options) => ledger.launch(options) },
  };
  const handle = await contributions.background.start(context);
  try {
    const result = (await contributions.control.handle({ home: '/tmp' }, CLAUDE.models, {
      engineId: CLAUDE.id,
    })) as { models: readonly { readonly ref: string }[] };
    return result.models.map((row) => row.ref);
  } finally {
    await handle.close();
  }
}

describe('授权入口与列模型用同一份授权', () => {
  it('没授权检查请求（例如只有别的请求的授权）：宿主拒绝启动，列模型交回空表', async () => {
    const ledger = grantLedger();
    ledger.grant('another-request', 'claude');
    await expect(listedRows(ledger)).resolves.toEqual([]);
  });

  it('经授权入口授权一次：检查请求得到确认，随后列模型交回引擎行', async () => {
    const ledger = grantLedger();
    expect(LOCAL_ENGINES_CHECK_REQUEST_ID).toBe(LOCAL_ENGINES_CHECK_REQUEST);
    const port = createLocalEnginesPort(ledger.client);
    await expect(port.authorize?.([engineCheckProfile(CLAUDE)])).resolves.toBe(true);

    expect(ledger.authorizeCalls).toEqual([
      [
        expect.objectContaining({
          requestId: LOCAL_ENGINES_CHECK_REQUEST_ID,
          executableId: 'claude',
        }),
        expect.objectContaining({
          requestId: LOCAL_ENGINES_LOGIN_REQUEST_ID,
          executableId: 'claude',
        }),
      ],
    ]);
    await expect(listedRows(ledger)).resolves.toEqual(['claude-cli:sonnet']);
  });
});
