/**
 * **一次性握手票据**：页面用来建立**那一条** WebSocket 的短期凭证，用过即废。
 *
 * ## 它替掉了什么
 *
 * 从前壳把 sidecar 的**长期**令牌注进 `window.__TOPOS_TOKEN`（`lib.rs` 的
 * `inject_endpoint`）。页面里任何一段脚本一行就读得到，而它对应控制面 53 条 RPC 的
 * 全部权限，且**这个进程活多久它就有效多久**。插件的前端资源一旦能在这一页里跑，
 * 那个口子就不再是"多一点风险"，它就是那条路本身。
 *
 * 于是页面上只留端口，凭证换成这里签出的票据：**一张票只建一条连接、只在几十秒内
 * 有效、兑过一次就作废**。
 *
 * ## 它买到的是什么，没买到的是什么——这一段不许含糊
 *
 * **买到的**：页面上不再有"读到就长期有效"的东西。一次被动读取（崩溃转储、
 * 一段被贴进日志的 `window` 快照、一个只跑一次的注入脚本）拿到的东西几十秒后就没用了。
 *
 * **没买到的**：**这不是权限隔离**。一张票据换来的那条连接与从前那个令牌换来的
 * 是同一条控制面，权限一字不差。页面里跑着的任何代码都能再要一张票。
 * 想把插件脚本挡在控制面之外，需要的是一层真的隔离（进程 / realm / 权限代理），
 * 本轮**没有做**，见 `packages/topos-app/src/features/capabilities/data/plugin-surface.ts` 那份裁决。
 * 把这一条写在这里，是为了挡住将来那句「票据管着呢」——它不管那个。
 */
import { randomBytes } from 'node:crypto';

import { tokensEqual } from './token.js';

/**
 * 票据有效期。**页面是"要连了才去要票"**（`host-bridge.ts` 每次连接现要现用），
 * 因此这段时间只需要覆盖「拿到票 → 握手完成」，几十秒绰绰有余。
 *
 * 放长的代价是直接的：一张躺在页面变量里过夜的票据，就是一枚长期凭证。
 */
const DEFAULT_TTL_MS = 60_000;

/**
 * 同时最多留多少张没兑现的票。
 *
 * 有上限是必需的：页面可以不停地要票（一个跑飞的重连循环就够了），而每一张都要
 * 占一条记录到过期为止。到顶就丢最旧的——被丢掉的那张下次重连再要一张即可，
 * 而没有上限时这里就是一个由页面控制大小的常驻表。
 */
const DEFAULT_LIMIT = 64;

export interface TicketBookOptions {
  readonly now?: (() => number) | undefined;
  readonly ttlMs?: number | undefined;
  readonly limit?: number | undefined;
}

export interface TicketBook {
  /** 签出一张新票。**签出即登记**：拿到它的人马上就能用。 */
  mint(): string;
  /** 兑现一张票。**取出即作废**，无论对不对得上。 */
  redeem(ticket: string | undefined): boolean;
}

interface Issued {
  readonly value: string;
  readonly expiresAt: number;
}

export function createTicketBook(options: TicketBookOptions = {}): TicketBook {
  const now = options.now ?? ((): number => Date.now());
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
  const limit = options.limit ?? DEFAULT_LIMIT;
  /*
   * 用数组而不是 Map，是为了让兑现走**逐条定长比较**（`tokensEqual`）：
   * 按键查表的耗时随内容而变，而这是一条对端可以反复敲的路。
   * 表长有上限（`limit`），所以线性扫的代价是封住的。
   */
  let issued: Issued[] = [];

  return Object.freeze({
    mint(): string {
      const value = randomBytes(32).toString('hex');
      const live = issued.filter((one) => one.expiresAt > now());
      live.push({ value, expiresAt: now() + ttlMs });
      // 到顶丢最旧：`slice(-limit)` 留下的是最近签出的那些。
      issued = live.slice(-limit);
      return value;
    },
    redeem(ticket: string | undefined): boolean {
      if (ticket === undefined || ticket === '') {
        return false;
      }
      const at = now();
      const index = issued.findIndex((one) => one.expiresAt > at && tokensEqual(one.value, ticket));
      if (index === -1) {
        return false;
      }
      // **一次性**：兑过就没了。留着它就等于把"用过即废"写成了一句注释。
      issued.splice(index, 1);
      return true;
    },
  });
}
