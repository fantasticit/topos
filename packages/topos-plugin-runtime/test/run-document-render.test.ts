import { describe, expect, it } from 'vitest';

import {
  runContribution,
  type DocumentRenderAccess,
  type PluginRunContext,
} from '@topos/plugin-node-api';

import {
  createPluginContributionRegistry,
  materializePluginRunContributions,
  pluginRunNeedsDocumentRender,
} from '@/index';

const asker = { id: '@fixture/asker', version: '1.0.0', generation: 1 } as const;
const bystander = { id: '@fixture/bystander', version: '1.0.0', generation: 1 } as const;

const access: DocumentRenderAccess = {
  status: async () => ({ available: true }),
  supports: () => true,
  render: async () => ({ totalPages: 0, pages: [] }),
};

function registryRecording(seen: Map<string, unknown>) {
  const registry = createPluginContributionRegistry();
  registry.register(
    asker,
    'run',
    'main',
    runContribution({
      platformNeeds: { documentRender: true },
      materialize: (context) => {
        seen.set(asker.id, context.documentRender);
        return {};
      },
    }),
  );
  registry.register(
    bystander,
    'run',
    'main',
    runContribution({
      materialize: (context) => {
        seen.set(bystander.id, context.documentRender);
        return {};
      },
    }),
  );
  return registry;
}

const BASE: PluginRunContext = {
  workspace: {} as never,
  experts: {} as never,
  expertPackages: [],
  model: {},
  policy: {},
};

describe('文档渲染平台资源的申请与交付', () => {
  it('只按最终启用的 owner 判有没有人申请', () => {
    const registry = registryRecording(new Map());
    expect(pluginRunNeedsDocumentRender(registry)).toBe(true);
    expect(pluginRunNeedsDocumentRender(registry, new Set([bystander.id]))).toBe(false);
    expect(pluginRunNeedsDocumentRender(undefined)).toBe(false);
  });

  it('申请了的 owner 拿到组合根交来的同一个实例，没申请的拿不到', async () => {
    const seen = new Map<string, unknown>();
    await materializePluginRunContributions(registryRecording(seen), {
      ...BASE,
      documentRender: access,
    });

    expect(seen.get(asker.id)).toBe(access);
    expect(seen.has(bystander.id)).toBe(true);
    expect(seen.get(bystander.id)).toBeUndefined();
  });
});
