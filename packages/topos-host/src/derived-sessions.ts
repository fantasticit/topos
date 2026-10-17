/**
 * 派生会话的**归属**：哪个记号归哪个插件（G4 / U11，design §23.10）。
 *
 * 格式与解析是 core 的纯函数（`@topos/core/protocol` 的 `derivedSessionIdOf` 一族）；归属来自
 * 插件目录里每份 manifest 的 `declares.derivedSessions`。**宿主不认识任何一个具体插件**：
 * 派生运行、组内成员与之后任何一种派生会话走同一条路，撤掉一个插件只少一行登记。
 *
 * 目录取**全部条目**，不只是激活中的：一个被停用的插件，它此前留下的派生会话仍然是它的——
 * 停用改变的是"它此刻能不能跑"，不是"这份日志是谁的"。
 */
import {
  derivedSessionOwnersOf,
  isDerivedSessionId,
  type DerivedSessionOwners,
} from '@topos/core/protocol';

import { HostError } from './errors.js';
import type { ToposHost } from './host.js';
import { pluginCatalogOf } from './plugin-catalog-rpc.js';

/** 按当前目录建一张归属表。目录在运行期可能换代，所以每次现取，不缓存。 */
export function derivedSessionOwnersOfHost(host: ToposHost): DerivedSessionOwners {
  return derivedSessionOwnersOf(
    pluginCatalogOf(host).flatMap((entry) =>
      (entry.manifest.declares.derivedSessions ?? []).map((declaration) => ({
        ownerId: entry.manifest.id,
        mark: declaration.mark,
        attested: declaration.attested,
      })),
    ),
  );
}

/** 读一份派生会话执行记录时，调用方声明的「它从哪来」。 */
export interface DerivedSessionClaim {
  readonly sessionId: string;
  /** 用户此刻所在的那条会话：执行记录必须是从它直接派生出来的。 */
  readonly parentSessionId?: string | undefined;
  /** 那张卡片所属的插件：执行记录必须是这个插件登记的那种派生会话。 */
  readonly ownerPluginId?: string | undefined;
}

/**
 * 执行记录入口的**结构校验**。
 *
 * 读的会话是派生会话，或调用方声明了来处时，三件事必须同时成立：它是登记过的派生会话、
 * 父会话就是声明的那一条、记号归声明的那个插件。任何一件不成立都拒绝——
 * 否则一张卡片可以借一个它自己写的标识，读到另一个插件的执行记录、或者另一条对话。
 * 普通会话且未声明来处时照常放行（诊断页回放的就是这种）。
 */
export function assertDerivedSessionClaim(host: ToposHost, claim: DerivedSessionClaim): void {
  const declared = claim.parentSessionId !== undefined || claim.ownerPluginId !== undefined;
  if (!declared && !isDerivedSessionId(claim.sessionId)) {
    return;
  }
  // 格式上是派生会话、却没有唯一登记者的（插件未装、或两个插件撞了记号）同样拦下：它没有可核对的来处。
  const owned = derivedSessionOwnersOfHost(host).resolve(claim.sessionId);
  if (
    owned !== undefined &&
    owned.parentId === claim.parentSessionId &&
    owned.ownerId === claim.ownerPluginId
  ) {
    return;
  }
  throw new HostError(
    'DERIVED_SESSION_REJECTED',
    '无法打开这份执行记录：它不属于当前对话中发起它的那项功能。' +
      '请回到发起这项任务的对话后重新打开；如仍无法打开，请在「设置 → 诊断」中查看环境自检结果。',
  );
}
