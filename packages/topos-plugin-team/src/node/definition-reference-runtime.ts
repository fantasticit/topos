import type { WorkspaceContext } from '@topos/core';
import {
  backgroundServiceContribution,
  type PluginPeerAccess,
  type PluginSafeDiagnosticContribution,
} from '@topos/plugin-node-api';
import type { ResolvedDefinitionSkill } from '../definition-reference.js';
import { readDefinitionReferences } from './definition-reference-store.js';

/** 每代独占的用户服务只持有平台签发的 peer，不缓存来源内容。 */
export function createDefinitionReferenceRuntime() {
  const users = new Map<
    string,
    { peers: PluginPeerAccess | undefined; controller: AbortController }
  >();
  const background = backgroundServiceContribution((context) => {
    if (context.userId === undefined) {
      throw new Error('无法启动引用服务：缺少当前用户。');
    }
    const userId = context.userId;
    const entry = { peers: context.peers, controller: new AbortController() };
    users.set(userId, entry);
    return {
      close() {
        entry.controller.abort();
        if (users.get(userId) === entry) {
          users.delete(userId);
        }
      },
    };
  });
  const instructions = async (
    workspace: WorkspaceContext,
    id: string,
    body: string,
  ): Promise<string> => {
    const { references } = await readDefinitionReferences(workspace, id);
    if (references.length === 0) {
      return body;
    }
    const entry = users.get(workspace.userId);
    if (entry?.peers === undefined) {
      throw new Error('引用来源当前不可用，请启用来源能力后重试，或在智能体配置中移除引用。');
    }
    const snapshots: string[] = [];
    for (const reference of references) {
      entry.controller.signal.throwIfAborted();
      const resolved = await entry.peers.call<ResolvedDefinitionSkill>(
        reference.providerId,
        'skill.reference.resolve',
        {
          sourceId: reference.sourceId,
          digest: reference.digest,
        },
        { signal: entry.controller.signal },
      );
      if (resolved === null || typeof resolved !== 'object') {
        throw new Error('引用来源未返回有效内容，请检查来源能力后重试。');
      }
      if (resolved.digest !== reference.digest || typeof resolved.body !== 'string') {
        throw new Error('引用来源版本不一致，请重新核对引用后重试。');
      }
      if (Buffer.byteLength(resolved.body) > 1_048_576) {
        throw new Error('引用内容超过读取上限，请移除该引用后重试。');
      }
      snapshots.push(
        `来源：${reference.displayName}\n内容摘要：${reference.digest}\n\n${resolved.body}`,
      );
    }
    entry.controller.signal.throwIfAborted();
    // 人格正文随后进入既有系统提示封存链，不另拼未记录的模型请求。
    return `${body}\n\n## 引用指引\n\n${snapshots.join('\n\n')}`;
  };
  const diagnostic: PluginSafeDiagnosticContribution = {
    title: '引用服务',
    offline: true,
    async collect(context) {
      context.signal.throwIfAborted();
      const available = users.has(context.userId);
      return [
        {
          at: null,
          level: available ? 'info' : 'warning',
          code: available ? 'summary' : 'unavailable',
          fields: { count: Number(available) },
        },
      ];
    },
  };
  return { background, instructions, diagnostic };
}
