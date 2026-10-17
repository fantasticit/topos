import type { PluginRegistrar, PluginRunContribution } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';
import plugin from '@/plugin.js';
import { ARTIFACT_CONFIG_KEY, ARTIFACT_PROMPT_FLAG } from '@/runtime.js';
import { COLLAB_CONTROL_METHODS } from '@/node/collab-control.js';

describe('产物插件入口', () => {
  it('显式注册工具、提示词、命令、「我的文件」界面与收录拦截器', async () => {
    const register = vi.fn();
    await plugin.activate({ register } as unknown as PluginRegistrar);
    expect(register.mock.calls.map((call) => call.slice(0, 2))).toEqual([
      ['tool', 'artifact_draft'],
      ['tool', 'artifact_publish'],
      ['tool', 'artifact_search'],
      ['tool', 'artifact_read'],
      ['tool', 'collab_page_read'],
      ['tool', 'collab_page_edit'],
      ['tool', 'collab_file_search'],
      ['tool', 'collab_file_read'],
      ['tool', 'collab_file_write'],
      ['prompt', 'artifacts'],
      ['control', 'library.search'],
      ['control', 'library.search-all'],
      ['control', 'library.explain'],
      ['control', 'library.retrieve'],
      ['control', 'library.thumbnail'],
      ['control', 'library.attach'],
      ['control', 'library.reveal'],
      ['control', 'library.delete'],
      ['control', 'library.file-list'],
      ['control', 'library.file-explain'],
      ['control', 'library.publish-file'],
      ['control', 'library.restore-versions'],
      ['control', 'library.fetch-reference'],
      ...COLLAB_CONTROL_METHODS.map((method) => ['control', method]),
      ['cli-command', 'artifact'],
      ['cli-command', 'library'],
      ['surface', 'library'],
      ['topic', 'artifact.library.changed'],
      ['topic', 'artifact.collab.changed'],
      ['interceptor', 'output-collector'],
      ['run', 'artifact-runtime'],
    ]);
  });

  it('由 owner 的运行贡献开启自己的提示词标志', async () => {
    let contribution: PluginRunContribution | undefined;
    const register = vi.fn((kind: string, id: string, value: unknown) => {
      if (kind === 'run' && id === 'artifact-runtime') {
        contribution = value as PluginRunContribution;
      }
    });
    await plugin.activate({ register } as unknown as PluginRegistrar);

    expect(contribution).toBeDefined();
    const materialized = await contribution?.materialize({
      workspace: {} as never,
      experts: {} as never,
      expertPackages: [],
      model: {},
      policy: {},
    });
    expect(materialized).toMatchObject({
      extensions: { [ARTIFACT_CONFIG_KEY]: {} },
      promptFlags: { [ARTIFACT_PROMPT_FLAG]: true },
      optionalExpertToolNames: ['artifact_publish', 'artifact_draft'],
    });
    expect(contribution?.platformNeeds).toEqual({
      delegatedWritableRootDirnames: ['out', 'drafts'],
    });
  });
});
