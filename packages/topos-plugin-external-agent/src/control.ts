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
import { readExternalBinding } from './session-binding.js';

export const EXTERNAL_AGENT_CONTROL_METHODS = [
  'external-agent.list',
  'external-agent.upsert',
  'external-agent.remove',
  'external-agent.context-policy',
  'external-agent.incremental-context',
  'external-agent.binding',
  'external-agent.mentions.list',
] as const;

/** 明确不可用的几种观测（与档案页同一套说法）；未检查或认证未知仍可选。 */
const UNAVAILABLE: Readonly<Record<string, string>> = {
  incompatible: '需更新',
  'not-installed': '未安装',
  'not-authenticated': '需登录',
};

/**
 * 已启用的本机运行时档案列表：条目只交名字、产品种子与一句状态，明确不可用的写在说明里。
 *
 * 它曾是输入框 `@` 的候选来源；`@` 派发入口已删（D01），清单不再把它登记为候选来源，但同伴
 * 插件仍经 `peers` 调它挑选执行者（例如代码托管连接器的修复任务），所以方法保留、名字不改。
 */
async function mentionCandidates(docs: Parameters<typeof readExternalConfig>[0]) {
  const config = await readExternalConfig(docs);
  return {
    items: config.profiles
      .filter((profile) => profile.enabled)
      .map((profile) => {
        const state = config.checks.find((check) => check.profileId === profile.id)?.state;
        const reason = state === undefined ? undefined : UNAVAILABLE[state];
        return {
          id: profile.id,
          label: profile.name,
          product: profile.provider,
          ...(reason === undefined ? {} : { detail: reason }),
        };
      }),
  };
}

function docsOf(context: PluginControlContext) {
  if (context.runtime === undefined) {
    throw new Error('当前宿主没有提供插件配置存储，无法管理外部 Agent。');
  }
  return context.runtime.docs;
}

async function externalBinding(
  context: PluginControlContext,
  params: Record<string, unknown>,
): Promise<unknown> {
  if (context.userId === undefined) {
    throw new Error('当前宿主没有提供用户作用域，无法读取外部 Agent 会话绑定。');
  }
  const sessionId = requiredString(params, 'sessionId');
  const workspaceId =
    params.workspaceId === undefined ? context.workspaceId : requiredString(params, 'workspaceId');
  if (workspaceId === undefined) {
    return null;
  }
  return (
    (await readExternalBinding(docsOf(context), sessionId, {
      userId: context.userId,
      workspaceId,
    })) ?? null
  );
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
  if (method === 'external-agent.incremental-context') {
    return updateIncrementalContext(docs, params.enabled);
  }
  if (method === 'external-agent.binding') {
    return externalBinding(context, params);
  }
  if (method === 'external-agent.mentions.list') {
    return mentionCandidates(docs);
  }
  throw new Error('不支持的外部 Agent 插件操作。');
}

export const externalAgentControl = controlContribution(
  EXTERNAL_AGENT_CONTROL_METHODS,
  handleExternalAgentControl,
);
