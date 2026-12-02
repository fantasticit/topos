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

type SessionDeclarations = Pick<
  PluginContributionDeclarations,
  'sessionInputs' | 'sessionContexts' | 'summonProviders'
>;

export function sessionDeclarationsOf(raw: Record<string, unknown>): SessionDeclarations {
  return {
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

/** 用了 `sessionContexts` 却声称低于 1.15 的清单当场报错。 */
export function assertSessionContextsProtocol(
  protocol: PluginProtocolVersion,
  contexts: readonly unknown[] | undefined,
): void {
  const floor = SESSION_CONTEXTS_MIN_PROTOCOL;
  if (
    contexts !== undefined &&
    (protocol.major < floor.major ||
      (protocol.major === floor.major && protocol.minor < floor.minor))
  ) {
    fail(
      `toposPlugin.declares.sessionContexts 需要 toposPlugin.protocol 至少为 ${String(floor.major)}.${String(floor.minor)}。`,
    );
  }
}
