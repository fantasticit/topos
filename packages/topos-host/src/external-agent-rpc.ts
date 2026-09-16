import { externalScopeFor } from './external-agent-scope.js';
import {
  readExternalBinding,
  readExternalConfig,
  upsertExternalProfile,
  removeExternalProfile,
  recordExternalCheck,
  resumeExternalDelivery,
  updateContinuationPolicy,
  updateIncrementalContext,
  continuationPolicyOf,
  type ExternalSessionSelection,
} from '@topos/plugin-external-agent';
import type { ToposHost } from './host.js';
import { externalRuntimeFor } from './external-agent-runtime.js';
import { requiredString, optionalString } from './json-rpc.js';

export const EXTERNAL_AGENT_METHODS = [
  'external-agent.list',
  'external-agent.upsert',
  'external-agent.remove',
  'external-agent.check',
  'external-agent.tasks',
  'external-agent.inspect',
  'external-agent.logs',
  'external-agent.input',
  'external-agent.diff',
  'external-agent.merge',
  'external-agent.cancel',
  'external-agent.binding',
  'external-agent.read-conversation',
  'external-agent.resume-pending',
  'external-agent.handoffs-pause',
  'external-agent.context-policy',
  'external-agent.incremental-context',
  'external-agent.continuation-pause',
  'external-agent.monitor',
] as const;

export function externalSelectionOf(value: unknown): ExternalSessionSelection | undefined {
  if (value === undefined || value === 'topos') {
    return undefined;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('执行引擎配置无效。');
  }
  const raw = value as Record<string, unknown>;
  return { agent: requiredString(raw, 'agent'), project: requiredString(raw, 'project') };
}

export async function handleExternalAgent(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  if (
    [
      'external-agent.list',
      'external-agent.upsert',
      'external-agent.remove',
      'external-agent.context-policy',
      'external-agent.incremental-context',
    ].includes(method)
  ) {
    return catalogAction(host, method, params);
  }
  if (method === 'external-agent.binding') {
    return (
      (await readExternalBinding(
        host.process.docs,
        requiredString(params, 'sessionId'),
        externalScopeFor(
          host,
          requiredString(params, 'sessionId'),
          optionalString(params, 'workspaceId'),
        ),
      )) ?? null
    );
  }
  const runtime = externalRuntimeFor(host);
  await runtime.ready;
  if (method === 'external-agent.monitor') {
    return monitorSnapshot(host, runtime, params);
  }
  if (method === 'external-agent.check') {
    /*
     * **查完就记下来。**
     *
     * 「这个命令行程序在本机装没装、登没登录」是一件会过期的事实，但它**不是每次打开
     * 配置页都值得重新问一遍的事实**：一次检查要拉起 `--version`、`--help`，Codex 那一档
     * 还要起一个 `app-server` 走完 JSON-RPC 握手。三张卡各来一遍，用户每次进这一页都得
     * 等一串子进程。
     *
     * 所以记结论、连同 `checkedAt` 一起交给界面，由界面说清"这是什么时候看到的"，
     * 要不要重查交给用户。写在这里而不是 `runtime.check` 里：落盘是**宿主**的事，
     * 插件那一侧只负责得出结论。
     */
    const availability = await runtime.check(requiredString(params, 'id'));
    await recordExternalCheck(host.process.docs, availability);
    return availability;
  }
  const owner = requiredString(params, 'sessionId');
  const scope = externalScopeFor(host, owner, optionalString(params, 'workspaceId'));
  if (scope === undefined) {
    throw new Error('请先选择工作区。');
  }
  if (method === 'external-agent.tasks') {
    return runtime.manager.repository.list(owner, scope.workspaceId);
  }
  const id = requiredString(params, 'taskId');
  const task = await runtime.manager.repository.get(id, owner, scope.workspaceId);
  if (
    [
      'external-agent.resume-pending',
      'external-agent.read-conversation',
      'external-agent.handoffs-pause',
      'external-agent.continuation-pause',
    ].includes(method)
  ) {
    return deliveryAction(runtime, method, params, id, owner, scope.workspaceId);
  }
  if (method === 'external-agent.inspect') {
    return task;
  }
  if (method === 'external-agent.input') {
    const turn = task.turns?.find((item) => item.id === requiredString(params, 'instructionId'));
    if (!turn) {
      throw new Error('该轮次尚未记录交付内容。');
    }
    return runtime.manager.options.journal.text(turn.input);
  }
  if (method === 'external-agent.logs') {
    const after = typeof params.after === 'number' ? params.after : 0;
    return runtime.manager.options.journal.read(task, after);
  }
  if (method === 'external-agent.cancel') {
    return runtime.manager.cancel(id, owner, scope.workspaceId);
  }
  if (task.status === 'running' || task.status === 'queued') {
    throw new Error('请先停止执行或等待任务完成，再审阅差异。');
  }
  if (method === 'external-agent.diff') {
    return runtime.manager.options.workspace.diff(
      task.directory,
      optionalString(params, 'targetBranch'),
    );
  }
  if (method === 'external-agent.merge') {
    return runtime.manager.merge(
      id,
      owner,
      requiredString(params, 'fingerprint'),
      optionalString(params, 'targetBranch'),
      scope.workspaceId,
    );
  }
  throw new Error('不支持的外部任务操作。');
}

async function deliveryAction(
  runtime: ReturnType<typeof externalRuntimeFor>,
  method: string,
  params: Record<string, unknown>,
  id: string,
  owner: string,
  workspaceId: string,
) {
  if (method === 'external-agent.continuation-pause') {
    if (typeof params.paused !== 'boolean') {
      throw new Error('请指定是否暂停自动续接。');
    }
    return runtime.manager.repository.patch(id, { continuationPaused: params.paused });
  }
  if (method === 'external-agent.handoffs-pause') {
    if (typeof params.paused !== 'boolean') {
      throw new Error('请指定是否暂停自动交接。');
    }
    return runtime.setHandoffsPaused(id, owner, workspaceId, params.paused);
  }
  if (method === 'external-agent.resume-pending') {
    if (params.confirmed !== true) {
      throw new Error('请先核对执行结果，再确认继续尚未执行的指令。');
    }
    return resumeExternalDelivery(
      runtime.manager,
      id,
      owner,
      workspaceId,
      requiredString(params, 'instructionId'),
      async () => true,
    );
  }
  return runtime.readConversation(id, owner, workspaceId, {
    ...(typeof params.messageId === 'string' ? { id: params.messageId } : {}),
    ...(typeof params.afterSeq === 'number' ? { afterSeq: params.afterSeq } : {}),
    ...(typeof params.afterId === 'string' ? { afterId: params.afterId } : {}),
    ...(typeof params.offset === 'number' ? { offset: params.offset } : {}),
  });
}

async function catalogAction(host: ToposHost, method: string, params: Record<string, unknown>) {
  if (method === 'external-agent.list') {
    const config = await readExternalConfig(host.process.docs);
    return {
      ...config,
      continuation: continuationPolicyOf(config.continuation),
      incrementalContext: config.incrementalContext !== false,
    };
  }
  if (method === 'external-agent.upsert') {
    return upsertExternalProfile(host.process.docs, params.profile);
  }
  if (method === 'external-agent.context-policy') {
    return updateContinuationPolicy(host.process.docs, params.policy);
  }
  if (method === 'external-agent.incremental-context') {
    return updateIncrementalContext(host.process.docs, params.enabled);
  }
  return removeExternalProfile(host.process.docs, requiredString(params, 'id'));
}

async function monitorSnapshot(
  host: ToposHost,
  runtime: ReturnType<typeof externalRuntimeFor>,
  params: Record<string, unknown>,
) {
  const workspaceId = optionalString(params, 'workspaceId') ?? host.selectedWorkspaceId;
  if (!workspaceId) {
    throw new Error('请先选择工作区。');
  }
  const snapshot = await runtime.monitor.read(workspaceId, {
    ...(typeof params.after === 'number' ? { after: params.after } : {}),
    ...(typeof params.epoch === 'string' ? { epoch: params.epoch } : {}),
    ...(typeof params.cursor === 'string' ? { cursor: params.cursor } : {}),
    ...(typeof params.limit === 'number' ? { limit: params.limit } : {}),
  });
  const sessions = await host.listSessions(workspaceId);
  const titles = new Map(sessions.map((session) => [session.sessionId, session.title]));
  return {
    ...snapshot,
    items: snapshot.items.map((item) => ({
      ...item,
      ...(titles.get(item.ownerSessionId) ? { ownerTitle: titles.get(item.ownerSessionId) } : {}),
    })),
  };
}
