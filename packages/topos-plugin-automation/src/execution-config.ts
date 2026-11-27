import { AutomationError } from './errors.js';
export interface LocalScript {
  runtime: 'node' | 'sh';
  path: string;
  args: readonly string[];
  timeoutMs: number;
}
export interface AutomationExecution {
  kind: 'script';
  script: LocalScript;
}
export interface AutomationBinding {
  kind: 'new' | 'persistent' | 'existing';
  sessionId?: string;
}
function invalid(): never {
  throw new AutomationError(
    'AUTOMATION_TASK_INVALID',
    '脚本配置无效，请选择本机脚本、有限超时和明确参数后重试。',
  );
}
export function localScript(value: unknown): LocalScript {
  if (typeof value !== 'object' || value === null) {
    return invalid();
  }
  const p = value as Record<string, unknown>;
  if (
    !['node', 'sh'].includes(String(p.runtime)) ||
    typeof p.path !== 'string' ||
    !p.path ||
    p.path.startsWith('/') ||
    p.path.includes('\\') ||
    p.path.includes('\0') ||
    p.path.split('/').some((x) => ['.', '..', '.git'].includes(x)) ||
    !Array.isArray(p.args) ||
    p.args.length > 64 ||
    p.args.some((x) => typeof x !== 'string' || x.includes('\0')) ||
    JSON.stringify(p.args).length > 16384 ||
    !Number.isSafeInteger(p.timeoutMs) ||
    Number(p.timeoutMs) < 1 ||
    Number(p.timeoutMs) > 3600000
  ) {
    return invalid();
  }
  return {
    runtime: p.runtime as LocalScript['runtime'],
    path: p.path,
    args: p.args as string[],
    timeoutMs: Number(p.timeoutMs),
  };
}
export function executionFields(fields: Record<string, unknown>) {
  const execution = fields.execution as Record<string, unknown> | undefined;
  const binding = fields.binding as Record<string, unknown> | undefined;
  if (execution !== undefined && execution.kind !== 'script') {
    return invalid();
  }
  if (
    binding !== undefined &&
    (!['new', 'persistent', 'existing'].includes(String(binding.kind)) ||
      (binding.kind === 'existing' &&
        (typeof binding.sessionId !== 'string' || !binding.sessionId)))
  ) {
    return invalid();
  }
  return {
    ...(execution === undefined
      ? {}
      : { execution: { kind: 'script' as const, script: localScript(execution.script) } }),
    ...(fields.precheck === undefined ? {} : { precheck: localScript(fields.precheck) }),
    ...(binding === undefined
      ? {}
      : {
          binding: {
            kind: binding.kind as AutomationBinding['kind'],
            ...(typeof binding.sessionId === 'string' ? { sessionId: binding.sessionId } : {}),
          },
        }),
  };
}
