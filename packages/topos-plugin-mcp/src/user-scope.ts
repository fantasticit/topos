/**
 * MCP 在**当前用户**作用域里的落点与默认用户。
 *
 * 目录规则属于平台：集成目录只经平台布局的 `dataDir` 取得，不再自己拼 `users/<uid>`；
 * 名字 `integrations` 与改动之前逐字节同址，用户已有的 MCP 状态不搬家
 * （`test/user-scope.test.ts` 以字面量基线守着）。三份一模一样的 `integrationRoot`
 * 与两处就地拼接合并到这里。
 */
import { createAgentHomeLayout, type AgentHomeLayout } from '@topos/core';

/** 控制面没有带用户标识时沿用的默认用户（平台的缺省用户约定）。 */
const FALLBACK_USER_ID = 'local';
const INTEGRATIONS_DIR_NAME = 'integrations';

interface HomeLike {
  readonly home: string;
  readonly layout?: AgentHomeLayout | undefined;
}

function layoutOf(source: HomeLike): AgentHomeLayout {
  return source.layout ?? createAgentHomeLayout(source.home);
}

/** 当前调用所属的用户；控制面缺省时为默认用户。 */
export function mcpUserIdOf(context: { readonly userId?: string | undefined }): string {
  return context.userId ?? FALLBACK_USER_ID;
}

/** 该用户的集成目录：`<home>/users/<uid>/integrations`。 */
export function mcpIntegrationRoot(process: HomeLike, userId: string | undefined): string {
  return layoutOf(process)
    .user(userId ?? FALLBACK_USER_ID)
    .dataDir(INTEGRATIONS_DIR_NAME);
}

/** 控制面：集成目录取自调用方进程上下文（缺省时由 home 推出布局）。 */
export function mcpControlIntegrationRoot(context: {
  readonly home: string;
  readonly userId?: string | undefined;
  readonly runtime?: { readonly layout?: AgentHomeLayout | undefined } | undefined;
}): string {
  return mcpIntegrationRoot(
    { home: context.home, layout: context.runtime?.layout },
    context.userId,
  );
}
