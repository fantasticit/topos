/**
 * **这个地址是不是一台本机上的网页**（`topos-preview-open-url` D2）。
 *
 * ## 为什么住在协议层
 *
 * 这条判据有**两个消费者，且必须给出同一个答案**：桌面宿主拿它决定"这次打开要不要
 * 接管"，界面拿它决定"这个地址能不能放进 `iframe`"。分成两处各写一遍的下场是其中一处
 * 漏档——多认一档，界面会去加载一个宿主从不打算放进来的地址；少认一档，宿主接管了
 * 而界面画不出来，用户看到的是"说好打开了却什么都没有"。两头都不会有任何东西报错。
 *
 * 协议子模块零运行时依赖、浏览器里直接 import 得到（`live-state.ts` 早就这么做），
 * 是两端都够得着的唯一一层。
 *
 * ## 界面为什么不能省掉这次判断
 *
 * 宿主只往里放本机地址，但**界面不该因此相信线上的形状**——同一条纪律写在
 * `@topos/core` 的 `protocol/presentation.ts` 文件头上（**不是** app 里那个同名文件，
 * 那一份讲的是别的事）（生产端的类型与消费端的解码器刻意不是同一个）。
 * 何况内容安全策略为将来放开了 `https:`，那时"谁能进 iframe"就只剩这一道判据。
 *
 * ## 这里**只有地址那一道**
 *
 * "这条命令是不是一次去开浏览器"住在宿主（`local-page-open.ts`），它只有宿主一个消费者。
 * 那一段一度搬到这里，理由是"界面也要读它"；而界面读它的那条路随后被证明不成立
 * （替代结果根本不上帧流，见 `topos-preview-open-url` 的已知口子），理由没了它就搬回去了。
 * **留在这里等于给下一个人一个假的共用承诺。**
 */

/**
 * 算本机的三个主机名。
 *
 * `[::1]` 带方括号，因为 `URL.hostname` 对 IPv6 返回的就是带方括号那一形
 * （实测 `new URL('http://[::1]:8080/').hostname === '[::1]'`）。
 */
export const LOCAL_PAGE_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', 'localhost', '[::1]']);

/**
 * **拿 `URL` 判主机，不拿字符串前缀比。**
 *
 * `http://127.0.0.1.example.internal/` 的前缀正好是 `http://127.0.0.1`——按前缀判会把
 * 一个外部地址认成本机，而那正是这道判据要挡住的东西。
 */
export function isLocalPageUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return false;
  }
  return LOCAL_PAGE_HOSTS.has(url.hostname);
}
