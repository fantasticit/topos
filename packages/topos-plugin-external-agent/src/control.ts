import { requiredString } from '@topos/core/plugin-control';
import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';

import { continuationPolicyOf } from './continuation-policy.js';
import {
  readExternalConfig,
  removeExternalProfile,
  updateContinuationPolicy,
  updateIncrementalContext,
  upsertExternalProfile,
} from './config.js';

export const EXTERNAL_AGENT_CONTROL_METHODS = [
  'external-agent.list',
  'external-agent.upsert',
  'external-agent.remove',
  'external-agent.context-policy',
  'external-agent.incremental-context',
] as const;

function docsOf(context: PluginControlContext) {
  if (context.runtime === undefined) {
    throw new Error('当前宿主没有提供插件配置存储，无法管理外部 Agent。');
  }
  return context.runtime.docs;
}

async function handleExternalAgentControl(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const docs = docsOf(context);
  if (method === 'external-agent.list') {
    const config = await readExternalConfig(docs);
    return {
      ...config,
      continuation: continuationPolicyOf(config.continuation),
      incrementalContext: config.incrementalContext !== false,
    };
  }
  if (method === 'external-agent.upsert') {
    return upsertExternalProfile(docs, params.profile);
  }
  if (method === 'external-agent.remove') {
    return removeExternalProfile(docs, requiredString(params, 'id'));
  }
  if (method === 'external-agent.context-policy') {
    return updateContinuationPolicy(docs, params.policy);
  }
  return updateIncrementalContext(docs, params.enabled);
}

export const externalAgentControl = controlContribution(
  EXTERNAL_AGENT_CONTROL_METHODS,
  handleExternalAgentControl,
);
