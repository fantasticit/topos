import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { ExpertSource, WorkspaceContext } from '@topos/core';
import { pluginPromptFlag } from '@topos/core';
import type { PluginRegistrar, PluginRunContribution } from '@topos/plugin-node-api';
import { afterEach, describe, expect, it, vi } from 'vitest';

import plugin, {
  WORKFLOW_CONFIG_KEY,
  WORKFLOW_CATALOG_PROMPT_FLAG,
  WORKFLOW_PLUGIN_ID,
  WORKFLOW_PROMPT_FLAG,
  type WorkflowToolExtensionOptions,
} from '@/plugin.js';
import { workflowRootOf } from '@/node/source.js';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function runContributionOf(): Promise<PluginRunContribution> {
  let contribution: PluginRunContribution | undefined;
  const registrar = {
    register: vi.fn((kind: string, id: string, value: unknown) => {
      if (kind === 'run' && id === 'workflow-runtime') {
        contribution = value as PluginRunContribution;
      }
      return { revoke: vi.fn() };
    }),
  } as unknown as PluginRegistrar;
  await plugin.activate(registrar);
  if (contribution === undefined) {
    throw new Error('Workflow 未注册运行贡献。');
  }
  return contribution;
}

async function materializeIn(root: string) {
  const contribution = await runContributionOf();
  return contribution.materialize({
    workspace: {
      scope: { dir: root, root: path.join(root, 'agent-files') },
    } as unknown as WorkspaceContext,
    experts: { list: async () => [], get: async () => undefined } as unknown as ExpertSource,
    expertPackages: [],
    model: {},
    policy: {},
  });
}

async function writeWorkflow(root: string, name: string): Promise<void> {
  const dir = path.join(workflowRootOf(root), name);
  await mkdir(dir, { recursive: true });
  await writeFile(
    path.join(dir, 'WORKFLOW.md'),
    `---\nname: ${name}\ndescription: 发布检查\nwhenToUse: 准备发布时\n---\n\n# 发布检查\n\n## 构建\n`,
    'utf8',
  );
}

describe('Workflow 运行贡献', () => {
  it('使用真实插件 identity 派生标准提示词 flag', () => {
    expect(WORKFLOW_PLUGIN_ID).toBe('@topos/plugin-workflow');
    expect(WORKFLOW_PROMPT_FLAG).toBe(pluginPromptFlag(WORKFLOW_PLUGIN_ID));
  });

  it('从 workspace metadata 根物化 source，不读取分离的 Agent 文件沙箱', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'topos-workflow-run-'));
    roots.push(root);
    const workflows = workflowRootOf(root);
    await mkdir(path.join(workflows, 'release'), { recursive: true });
    await writeFile(
      path.join(workflows, 'release', 'WORKFLOW.md'),
      '---\nname: release\ndescription: 发布检查\nwhenToUse: 准备发布时\n---\n\n# 发布检查\n\n## 构建\n',
      'utf8',
    );
    const contribution = await runContributionOf();
    const materialized = await contribution.materialize({
      workspace: {
        scope: { dir: root, root: path.join(root, 'agent-files') },
      } as unknown as WorkspaceContext,
      experts: { list: async () => [], get: async () => undefined } as unknown as ExpertSource,
      expertPackages: [],
      model: {},
      policy: {},
    });
    const config = materialized.extensions?.[WORKFLOW_CONFIG_KEY] as
      WorkflowToolExtensionOptions | undefined;

    expect((await config?.source.list())?.map((item) => item.name)).toEqual(['release']);
    /*
     * **同一次物化顺手把"登记了几份"报给提示词。** 60 节撤掉了"多半已经有人把步骤定好了"
     * 这句猜测，改成报数；数从这里来，与 `subagent` 那一节的 `expertRoster` 同一形态。
     */
    expect(materialized.promptVars).toEqual({ workflowRoster: '1 份' });
  });

  /*
   * **0 份流程时那一节不装。** 这一节教模型拆树前先调 `workflow_list`；一份都没登记时，
   * 每个多步任务都会为此白跑一步。标志按本轮登记数赋值，节的 `when` 只认这一枚。
   */
  it('一份流程都没登记时流程节标志为假，登记一份后为真', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'topos-workflow-flag-'));
    roots.push(root);

    const empty = await materializeIn(root);
    expect(empty.promptFlags).toEqual({ [WORKFLOW_CATALOG_PROMPT_FLAG]: false });

    await writeWorkflow(root, 'release');
    const registered = await materializeIn(root);
    expect(registered.promptFlags).toEqual({ [WORKFLOW_CATALOG_PROMPT_FLAG]: true });
  });

  it('那枚标志由本插件的提示词贡献声明，不与目录合成标志重名', async () => {
    let declared: unknown;
    const registrar = {
      register: vi.fn((kind: string, id: string, value: unknown) => {
        if (kind === 'prompt' && id === 'workflow') {
          declared = (value as { flagNames?: unknown }).flagNames;
        }
        return { revoke: vi.fn() };
      }),
    } as unknown as PluginRegistrar;
    await plugin.activate(registrar);

    expect(declared).toEqual([WORKFLOW_CATALOG_PROMPT_FLAG]);
    expect(WORKFLOW_CATALOG_PROMPT_FLAG).not.toBe(WORKFLOW_PROMPT_FLAG);
  });
});
