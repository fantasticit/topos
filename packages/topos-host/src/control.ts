import type { ApprovalDecision, InputOutcome } from '@topos/core';

import {
  expertPath,
  listNamedDirs,
  listNamedFiles,
  readAsset,
  skillPath,
  workflowPath,
  writeExpert,
  writeSkill,
  writeWorkflow,
} from './assets.js';
import { HostError, isHostError } from './errors.js';
import type { ToposHost } from './host.js';
import {
  asRecord,
  optionalString,
  parseJsonRpc,
  requiredString,
  rpcFailure,
  rpcSuccess,
} from './json-rpc.js';
import {
  explainArtifact,
  retrieveArtifact,
  retrieveHasUrlField,
  searchLibrary,
} from './library-rpc.js';
import { auditPluginText, readEnabledSet, shouldLaunch, writeEnabledSet } from './plugin-state.js';
import { handleTeam } from './team-rpc.js';
import type { JsonRpcRequest, JsonRpcResponse, ModelProfile, SandboxOption } from './types.js';
import { SANDBOX_OPTIONS } from './types.js';

export async function dispatchControl(host: ToposHost, raw: unknown): Promise<JsonRpcResponse> {
  let request: JsonRpcRequest;
  try {
    request = parseJsonRpc(raw);
  } catch (error) {
    return failure(null, error);
  }
  try {
    const result = await handle(host, request.method, request.params);
    return rpcSuccess(request.id, result);
  } catch (error) {
    return failure(request.id, error);
  }
}

type MethodHandler = (
  host: ToposHost,
  params: Record<string, unknown>,
) => Promise<unknown> | unknown;

const METHODS: Record<string, MethodHandler> = {
  'workspace.list': (host) => host.listWorkspaces(),
  'workspace.create': createWorkspaceFrom,
  'workspace.select': selectWorkspaceFrom,
  // 桌面端自己的那点状态。与命令行的配置对称，**谁也不读谁的**。
  'desktop.settings': (host) => host.desktopSettings(),
  'desktop.remember-workspace': (host, params) =>
    host.rememberWorkspace(requiredString(params, 'workspaceId')),
  // **内存里活着的 + 盘上留下的**：只报前者，客户端一重启就看不到昨天的对话了。
  'session.list': (host, params) => host.listSessions(optionalString(params, 'workspaceId')),
  'session.create': (host, params) =>
    host.createSession(optionalString(params, 'sessionId'), optionalString(params, 'workspaceId')),
  'session.archive': archiveSessionFrom,
  'session.submit': submitFrom,
  'session.interrupt': interruptFrom,
  'session.answer': answerFrom,
  'model.list': (host) => host.listModels(),
  'model.upsert': (host, params) =>
    host.upsertModel(profileOf(params), optionalString(params, 'apiKey')),
  'model.select': (host, params) => host.selectModel(requiredString(params, 'profileId')),
  'host.shutdown': (host) => {
    host.dispose();
    return { ok: true };
  },
  ...bindMethods(
    [
      'skill.list',
      'skill.read',
      'skill.write',
      'expert.list',
      'expert.read',
      'expert.write',
      'workflow.list',
      'workflow.read',
      'workflow.write',
    ],
    handleAsset,
  ),
  ...bindMethods(['library.search', 'library.explain', 'library.retrieve'], handleLibrary),
  ...bindMethods(['plugin.list', 'plugin.audit', 'plugin.enable', 'plugin.disable'], handlePlugin),
  ...bindMethods(['team.list', 'team.blackboard.read'], handleTeam),
};

function bindMethods(
  names: readonly string[],
  run: (host: ToposHost, method: string, params: Record<string, unknown>) => Promise<unknown>,
): Record<string, MethodHandler> {
  return Object.fromEntries(
    names.map((method) => [method, (host, params) => run(host, method, params)]),
  );
}

async function handle(host: ToposHost, method: string, rawParams: unknown): Promise<unknown> {
  const params = rawParams === undefined ? {} : asRecord(rawParams, 'params');
  const run = METHODS[method];
  if (run === undefined) {
    throw new HostError('UNKNOWN_METHOD', `未知方法 ${method}`, { rpcCode: -32601 });
  }
  return run(host, params);
}

function createWorkspaceFrom(
  host: ToposHost,
  params: Record<string, unknown>,
): Promise<{ id: string; name: string }> {
  const workspaceId = requiredString(params, 'workspaceId');
  const name = optionalString(params, 'name');
  return name === undefined
    ? host.createWorkspace(workspaceId)
    : host.createWorkspace(workspaceId, name);
}

function selectWorkspaceFrom(
  host: ToposHost,
  params: Record<string, unknown>,
): { workspaceId: string } {
  const seqBefore = snapshotSeq(host);
  const result = host.selectWorkspace(requiredString(params, 'workspaceId'));
  assertSeqUntouched(host, seqBefore);
  return result;
}

async function archiveSessionFrom(
  host: ToposHost,
  params: Record<string, unknown>,
): Promise<{ archived: true }> {
  await host.archiveSession(requiredString(params, 'sessionId'));
  return { archived: true };
}

function submitFrom(host: ToposHost, params: Record<string, unknown>): Promise<unknown> {
  return host.submit(
    requiredString(params, 'sessionId'),
    requiredString(params, 'text'),
    sandboxOf(params),
  );
}

function interruptFrom(host: ToposHost, params: Record<string, unknown>): { ok: true } {
  return host.interruptSession(requiredString(params, 'sessionId'));
}

function requestIdOf(params: Record<string, unknown>): string {
  return optionalString(params, 'requestId') ?? requiredString(params, 'approvalId');
}

async function answerFrom(
  host: ToposHost,
  params: Record<string, unknown>,
): Promise<{ ok: boolean }> {
  const sessionId = requiredString(params, 'sessionId');
  const id = requestIdOf(params);
  const pending = host.requests.get(id);
  if (pending === undefined || pending.sessionId !== sessionId) {
    // 槽不在也要先校验决策词：`unavailable` 必须走 error，不能变成 ok: false。
    validateAnswerFields(params);
    return { ok: false };
  }
  if (pending.request.type === 'permission') {
    return {
      ok: host.answerRequest(sessionId, id, { type: 'permission', decision: decisionOf(params) }),
    };
  }
  const outcome = optionalString(params, 'outcome');
  if (outcome === undefined) {
    return { ok: false };
  }
  const value = optionalString(params, 'value');
  const choiceId = optionalString(params, 'choiceId');
  return {
    ok: host.answerRequest(sessionId, id, {
      type: 'input',
      outcome: inputOutcomeOf(params),
      ...(value === undefined ? {} : { value }),
      ...(choiceId === undefined ? {} : { choiceId }),
    }),
  };
}

function validateAnswerFields(params: Record<string, unknown>): void {
  if (optionalString(params, 'outcome') !== undefined) {
    inputOutcomeOf(params);
    return;
  }
  decisionOf(params);
}

function snapshotSeq(host: ToposHost): Map<string, number> {
  return new Map(
    host.sessions.list().map((session) => [session.sessionId, host.currentSeq(session.sessionId)]),
  );
}

function assertSeqUntouched(host: ToposHost, before: Map<string, number>): void {
  for (const [sessionId, seq] of before) {
    if (host.currentSeq(sessionId) !== seq) {
      throw new HostError('SEQ_MUTATED', '控制面写操作不得改动 agent seq。');
    }
  }
}

function sandboxOf(params: Record<string, unknown>): SandboxOption {
  const value = optionalString(params, 'sandboxMode') ?? 'workspace-write';
  if (!(SANDBOX_OPTIONS as readonly string[]).includes(value)) {
    throw new HostError('INVALID_PARAMS', 'sandboxMode 只能是 read-only 或 workspace-write。', {
      rpcCode: -32602,
    });
  }
  return value as SandboxOption;
}

function decisionOf(
  params: Record<string, unknown>,
): Extract<ApprovalDecision, 'allowed-once' | 'rejected' | 'cancelled'> {
  const value = requiredString(params, 'decision');
  if (value !== 'allowed-once' && value !== 'rejected' && value !== 'cancelled') {
    throw new HostError('INVALID_PARAMS', 'decision 非法。', { rpcCode: -32602 });
  }
  return value;
}

function inputOutcomeOf(
  params: Record<string, unknown>,
): Extract<InputOutcome, 'answered' | 'cancelled'> {
  const value = requiredString(params, 'outcome');
  if (value !== 'answered' && value !== 'cancelled') {
    throw new HostError('INVALID_PARAMS', 'outcome 非法。', { rpcCode: -32602 });
  }
  return value;
}

function profileOf(params: Record<string, unknown>): ModelProfile {
  const fill = params.fillUsage;
  return {
    id: requiredString(params, 'id'),
    displayName: requiredString(params, 'displayName'),
    baseUrl: requiredString(params, 'baseUrl'),
    model: requiredString(params, 'model'),
    fillUsage: Array.isArray(fill)
      ? fill.filter((item): item is string => typeof item === 'string')
      : [],
    ...(typeof params.contextWindow === 'number' ? { contextWindow: params.contextWindow } : {}),
    ...(params.usageScope === 'cache-included' || params.usageScope === 'cache-excluded'
      ? { usageScope: params.usageScope }
      : {}),
  };
}

async function handleAsset(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const workspace = await host.workspaceOf(
    optionalString(params, 'workspaceId') ?? host.selectedWorkspaceId ?? failWorkspace(),
  );
  const paths = workspace.scope.paths;
  const [kind, action] = method.split('.') as [string, string];
  if (action === 'list') {
    if (kind === 'skill') {
      return listNamedDirs(host.process.docs, paths.skills, 'SKILL.md');
    }
    if (kind === 'workflow') {
      return listNamedDirs(host.process.docs, paths.workflows, 'WORKFLOW.md');
    }
    return listNamedFiles(host.process.docs, paths.experts, '.json');
  }
  const name = requiredString(params, 'name');
  if (action === 'read') {
    let file = workflowPath(paths, name);
    if (kind === 'skill') {
      file = skillPath(paths, name);
    } else if (kind === 'expert') {
      file = expertPath(paths, name);
    }
    return { name, body: await readAsset(host.process.docs, file) };
  }
  const body = requiredString(params, 'body');
  if (kind === 'skill') {
    await writeSkill(host.process.docs, paths, name, body);
  } else if (kind === 'expert') {
    await writeExpert(host.process.docs, paths, name, body);
  } else {
    await writeWorkflow(host.process.docs, paths, name, body);
  }
  return { name };
}

async function handleLibrary(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const workspace = await host.workspaceOf(
    optionalString(params, 'workspaceId') ?? host.selectedWorkspaceId ?? failWorkspace(),
  );
  if (method === 'library.search') {
    return searchLibrary(workspace.artifacts);
  }
  const id = requiredString(params, 'id');
  if (method === 'library.explain') {
    return explainArtifact(workspace.artifacts, id);
  }
  const payload = await retrieveArtifact(workspace.artifacts, id);
  if (retrieveHasUrlField(payload)) {
    throw new HostError('CONTRACT', '取回契约不得含 URL 字段。');
  }
  return payload;
}

async function handlePlugin(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const docs = host.process.docs;
  const pluginId = optionalString(params, 'id');
  if (method === 'plugin.list') {
    const enabled = await readEnabledSet(docs);
    const keys = await docs.list(host.process.layout.pluginsDir);
    const ids = [...new Set(keys.map((key) => pluginIdFromKey(key)))];
    return Promise.all(
      ids
        .filter((id) => id !== '')
        .map(async (id) => {
          const enabledNow = enabled.has(id);
          try {
            const text = await docs.read(`${host.process.layout.plugin(id)}/package.json`);
            const audit = text === null ? undefined : await auditPluginText(text);
            return { id, enabled: enabledNow, audit };
          } catch (error) {
            return {
              id,
              enabled: false,
              error: error instanceof Error ? error.message : String(error),
            };
          }
        }),
    );
  }
  if (pluginId === undefined) {
    throw new HostError('INVALID_PARAMS', 'id 必须是非空字符串。', { rpcCode: -32602 });
  }
  const file = `${host.process.layout.plugin(pluginId)}/package.json`;
  const text = await docs.read(file);
  if (text === null) {
    throw new HostError('PLUGIN_NOT_FOUND', `插件 ${pluginId} 不存在。`);
  }
  const audit = await auditPluginText(text);
  if (method === 'plugin.audit') {
    return audit;
  }
  const enabled = new Set(await readEnabledSet(docs));
  if (method === 'plugin.enable') {
    enabled.add(pluginId);
  } else {
    enabled.delete(pluginId);
  }
  await writeEnabledSet(docs, enabled);
  return { id: pluginId, enabled: shouldLaunch(enabled, pluginId) };
}

function pluginIdFromKey(key: string): string {
  const parts = key.replaceAll('\\', '/').split('/');
  if (parts[parts.length - 1] !== 'package.json') {
    return '';
  }
  const at = parts.indexOf('plugins');
  const rest = at === -1 ? parts.slice(0, -1) : parts.slice(at + 1, -1);
  if (rest[0]?.startsWith('@') && rest.length >= 2) {
    return `${rest[0]}/${rest[1]}`;
  }
  return rest[0] ?? '';
}

function failWorkspace(): never {
  throw new HostError('NO_WORKSPACE', '没有选中的工作区。');
}

function failure(id: string | number | null, error: unknown): JsonRpcResponse {
  if (isHostError(error)) {
    return rpcFailure(id, error.rpcCode, error.message, { code: error.code });
  }
  const message = error instanceof Error ? error.message : String(error);
  return rpcFailure(id, -32000, message);
}
