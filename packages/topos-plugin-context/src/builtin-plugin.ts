import type {
  KernelPluginDefinition,
  KernelPluginRegistry,
  PluginRuntimeContext,
  PluginRuntimePatch,
} from '@topos/core';

import { contextPromptDir } from './index.js';
import { blobReadToolExtension, CONTEXT_PLUGIN_ID, registerContext } from './register.js';
import { CONTEXT_CONFIG_KEY, CONTEXT_PROMPT_FLAG, spillConfigOf } from './runtime.js';
import { contextPolicyOf, contextWindowFromEnvironment } from './runtime-policy.js';
import { COMPACTION_SUMMARY_EVENT } from './events.js';
import { contextUsage } from './usage.js';
import { CONTEXT_EVENT_PRESENTATION } from './event-presentation.js';

async function runtimePatch({
  services,
  config,
}: PluginRuntimeContext): Promise<PluginRuntimePatch> {
  const tools = [blobReadToolExtension(spillConfigOf(config))];
  if (services.hostKind === undefined) {
    return { toolExtensions: tools, promptFlags: { [CONTEXT_PROMPT_FLAG]: false } };
  }
  const doc = await services.modelProfiles?.();
  const profileId = config.modelProfileId ?? doc?.currentId;
  const profile = doc?.profiles.find((one) => one.id === profileId);
  const own = services.configuration?.(CONTEXT_CONFIG_KEY);
  const declared =
    own?.contextWindow ??
    (services.hostKind === 'cli'
      ? contextWindowFromEnvironment(services.configuration?.('environment') ?? {})
      : profile?.contextWindow);
  const lifecycleId = services.lifecycleId;
  if (lifecycleId === undefined) {
    throw new Error('上下文插件缺少运行时实例标识，无法安全协调历史压缩。');
  }
  const context = contextPolicyOf({
    hostKind: services.hostKind,
    lifecycleId,
    contextWindow: typeof declared === 'number' ? declared : undefined,
    autoCompact: own?.autoCompact ?? services.configuration?.('desktop')?.autoCompact,
  });
  return {
    toolExtensions: tools,
    ...(context === undefined ? {} : { extensions: { [CONTEXT_CONFIG_KEY]: context } }),
    promptFlags: { [CONTEXT_PROMPT_FLAG]: context?.mode === 'auto' },
  };
}

/** 上下文的注册、运行策略与提示词作为一个可卸载的 owner 闭环。 */
export const CONTEXT_BUILTIN_PLUGIN: KernelPluginDefinition<KernelPluginRegistry> = {
  manifest: {
    id: CONTEXT_PLUGIN_ID,
    version: '0.0.1',
    entry: 'dist/plugin-entry.js',
    registers: {
      tools: ['blob_read'],
      events: [COMPACTION_SUMMARY_EVENT],
      interceptors: [
        { id: 'spill', order: 120, phase: 'preparation' },
        { id: 'context-compaction', order: 125, phase: 'preparation' },
        { id: 'context-pressure', order: 160, phase: 'preparation' },
      ],
      experts: [],
      ui: ['dist/ui/bundle.js'],
      prompts: [{ id: 'topos_plugin_context.main', order: 70, when: 'compaction' }],
      commands: [],
      capabilities: ['context'],
      control: ['usage'],
      runtime: ['context.runtime'],
      presentations: [CONTEXT_EVENT_PRESENTATION.id],
    },
  },
  activate(registry): void {
    registry.addEventPresentation(CONTEXT_EVENT_PRESENTATION);
    registry.addControlMethod({
      name: 'usage',
      run: (context, params) => {
        if (typeof params.workspaceId !== 'string' || typeof params.sessionId !== 'string') {
          throw new TypeError('读取上下文用量需要工作区与会话标识。');
        }
        return contextUsage(context, {
          workspaceId: params.workspaceId,
          sessionId: params.sessionId,
        });
      },
    });
    registry.addCapability({
      id: 'context',
      environment: [
        {
          key: 'TOPOS_MODEL_CONTEXT_WINDOW',
          description: '模型上下文窗口大小（token）；未配置时不显示用量百分比。',
          notes: ['请填写模型实际支持的上下文窗口；系统不猜测窗口大小，以免显示误导性的用量比例。'],
        },
      ],
      label: '上下文',
      description: '管理工具输出转存、上下文压力提醒与历史压缩。',
      requires: [],
      pinned:
        '超长内容的转存与回读依赖此项，停用后较大的工具输出可能占满上下文。自动压缩由独立设置控制。',
    });
    registerContext(registry);
    registry.addPromptDirectory(contextPromptDir());
    registry.addRuntimeContext({ id: 'context.runtime', contribute: runtimePatch });
  },
};
