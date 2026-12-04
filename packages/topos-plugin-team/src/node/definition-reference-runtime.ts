import type { WorkspaceContext } from '@topos/core';
import {
  idleBackgroundLifecycle,
  backgroundServiceContribution,
  type PluginDiagnosticContribution,
} from '@topos/plugin-node-api';
import { readDefinitionReferences } from './definition-reference-store.js';

/** 每代用户服务只消费定义中保存的快照，不反向依赖来源插件。 */
export function createDefinitionReferenceRuntime() {
  const users = new Map<string, { controller: AbortController }>();
  const background = backgroundServiceContribution((context) => {
    if (context.userId === undefined) {
      throw new Error('无法启动协作资料服务：缺少当前用户。');
    }
    const userId = context.userId;
    const entry = { controller: new AbortController() };
    users.set(userId, entry);
    return {
      lifecycle: idleBackgroundLifecycle,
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
    if (entry === undefined) {
      throw new Error('引用来源当前不可用，请启用来源能力后重试，或在智能体配置中移除引用。');
    }
    const snapshots: string[] = [];
    for (const reference of references) {
      entry.controller.signal.throwIfAborted();
      const resolved = reference.snapshot;
      if (resolved === undefined || resolved.digest !== reference.digest) {
        throw new Error('引用缺少固定内容快照，请在智能体配置中移除后重新添加引用。');
      }
      snapshots.push(
        `来源：${reference.displayName}\n内容摘要：${reference.digest}\n\n${resolved.body}`,
      );
    }
    entry.controller.signal.throwIfAborted();
    // 人格正文随后进入既有系统提示封存链，不另拼未记录的模型请求。
    return `${body}\n\n## 引用指引\n\n${snapshots.join('\n\n')}`;
  };
  const diagnostic: PluginDiagnosticContribution = {
    title: '协作资料服务',
    offline: true,
    probe(context) {
      const available = users.has(context.userId);
      return {
        title: '协作资料服务',
        status: available ? 'ok' : 'warning',
        detail: available
          ? '协作资料服务可用。'
          : '协作资料服务尚未启动，请重新启用相关能力后重试。',
      };
    },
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
