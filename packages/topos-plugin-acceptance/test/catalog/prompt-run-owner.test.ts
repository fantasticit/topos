import type { ExpertSource, WorkspaceContext } from '@topos/core';
import { afterEach, describe, expect, it } from 'vitest';

import { materializePluginRunContributions } from '@topos/plugin-runtime';

import {
  createOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/cli-official-plugin-runtime.js';

let fixture: OfficialPluginRuntimeFixture | undefined;

afterEach(async () => {
  await fixture?.revoke();
  fixture = undefined;
});

const context = Object.freeze({
  workspace: {
    process: { docs: { read: async () => null } },
  } as unknown as WorkspaceContext,
  experts: {} as ExpertSource,
  expertPackages: [],
  model: {},
  policy: {},
});

describe('提示词动态标志归 owner', () => {
  it('真实激活 Memory 与 Artifact 后由各自 run 原子物化，撤销后不被平台复活', async () => {
    fixture = await createOfficialPluginRuntimeFixture(['memory', 'artifact']);
    const registry = fixture.registry;

    const active = await materializePluginRunContributions(registry, context);
    expect(active.promptFlags).toEqual({ artifacts: true, memory: true });
    expect(active.extensions['topos.artifact']).toEqual({});
    expect(active.optionalExpertToolNames).toEqual(['artifact_publish', 'artifact_draft']);

    await fixture.revoke();
    fixture = undefined;
    const revoked = await materializePluginRunContributions(registry, context);
    expect(revoked.promptFlags).toEqual({});
    expect(revoked.extensions['topos.artifact']).toBeUndefined();
    expect(revoked.optionalExpertToolNames).toEqual([]);
  });
});
