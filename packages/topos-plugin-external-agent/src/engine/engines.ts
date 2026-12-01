/**
 * **模型优先的整会话执行引擎**（清单 `declares.sessionEngines`，协议 1.13；额度 1.14）：本插件贡献的两款
 * 本机程序，以及它们与插件既有执行链（档案、档位、执行目录）之间的换算。
 *
 * 引擎显示名与清单里的 `sessionEngines[].title` 逐字相同（`package-manifest` 用例核对两处一致）；
 * 平台只认清单，插件内部用这份表拼合成档案与授权卡，不再让用户配置档案。
 */
import type { SessionEnginePermission } from '@topos/plugin-contract';

import type { AgentProfile, ExternalAccess, ExternalProvider } from '../ports.js';

/**
 * 引擎标识即清单 `sessionEngines[].id`，属于本插件的稳定标识。Claude Code 不用 `claude`：平台里
 * 本机文本客户端的既有用例出现过这个词（`platform-plugin-ownership` 门禁按清单稳定标识扫描），
 * 用带后缀的 `claude-cli` 与它区分；品牌图标种子仍是 `claude`。
 */
export type ExternalEngineId = 'codex' | 'claude-cli';

export interface ExternalEngine {
  readonly id: ExternalEngineId;
  /** 与清单 `sessionEngines[].title` 相同（N01 / N02）。 */
  readonly title: string;
  /** 清单 `brandIcons` 里已有的种子。 */
  readonly brandIcon: string;
  readonly provider: ExternalProvider;
  /** 进程能力里的可执行文件标识，也是启动时用的命令名。 */
  readonly command: string;
  /** 列模型的 control 方法，与清单 `sessionEngines[].models` 相同。 */
  readonly models: string;
  /**
   * 读来源额度的 control 方法，与清单 `sessionEngines[].quota` 相同（协议 1.14）：Claude Code（P2-10）
   * 与 Codex（P2-9）都声明；不声明即平台不来问。
   */
  readonly quota?: string;
  /** 模型行的来源分组：Codex → OpenAI，Claude Code → Anthropic（`design.md` §3.2）。 */
  readonly source: { readonly id: string; readonly title: string; readonly kind: string };
  /**
   * 静态档位上限，与清单 `sessionEngines[].permissionLevels` 相同。依据 `slices/p1-0.md` §1：
   * Claude Code 没有可强制的只读档（V05），所以不声明只读；Codex 四档的 `never` 组合待 12-03 实测。
   */
  readonly permissionLevels: readonly SessionEnginePermission[];
}

export const EXTERNAL_ENGINES: readonly ExternalEngine[] = Object.freeze([
  Object.freeze({
    id: 'codex',
    title: 'Codex',
    brandIcon: 'codex',
    provider: 'codex',
    command: 'codex',
    models: 'external-agent.engines.codex.models',
    quota: 'external-agent.engines.codex.quota',
    source: Object.freeze({ id: 'openai', title: 'OpenAI', kind: 'openai' }),
    permissionLevels: Object.freeze(['read-only', 'ask-outside', 'native-auto', 'full'] as const),
  }),
  Object.freeze({
    id: 'claude-cli',
    title: 'Claude Code',
    brandIcon: 'claude',
    provider: 'claude',
    command: 'claude',
    models: 'external-agent.engines.claude.models',
    quota: 'external-agent.engines.claude.quota',
    source: Object.freeze({ id: 'anthropic', title: 'Anthropic', kind: 'anthropic' }),
    permissionLevels: Object.freeze(['ask-outside', 'native-auto', 'full'] as const),
  }),
]);

export const EXTERNAL_ENGINE_MODEL_METHODS: readonly string[] = Object.freeze(
  EXTERNAL_ENGINES.map((engine) => engine.models),
);

export function externalEngineOf(engineId: string): ExternalEngine | undefined {
  return EXTERNAL_ENGINES.find((engine) => engine.id === engineId);
}

export function engineOfProvider(provider: ExternalProvider): ExternalEngine | undefined {
  return EXTERNAL_ENGINES.find((engine) => engine.provider === provider);
}

const PERMISSION_RANK: Readonly<Record<SessionEnginePermission, number>> = {
  'read-only': 0,
  'ask-outside': 1,
  'native-auto': 2,
  full: 3,
};

/** 档位放行范围的先后：越往后放行越多（与平台 `SESSION_ENGINE_PERMISSIONS` 同序）。 */
export function permissionRank(permission: SessionEnginePermission): number {
  return PERMISSION_RANK[permission];
}

/**
 * 模型行的不透明引用：`<引擎>:<模型标识>`。带上引擎前缀是为了两家同名模型的行不撞车；
 * 平台原样交回，只有本插件解析。
 */
export function engineModelRef(engineId: ExternalEngineId, model: string): string {
  return `${engineId}:${model}`;
}

export function modelOfRef(engine: ExternalEngine, ref: string): string | undefined {
  const prefix = `${engine.id}:`;
  const model = ref.startsWith(prefix) ? ref.slice(prefix.length) : '';
  return model.trim() === '' ? undefined : model;
}

/**
 * 四档 → 插件执行链的 {@link ExternalAccess}。**每一档都显式给出**：模型优先会话绝不落到
 * 「不给即最宽」那条旧缺省（`tasks.md` P1 第 5 条）。
 */
export function accessOfPermission(permission: SessionEnginePermission): ExternalAccess {
  switch (permission) {
    case 'read-only':
      return { level: 'read-only' };
    case 'ask-outside':
      return { level: 'workspace-write' };
    case 'native-auto':
      return { level: 'workspace-write', nativeReview: true };
    case 'full':
      return { level: 'full' };
  }
}

/** {@link accessOfPermission} 的反函数；授权卡按任务快照取档位，不再回读绑定。 */
export function permissionOfAccess(access: ExternalAccess | undefined): SessionEnginePermission {
  if (access === undefined || access.level === 'full') {
    return 'full';
  }
  if (access.level === 'read-only') {
    return 'read-only';
  }
  return access.nativeReview === true ? 'native-auto' : 'ask-outside';
}

/** 合成档案的标识前缀；只在插件内部流转，不出现在任何界面上。 */
const ENGINE_PROFILE_PREFIX = 'engine:';

/**
 * 模型优先会话不需要用户配置档案（`p1-plan.md` §2.2 第 3 条）：按引擎与模型合成一份，名字即引擎
 * 显示名，于是会话头、回复头像与授权卡显示的都是引擎身份。
 */
export function engineProfile(engine: ExternalEngine, model: string): AgentProfile {
  return {
    id: `${ENGINE_PROFILE_PREFIX}${engine.id}`,
    name: engine.title,
    provider: engine.provider,
    enabled: true,
    command: engine.command,
    model,
  };
}

export function isEngineProfile(profile: Pick<AgentProfile, 'id'>): boolean {
  return profile.id.startsWith(ENGINE_PROFILE_PREFIX);
}

/**
 * 按引擎取检查结论用的那份合成档案（P1-f）：结论与模型无关，只看程序，所以模型留空。标识与
 * {@link engineProfile} 相同，用户档案标识的文法（小写字母、数字、连字符）与它不相交。
 */
export function engineCheckProfile(engine: ExternalEngine): AgentProfile {
  return engineProfile(engine, '');
}

/** 合成档案对应的引擎；不是合成档案或引擎不认识即 `undefined`。 */
export function engineOfProfileId(id: string): ExternalEngine | undefined {
  return id.startsWith(ENGINE_PROFILE_PREFIX)
    ? externalEngineOf(id.slice(ENGINE_PROFILE_PREFIX.length))
    : undefined;
}

/** 可检查的全部档案：用户配置的档案，加上每款引擎的合成档案。 */
export function checkableProfiles(profiles: readonly AgentProfile[]): readonly AgentProfile[] {
  return [...profiles, ...EXTERNAL_ENGINES.map(engineCheckProfile)];
}
