/**
 * 只声明稳定标识的几种会话级贡献（会话输入认领、会话上下文、召唤目录）：清单只校验它们是数组，
 * 激活时按 `<种类>:<id>` 与实际注册对账。
 */
import type { PluginContributionDeclarations, PluginProtocolVersion } from './types.js';
import { arrayOf, fail } from './manifest-fields.js';

/** 会话上下文贡献（`sessionContexts`）引入的最低协议次版本：只加不改，抬次版本。 */
export const SESSION_CONTEXTS_MIN_PROTOCOL: PluginProtocolVersion = Object.freeze({
  major: 1,
  minor: 15,
});

/** 会话工具访问（`sessionToolAccess`）引入的最低协议次版本：只加不改，抬次版本。 */
export const SESSION_TOOL_ACCESS_MIN_PROTOCOL: PluginProtocolVersion = Object.freeze({
  major: 1,
  minor: 16,
});

type SessionDeclarations = Pick<
  PluginContributionDeclarations,
  'sessionInputs' | 'sessionContexts' | 'summonProviders' | 'sessionToolAccess'
>;

/** 取值只有 `true` 或缺省：写 `false` 与不写同义，留着只会让清单多一种读法。 */
function toolAccessOf(value: unknown): Pick<SessionDeclarations, 'sessionToolAccess'> {
  if (value === undefined) {
    return {};
  }
  if (value !== true) {
    return fail('toposPlugin.declares.sessionToolAccess 只能是 true 或缺省。');
  }
  return { sessionToolAccess: true };
}

export function sessionDeclarationsOf(raw: Record<string, unknown>): SessionDeclarations {
  return {
    ...toolAccessOf(raw.sessionToolAccess),
    ...(raw.sessionInputs === undefined
      ? {}
      : { sessionInputs: arrayOf(raw.sessionInputs, 'toposPlugin.declares.sessionInputs') }),
    ...(raw.sessionContexts === undefined
      ? {}
      : {
          sessionContexts: arrayOf(raw.sessionContexts, 'toposPlugin.declares.sessionContexts'),
        }),
    ...(raw.summonProviders === undefined
      ? {}
      : {
          summonProviders: arrayOf(raw.summonProviders, 'toposPlugin.declares.summonProviders'),
        }),
  };
}

function requireProtocol(
  protocol: PluginProtocolVersion,
  floor: PluginProtocolVersion,
  field: string,
): void {
  if (
    protocol.major < floor.major ||
    (protocol.major === floor.major && protocol.minor < floor.minor)
  ) {
    fail(
      `toposPlugin.declares.${field} 需要 toposPlugin.protocol 至少为 ${String(floor.major)}.${String(floor.minor)}。`,
    );
  }
}

/**
 * 用了 `sessionContexts` 却声称低于 1.15、或用了会话工具访问那一组（`sessionToolAccess`、工具的
 * `sessionAccess`）却声称低于 1.16 的清单当场报错。
 */
export function assertSessionDeclarationsProtocol(
  protocol: PluginProtocolVersion,
  declares: Pick<PluginContributionDeclarations, 'sessionContexts' | 'sessionToolAccess' | 'tools'>,
): void {
  if (declares.tools.some((tool) => tool.sessionAccess !== undefined)) {
    requireProtocol(protocol, SESSION_TOOL_ACCESS_MIN_PROTOCOL, 'tools[].sessionAccess');
  }
  if (declares.sessionContexts !== undefined) {
    requireProtocol(protocol, SESSION_CONTEXTS_MIN_PROTOCOL, 'sessionContexts');
  }
  if (declares.sessionToolAccess !== undefined) {
    requireProtocol(protocol, SESSION_TOOL_ACCESS_MIN_PROTOCOL, 'sessionToolAccess');
  }
}
