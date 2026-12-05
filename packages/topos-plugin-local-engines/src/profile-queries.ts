import { checkExternalProfile, type AgentAvailability } from './check.js';
import type { GrantLookup } from './node/program.js';
import type { AgentProfile, ProcessSupervisor } from './ports.js';

export interface ExternalProfileQueriesOptions {
  readonly profiles: () => Promise<readonly AgentProfile[]>;
  readonly supervisor: ProcessSupervisor;
  readonly environment: Readonly<Record<string, string>>;
  /** 授权失效后按「授权运行」口径重新查找程序用的输入；缺省用 `environment`。 */
  readonly lookup?: GrantLookup | undefined;
  readonly cwd: string;
  readonly record?: (
    availability: AgentAvailability,
    profile: AgentProfile,
  ) => Promise<AgentAvailability>;
}

/** 统一两个组合根的档案探测语义；是否持久化观测由调用方通过窄回调决定。 */
export function createExternalProfileQueries(options: ExternalProfileQueriesOptions) {
  const probe = (profile: AgentProfile) =>
    checkExternalProfile(
      profile,
      options.supervisor,
      options.environment,
      options.cwd,
      options.lookup ?? { environment: options.environment },
    );
  return {
    async check(id: string): Promise<AgentAvailability> {
      const profile = (await options.profiles()).find((item) => item.id === id);
      if (profile === undefined) {
        throw new Error('找不到指定的 Agent 运行时档案。');
      }
      const availability = await probe(profile);
      return options.record?.(availability, profile) ?? availability;
    },
    async list() {
      return Promise.all(
        (await options.profiles()).map(async (profile) => ({
          ...profile,
          availability: await probe(profile),
        })),
      );
    },
  };
}
