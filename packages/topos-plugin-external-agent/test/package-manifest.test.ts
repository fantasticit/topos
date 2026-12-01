import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { parseToposPluginManifest } from '@topos/plugin-contract';

import { EXTERNAL_ENGINES } from '@/engine/engines.js';

describe('外部 Agent 插件清单', () => {
  it('检查与任务进程均有声明，Git 的实际命令也在范围内', async () => {
    const manifest = JSON.parse(await readFile(path.resolve(process.cwd(), 'package.json'), 'utf8'))
      .toposPlugin as {
      readonly runtime: {
        readonly nativeCapabilities: readonly {
          readonly requestId: string;
          readonly executables: readonly {
            readonly id: string;
            readonly permissions: unknown;
          }[];
        }[];
      };
    };
    const requests = manifest.runtime.nativeCapabilities;
    expect(requests.map((request) => request.requestId)).toEqual([
      'external-profile-check',
      'external-task-runtime',
    ]);
    const git = requests[1]?.executables.find((executable) => executable.id === 'git');
    expect(
      (git?.permissions as { readonly args: { readonly fixedPrefixes: readonly string[][] } }).args
        .fixedPrefixes,
    ).toEqual(expect.arrayContaining([['write-tree'], ['cat-file']]));
  });

  it('声明由 owner 持有的控制方法', async () => {
    const text = await readFile(path.resolve(process.cwd(), 'package.json'), 'utf8');
    const manifest = JSON.parse(text).toposPlugin as {
      readonly declares: { readonly controls?: readonly string[] };
    };

    expect(manifest.declares.controls).toEqual([
      'external-agent.list',
      'external-agent.upsert',
      'external-agent.remove',
      'external-agent.context-policy',
      'external-agent.incremental-context',
      'external-agent.binding',
      'external-agent.session.bind',
      'external-agent.tasks',
      'external-agent.inspect',
      'external-agent.logs',
      'external-agent.input',
      'external-agent.cancel',
      'external-agent.diff',
      'external-agent.merge',
      'external-agent.read-conversation',
      'external-agent.resume-pending',
      'external-agent.handoffs-pause',
      'external-agent.continuation-pause',
      'external-agent.monitor',
      'external-agent.check',
      'external-agent.mentions.list',
      'external-agent.readiness',
      'external-agent.engines.codex.models',
      'external-agent.engines.claude.models',
      'external-agent.engines.codex.quota',
      'external-agent.engines.claude.quota',
    ]);
  });

  it('声明监控失效主题并抬高协议次版本', async () => {
    const text = await readFile(path.resolve(process.cwd(), 'package.json'), 'utf8');
    const manifest = JSON.parse(text).toposPlugin as {
      readonly protocol: string;
      readonly declares: { readonly topics?: readonly string[] };
    };

    // 1.14：引擎声明了来源额度（declares.sessionEngines[].quota）。
    expect(manifest.protocol).toBe('1.14');
    expect(manifest.declares.topics).toEqual(['external-agent.monitor.changed']);
  });

  it('@ 派发入口已删（D01）：清单不再登记任何 @ 候选来源', async () => {
    const text = await readFile(path.resolve(process.cwd(), 'package.json'), 'utf8');
    const parsed = parseToposPluginManifest(text);
    expect(parsed.declares.mentionSources ?? []).toEqual([]);
  });

  it('声明两款整会话执行引擎：显示名、品牌图标、列模型方法与档位上限与插件内的引擎表一致', async () => {
    const text = await readFile(path.resolve(process.cwd(), 'package.json'), 'utf8');
    // 走平台的清单解析：brandIcon 必须命中 brandIcons，models 必须已登记在 controls。
    const parsed = parseToposPluginManifest(text);
    expect(parsed.declares.sessionEngines).toEqual(
      EXTERNAL_ENGINES.map((engine) => ({
        id: engine.id,
        title: engine.title,
        brandIcon: engine.brandIcon,
        models: engine.models,
        ...(engine.quota === undefined ? {} : { quota: engine.quota }),
        permissionLevels: engine.permissionLevels,
      })),
    );
  });

  it('为自己发出的产品种子声明品牌图标，暗色档可选', async () => {
    const text = await readFile(path.resolve(process.cwd(), 'package.json'), 'utf8');
    const manifest = JSON.parse(text).toposPlugin as {
      readonly declares: {
        readonly brandIcons?: readonly { readonly id: string; readonly src: string }[];
      };
    };

    expect(manifest.declares.brandIcons?.map(({ id }) => id)).toEqual([
      'claude',
      'codex',
      'gemini',
      'antigravity',
    ]);
    for (const { src } of manifest.declares.brandIcons ?? []) {
      expect(src).toMatch(/^data:image\/(?:svg\+xml|png);base64,/u);
      expect(src.length).toBeLessThanOrEqual(16_384);
    }
  });

  it('声明档案检查所需的 owner 后台服务', async () => {
    const text = await readFile(path.resolve(process.cwd(), 'package.json'), 'utf8');
    const manifest = JSON.parse(text).toposPlugin as {
      readonly declares: { readonly backgroundServices?: readonly unknown[] };
    };

    expect(manifest.declares.backgroundServices).toEqual([{ id: 'external-agent.profile-check' }]);
  });

  it('声明由插件拥有的顶层命令', async () => {
    const text = await readFile(path.resolve(process.cwd(), 'package.json'), 'utf8');
    const manifest = JSON.parse(text).toposPlugin as {
      readonly protocol: string;
      readonly declares: { readonly cliCommands?: readonly unknown[] };
    };

    expect(manifest.protocol).toBe('1.14');
    expect(manifest.declares.cliCommands).toEqual([
      {
        id: 'external-agent',
        title: 'Agent 运行时',
        description: '配置 Agent 运行时、与之持续对话，并检查、审阅或管理其任务。',
      },
    ]);
    // 顶层 `topos run --agent` 兼容轨随协议 v2 删除；固定会话是本插件自己的 `run` 子命令。
    expect(Object.hasOwn(manifest.declares, 'legacyCliCompatibilities')).toBe(false);
  });

  it('声明 owner 持有的运行贡献', async () => {
    const text = await readFile(path.resolve(process.cwd(), 'package.json'), 'utf8');
    const manifest = JSON.parse(text).toposPlugin as {
      readonly declares: { readonly runs?: readonly unknown[] };
    };

    expect(manifest.declares.runs).toEqual([{ id: 'external-runtime' }]);
  });

  it('六件工具都声明完整展示 descriptor', async () => {
    const text = await readFile(path.resolve(process.cwd(), 'package.json'), 'utf8');
    const manifest = JSON.parse(text).toposPlugin as {
      readonly declares: {
        readonly tools: readonly {
          readonly id: string;
          readonly title?: string;
          readonly icon?: unknown;
          readonly presentation?: unknown;
        }[];
      };
    };

    expect(
      manifest.declares.tools.map((tool) => ({
        id: tool.id,
        complete:
          tool.title !== undefined && tool.icon !== undefined && tool.presentation !== undefined,
      })),
    ).toEqual([
      { id: 'external_agent_list', complete: true },
      { id: 'external_agent_dispatch', complete: true },
      { id: 'external_agent_send', complete: true },
      { id: 'external_agent_inspect', complete: true },
      { id: 'external_agent_wait', complete: true },
      { id: 'external_agent_cancel', complete: true },
    ]);
  });
});
