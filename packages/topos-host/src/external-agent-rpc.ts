import type { ExternalSessionSelection } from '@topos/plugin-external-agent';
import { requiredString } from './json-rpc.js';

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
