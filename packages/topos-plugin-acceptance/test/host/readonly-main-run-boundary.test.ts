/**
 * **桌面宿主的只读主运行：交付落点写得进，工作区与主目录写不进。**
 *
 * 守的是 `openspec/changes/topos-readonly-write-boundary` 那两条：只读主运行拿不到产物
 * 落点（无人值守全平台、交互下工作区不在主目录里时）；交互只读下 shell 写得进整个主目录。
 *
 * **工作区刻意建在主目录之外。** 建在里面的话，把主目录放回只读档的实现会让
 * `artifact_publish` 那一格照样成功——包含关系碰巧成立，判据就只剩 shell 那两格在守。
 *
 * 用的是真沙箱（本机 seatbelt）与真官方插件运行时；判据是工具回执加盘上事实。
 *
 * 合并顺序：`fix/core-followups` 分支的 `artifact-read-only-publish-wire.test.ts` 用
 * `it.fails` 记着「无人值守只读主运行 `artifact_publish` 失败」——本用例覆盖同一事实。
 * 两者合入后需把那条 `it.fails` 改为 `it`。
 */
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { parseUnattendedPreapproval, type UnattendedPreapproval } from '@topos/core';

import type { ToposHost } from '@/host.js';

import { provisionModel, withHost } from '@host-test/support.js';
import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';
import {
  PROBE_FILES,
  READ_ONLY_EXPECTED,
  probeOutcomes,
  probeTransport,
  type ProbeTargets,
} from '../fixtures/readonly-probe.js';

const SESSION = 's-readonly-probe';

/** 插件目录铺一次、两条共用：铺目录要摘要整个依赖闭包，放进用例体会撞单条超时。 */
let plugins: OfficialPluginRuntimeFixture | undefined;

beforeAll(async () => {
  plugins = await startOfficialPluginRuntimeFixture(
    new Set(['@topos/plugin-artifact', '@topos/plugin-work']),
  );
});

afterAll(async () => {
  await plugins?.dispose();
});

/** 跑完这一轮；权限请求一律拒绝（无人值守那一档本来就没有应答通道）。 */
async function runProbe(host: ToposHost, preapproval?: UnattendedPreapproval): Promise<void> {
  await host.createSession(SESSION, 'w1');
  await new Promise<void>((resolve, reject) => {
    let running = false;
    const listener = (envelope: unknown): void => {
      const one = envelope as {
        type?: string;
        phase?: string;
        frame?: { kind?: string; id?: string };
      };
      const request = one.type === 'frame' ? one.frame : undefined;
      if (request?.kind === 'request' && request.id !== undefined) {
        const id = request.id;
        queueMicrotask(() => {
          host.answerRequest(SESSION, id, { type: 'permission', decision: 'rejected' });
        });
      }
      if (one.type !== 'status') {
        return;
      }
      if (one.phase === 'running') {
        running = true;
      } else if (running && one.phase === 'error') {
        stop();
        reject(new Error('只读主运行探针没有正常收尾。'));
      } else if (running && one.phase === 'idle') {
        stop();
        resolve();
      }
    };
    const stop = host.onEnvelope(listener);
    host.attach(listener, SESSION, 0);
    void host.submit(SESSION, '探针', 'read-only', undefined, preapproval);
  });
}

async function probeDesktop(preapproval?: UnattendedPreapproval): Promise<void> {
  const outside = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'topos-ro-ws-')));
  const runtime = plugins;
  if (runtime === undefined) {
    throw new Error('插件运行时夹具没有就绪。');
  }
  const targets: ProbeTargets = { workspace: '', homedir: '' };
  const transport = probeTransport(targets);
  try {
    await withHost(
      async (host) => {
        await provisionModel(host);
        await host.createWorkspace('w1', 'w1', outside);
        host.selectWorkspace('w1');
        const workspace = (await host.workspaceOf('w1')).scope.root;
        targets.workspace = workspace;
        targets.homedir = host.process.homedir;
        // 前提：工作区不在主目录里，否则「主目录可写」会让交付那一格碰巧成功。
        expect(path.relative(host.process.homedir, workspace).startsWith('..')).toBe(true);

        await runProbe(host, preapproval);

        expect(probeOutcomes(transport.requests)).toEqual(READ_ONLY_EXPECTED);
        expect([
          existsSync(path.join(workspace, 'out', PROBE_FILES.published)),
          existsSync(path.join(workspace, 'drafts', PROBE_FILES.draft)),
          existsSync(path.join(workspace, 'out', PROBE_FILES.shellLanding)),
          existsSync(path.join(workspace, PROBE_FILES.shellWorkspace)),
          existsSync(path.join(host.process.homedir, PROBE_FILES.shellHome)),
        ]).toEqual([true, true, true, false, false]);
      },
      {
        transport,
        pluginCatalog: runtime.host.catalog,
        pluginContributions: runtime.host.registry,
      },
    );
  } finally {
    rmSync(outside, { recursive: true, force: true });
  }
}

describe('桌面宿主只读主运行的写入边界', () => {
  it('交互只读：产物两件工具与 shell 写落点成功，shell 写工作区与主目录被拒', async () => {
    await probeDesktop();
  });

  it('无人值守只读（预先批准）：与交互只读同一组结论', async () => {
    await probeDesktop(
      parseUnattendedPreapproval({ approvedMode: 'read-only', allowedViolations: [] }),
    );
  });
});
