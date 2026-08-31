import { parseGenUiDocument, walkGenUiNodes } from './schema.js';
import { validSlider } from './schema-invariants.js';
import type { GenUiDocument, GenUiNode, GenUiValue } from './types.js';

export interface GenUiHostFacts {
  capabilityEnabled(id: string): Promise<boolean>;
  readSessionLog(workspaceId: string, sessionId: string): Promise<readonly unknown[]>;
  agentHost: {
    submitToSession(
      workspaceId: string,
      sessionId: string,
      text: string,
      mode: 'read-only',
    ): Promise<unknown>;
  };
}

export function requiredId(params: Readonly<Record<string, unknown>>, key: string): string {
  const value = params[key];
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value)) {
    throw new Error('缺少有效的工作区或会话。请返回对话后重新提交。');
  }
  return value;
}

function inputValueValid(node: GenUiNode, value: unknown): value is GenUiValue {
  switch (node.type) {
    case 'input':
    case 'textarea':
      return typeof value === 'string' && value.length <= 4096;
    case 'select':
      return typeof value === 'string' && node.options.includes(value);
    case 'checkbox':
    case 'switch':
      return typeof value === 'boolean';
    case 'slider':
      return typeof value === 'number' && Number.isFinite(value) && validSlider({ ...node, value });
    default:
      return false;
  }
}

function valuesOf(document: GenUiDocument, action: unknown, values: unknown) {
  const nodes = [...walkGenUiNodes(document.items)];
  if (
    typeof action !== 'string' ||
    !nodes.some((node) => node.type === 'button' && node.action === action)
  ) {
    throw new Error('提交动作不属于当前界面。请重新生成界面后重试。');
  }
  if (typeof values !== 'object' || values === null || Array.isArray(values)) {
    throw new Error('表单值格式无效。请检查输入后重试。');
  }
  const entries = Object.entries(values);
  if (entries.length > 200 || JSON.stringify(values).length > 65_536) {
    throw new Error('表单内容超出限制。请减少输入后重试。');
  }
  for (const [key, value] of entries) {
    const node = nodes.find((item) => 'id' in item && item.id === key);
    if (node === undefined || !inputValueValid(node, value)) {
      throw new Error('表单包含未知字段或无效值。请检查输入后重试。');
    }
  }
  return Object.fromEntries(entries) as Record<string, GenUiValue>;
}

export async function submitGenUiAction(
  facts: GenUiHostFacts,
  params: Readonly<Record<string, unknown>>,
): Promise<{ accepted: true }> {
  const workspaceId = requiredId(params, 'workspaceId');
  const sessionId = requiredId(params, 'sessionId');
  const document = parseGenUiDocument(params.document);
  const values = valuesOf(document, params.action, params.values);
  if (!(await facts.capabilityEnabled('genui'))) {
    throw new Error('生成式界面插件已停用。请在插件设置中启用后重试。');
  }
  const records = await facts.readSessionLog(workspaceId, sessionId);
  if (records.length === 0) {
    throw new Error('未找到原会话。请返回已有对话后重试。');
  }
  if (!(await facts.capabilityEnabled('genui'))) {
    throw new Error('生成式界面插件已停用。请在插件设置中启用后重试。');
  }
  await facts.agentHost.submitToSession(
    workspaceId,
    sessionId,
    JSON.stringify({ kind: 'genui.action', action: params.action, values }),
    'read-only',
  );
  return { accepted: true };
}

export function hostFactsOf(value: unknown): GenUiHostFacts {
  const facts = value as Partial<GenUiHostFacts> | undefined;
  if (
    typeof facts?.capabilityEnabled !== 'function' ||
    typeof facts.readSessionLog !== 'function' ||
    typeof facts.agentHost?.submitToSession !== 'function'
  ) {
    throw new Error('当前宿主不支持界面提交。请使用桌面端打开原会话后重试。');
  }
  return facts as GenUiHostFacts;
}
