import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import {
  recordExternalCheck,
  recordExternalSuccess,
  readExternalConfig,
  upsertExternalProfile,
  type AgentAvailability,
  type AgentProfile,
  type ProcessSupervisor,
} from '@topos/plugin-external-agent';
import { ToposHost } from '@test/test-host.js';
import { handleExternalAgent } from '@/external-agent-rpc.js';
import { closeExternalRuntime } from '@/external-agent-runtime.js';

it('检查 RPC 返回持久化融合结果，未知探测不撤下已验证的成功', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-check-evidence-'));
  const supervisor: ProcessSupervisor = {
    async launch(options) {
      options.stdout(
        new TextEncoder().encode(
          options.args.includes('--version')
            ? '0.9.1'
            : '--output-format --resume --approval-mode --skip-trust',
        ),
      );
      return { exited: Promise.resolve({ code: 0 }), async write() {}, end() {}, async stop() {} };
    },
    async dispose() {},
  };
  const host = new ToposHost({ home, homedir: home, processSupervisor: supervisor });
  const profile: AgentProfile = {
    id: 'gemini',
    name: 'Gemini',
    provider: 'gemini',
    command: 'gemini',
    enabled: true,
  };
  try {
    await upsertExternalProfile(host.process.docs, profile);
    await recordExternalCheck(
      host.process.docs,
      {
        profileId: profile.id,
        state: 'auth-unknown',
        version: '0.9.1',
        checkedAt: 1,
        guideUrl: 'http://127.0.0.1',
      },
      profile,
    );
    await recordExternalSuccess(host.process.docs, profile, 2);
    const checked = (await handleExternalAgent(host, 'external-agent.check', {
      id: profile.id,
    })) as AgentAvailability;
    expect(checked).toMatchObject({ state: 'ready', evidence: 'execution', successfulAt: 2 });
    const listed = (await readExternalConfig(host.process.docs)) as {
      readonly checks: readonly AgentAvailability[];
    };
    expect(listed.checks.find((one) => one.profileId === profile.id)).toEqual(checked);
  } finally {
    await closeExternalRuntime(host);
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
