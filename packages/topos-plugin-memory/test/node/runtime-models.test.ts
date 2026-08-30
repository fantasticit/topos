import { describe, expect, it } from 'vitest';
import { memoryModelPorts } from '@/node/runtime-models';
import { MEMORY_EMBEDDING_MODEL_SLOT, MEMORY_ORGANIZER_MODEL_SLOT } from '@/model-slots';

describe('记忆辅助模型策略归属插件', () => {
  it('独立选择双绑定，整理开关兼容旧设置但以插件配置优先', async () => {
    const doc = {
      currentId: 'main',
      profiles: [
        {
          id: 'main',
          displayName: '主模型',
          baseUrl: 'http://127.0.0.1:8000',
          model: 'main-model',
          fillUsage: [],
          contextWindow: 80000,
        },
        {
          id: 'aux',
          displayName: '辅助模型',
          baseUrl: 'http://127.0.0.1:8001',
          model: 'aux-model',
          fillUsage: [],
        },
      ],
      secrets: { aux: 'key' },
      bindings: {
        [MEMORY_EMBEDDING_MODEL_SLOT.key]: 'aux',
        [MEMORY_ORGANIZER_MODEL_SLOT.key]: 'aux',
      },
    };
    const transport = () => ({
      id: 'fake',
      invoke: async function* () {},
      embed: async () => [[1]],
      completePrompt: async () => '[]',
    });
    const services = {
      modelProfiles: () => doc,
      auxiliaryModelTransport: transport,
      configuration: (name: string) => (name === 'desktop' ? { memoryProposals: true } : undefined),
      daemonHealth: () => ({
        state: 'running' as const,
        reason: 'healthy' as const,
        supervision: 'platform' as const,
        lastScheduledEpochMs: 1,
        pid: 1,
      }),
    };
    const enabled = await memoryModelPorts(services, {
      modelName: 'main-model',
      deploymentMode: 'workspace-write',
      requiredEnforcement: 'full',
    });
    expect(enabled.embedding).toBeDefined();
    expect(enabled.organizer).toBeDefined();
    expect(enabled.contextWindowTokens).toBe(80000);
    const disabled = await memoryModelPorts(
      { ...services, configuration: () => ({ memoryProposals: false }) },
      { modelName: 'main-model', deploymentMode: 'workspace-write', requiredEnforcement: 'full' },
    );
    expect(disabled.embedding).toBeDefined();
    expect(disabled.organizer).toBeUndefined();
  });
});
