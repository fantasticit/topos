/**
 * 宿主 · **谁和谁共用一份 RPM 额度**。
 *
 * ## 为什么这件事必须由宿主决定，而且必须缓存实例
 *
 * `@topos/core/rate-limit` 给的是一个**闸的实例**，不是一个数字。这不是风格问题：
 * 派生运行与组内成员各有自己的 `ModelClient`（`createAgent` 里每次都 `createModelClient`），
 * 而它们的 `AgentConfig` 是从父配置整体展开来的。于是——
 *
 *  - 交下去**同一个实例**：额度顺着那条既有的展开链被父代理、派生运行、成员共用；
 *  - 按档案里那个**数字**在每个装配处现造一个：四个派生运行就是 4 × 15/min。
 *
 * 后者的症状与「压根没限流」一模一样，而且不会有任何一处报错。用户实测撞到的
 * `{"type":"RPM","quota":15,"used":31}` 正是这个形状。
 *
 * ## 键为什么是「端点 + 凭证 + 额度」
 *
 * 额度是**端点按账户**算的，所以同端点同凭证才该共用一份闸。换个端点或换把凭证是
 * 另一处配额，共用只会让两边互相拖慢，而端点那侧根本不这么算。
 *
 * 额度本身也进键：改了数字却拿回旧实例的话，旧窗口仍按旧额度放行——改了个寂寞。
 *
 * ## 凭证进了键，会不会泄露
 *
 * 不会离开本进程：键只用于 `Map` 查找，不落盘、不进日志、不进任何一条发给模型或
 * 客户端的消息。这一点必须守住——`model-profiles.ts` 那条「列出去的那一份不带密钥」
 * 讲的是同一件事。
 */
import { createModelRateLimiter, type ModelRateLimiter } from '@topos/core/rate-limit';

export interface RateLimitedModelProfile {
  readonly baseUrl: string;
  readonly rpmLimit?: number | undefined;
}

/**
 * 进程级缓存。**一个进程一份**：桌面端一个进程服务所有会话，而端点的额度也是按
 * 账户算的——按会话各造一份就又回到"限了等于没限"。
 */
const limiters = new Map<string, ModelRateLimiter>();

/**
 * 这份档案该用哪一个闸。**没配额度就没有闸**，返回 `undefined` 即维持今天的行为
 * （撞了 429 走 `model/retry.ts` 的指数退避）。
 *
 * 与 `contextWindow` 同一条裁决：本端不猜额度，也不内置「端点 → RPM」表——不同套餐
 * 数字不同，而一张过期的表比没有表更危险（它会让人以为限流生效了）。
 */
export function rateLimiterFor(
  profile: RateLimitedModelProfile,
  apiKey: string,
): ModelRateLimiter | undefined {
  const limit = profile.rpmLimit;
  /*
   * 坏值在这里**退化成不限流**，不抛。`model.profile.update` 那道校验绕得过去——`config.json`
   * 用户手改得到——而 core 对坏参数是**装配期抛**，那会把每一次运行都带走。
   *
   * 判定只此一处：另在装配处补一份的话，两份迟早分叉，而分叉的那一天没有任何地方会说。
   */
  if (limit === undefined || !Number.isInteger(limit) || limit <= 0) {
    return undefined;
  }
  const key = JSON.stringify([profile.baseUrl, apiKey, limit]);
  const found = limiters.get(key);
  if (found !== undefined) {
    return found;
  }
  const made = createModelRateLimiter({ limit });
  limiters.set(key, made);
  return made;
}

/** 只给用例用：进程级缓存跨用例活着，不清会让上一条的实例漏进下一条。 */
export function resetRateLimiters(): void {
  limiters.clear();
}
