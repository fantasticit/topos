import { fail } from './validation.js';

/** 资源所有者在接口对齐后替换此窄适配点；缺席时绝不回落到共享数据。 */
export interface CompanionResourceAdapter {
  read(input: { companionId: string; workspaceId: string }): Promise<unknown>;
}
export interface CompanionResourceAdapters {
  memory?: CompanionResourceAdapter;
  automations?: CompanionResourceAdapter;
  skills?: CompanionResourceAdapter;
  imports?: CompanionResourceAdapter;
}
export async function resourceAvailability(
  adapters: CompanionResourceAdapters,
  input: { companionId: string; workspaceId: string },
) {
  const read = async (adapter?: CompanionResourceAdapter) =>
    adapter === undefined
      ? { available: false, reason: 'owner-contract-unavailable' }
      : { available: true, value: await adapter.read(input) };
  return {
    memory: await read(adapters.memory),
    automations: await read(adapters.automations),
    skills: await read(adapters.skills),
  };
}
export const localConnection = () =>
  ({
    mode: 'local-only',
    remoteAvailable: false,
    syncAvailable: false,
    reason: 'service-not-connected',
  }) as const;
export function unavailable(): never {
  return fail('CAPABILITY_UNAVAILABLE', '此能力尚未连接，本机已有对话仍可使用。');
}
