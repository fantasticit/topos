import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { ExpertSource, WorkspaceContext } from '@topos/core';
import { afterEach, describe, expect, it } from 'vitest';

import { WORKFLOW_CATALOG_PROMPT_FLAG } from '@test-plugin/workflow';
import { workflowRootOf } from '@topos/plugin-workflow/node';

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

  /*
   * 流程节按本轮登记数开关：真实激活走 owner 的提示词声明（`flagNames`）与运行贡献赋值两条路，
   * 任一条断掉都会在这里红——声明缺了是 PLUGIN_RUN_PROMPT_FLAG_UNDECLARED，赋值缺了是标志不在。
   */
  it('真实激活 Workflow 后 0 份流程置假、登记一份后置真', async () => {
    fixture = await createOfficialPluginRuntimeFixture(['workflow']);
    const root = await mkdtemp(path.join(tmpdir(), 'topos-workflow-owner-'));
    try {
      const workspaceIn = {
        ...context,
        workspace: { scope: { dir: root, root } } as unknown as WorkspaceContext,
      };
      const empty = await materializePluginRunContributions(fixture.registry, workspaceIn);
      expect(empty.promptFlags).toEqual({ [WORKFLOW_CATALOG_PROMPT_FLAG]: false });

      const dir = path.join(workflowRootOf(root), 'release');
      await mkdir(dir, { recursive: true });
      await writeFile(
        path.join(dir, 'WORKFLOW.md'),
        '---\nname: release\ndescription: 发布检查\nwhenToUse: 准备发布时\n---\n\n# 发布检查\n\n## 构建\n',
        'utf8',
      );
      const registered = await materializePluginRunContributions(fixture.registry, workspaceIn);
      expect(registered.promptFlags).toEqual({ [WORKFLOW_CATALOG_PROMPT_FLAG]: true });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
