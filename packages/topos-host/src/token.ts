/**
 * **控制面令牌**：铸、认形状、定长比较。
 *
 * ## 它已经不是「不落盘」了
 *
 * 这里从前逐字写着「一次性进程内凭证：**不落盘**」，那句话的前提是**壳 spawn 了
 * sidecar**——令牌经 child 的 stdout（`main.ts` → `sidecarHello`）递给壳，一个字节
 * 都不碰盘。后台服务化之后壳不再 spawn 它（`topos-automation` §2），客户端只能从盘上
 * 读端口与令牌，那句话当场变成假的。落盘的形状、权限与陈旧判定在
 * `daemon-endpoint.ts`；本文件只管令牌本身。
 *
 * ## 轮换语义：**一把令牌的寿命就是一个进程**
 *
 * 进程每次起来 `mintToken()` 新铸一把，旧的随端点文件被覆盖而失效。三条理由：
 *
 *  1. **代价是零**。进程重启意味着它那些 TCP 连接全断了——"已经连着的客户端"这个
 *     状态跨不过重启，因此轮换不会打断任何一条还活着的连接。反过来说，客户端**不许
 *     把令牌缓存过一次重连**：重连之前必须重读端点文件，否则它拿着上一个进程的令牌
 *     反复吃 401，而现场看起来像"凭证坏了"。
 *  2. **不轮换 = 一把永不过期的盘上凭证**。泄漏一次就永久有效，而本仓没有任何吊销
 *     通道（没有 `token.revoke`，也没有版本号可以往上抬）。
 *  3. **持久化它等于新增一条"从盘上读凭证"的路径**，而那正是 `CREDENTIAL_FILES` 要挡的读。
 *
 * **刻意没有中途轮换**（进程活着时定期换一把）：那会打断所有活着的连接，而收益是
 * 缩短一个本来就受制于"文件只要在盘上就读得到"的暴露窗口——换不换，`Bash` 那条路
 * `cat` 一下拿到的都是当下有效的那一把。
 */
import { randomBytes } from 'node:crypto';

/** 令牌的随机字节数。十六进制之后长度是它的两倍。 */
const TOKEN_BYTES = 32;

/** 形状判定用的模式：**只认小写十六进制**，长度定死。 */
const TOKEN_PATTERN = new RegExp(`^[0-9a-f]{${String(TOKEN_BYTES * 2)}}$`, 'u');

/** 铸一把新的控制面令牌。**每次调用都是新的**——轮换语义的全部实现就是这一句。 */
export function mintToken(): string {
  return randomBytes(TOKEN_BYTES).toString('hex');
}

/**
 * 这串东西长得像不像一把本运行时铸出来的令牌。
 *
 * 读端点文件时唯一能问的那个问题：盘上的字节谁都能写，而"它是不是对的令牌"要连上去
 * 才知道。形状判定至少能把明显不是的那些（半截文件、被人塞了一句话）挡在建立连接之前。
 *
 * **不认大写**：铸的那一侧 `toString('hex')` 只产小写，放宽到大小写不敏感等于允许
 * 同一把令牌有两种写法，而 {@link tokensEqual} 是逐字符比的——两种写法比不相等，
 * 于是形状判定说行、比较说不行，现场看起来像"令牌是错的"。
 */
export function isTokenShaped(value: unknown): value is string {
  return typeof value === 'string' && TOKEN_PATTERN.test(value);
}

/**
 * 两把令牌是不是同一把。**逐字符异或累加，不许短路。**
 *
 * 改成 `if (a[i] !== b[i]) return false` 会引进一条计时侧信道：返回得越晚说明前缀
 * 对得越多，攻击者据此逐字符地把令牌猜出来，而本地回环上的计时噪声小得足够。
 * 长度不等那一条是先判的——它只泄漏长度，而长度本来就是定死的常数。
 */
export function tokensEqual(expected: string, received: string | undefined): boolean {
  if (received === undefined || received.length !== expected.length) {
    return false;
  }
  let mismatch = 0;
  for (let i = 0; i < expected.length; i += 1) {
    mismatch |= expected.charCodeAt(i) ^ received.charCodeAt(i);
  }
  return mismatch === 0;
}
