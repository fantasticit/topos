/**
 * 心跳记录：**后台服务写在盘上的那一份自述**，以及它的编解码。
 *
 * **正文已经下沉 `@topos/core/health`**（`topos-plugin-automation` design §4）。判据是
 * §1 的那一条——两个组合根需不需要同一份真相：桌面宿主写它、也读它；命令行只读，
 * 但 `topos daemon status` 必须读得懂同一份格式。留在这里的结果只有两种，本仓两种
 * 都得过：命令行说一句与实际无关的话，或者长出第二份读法。
 *
 * 这个文件**只剩再导出**，不许在这里补任何一行判定或字段。留着它是因为宿主内部有
 * 一串按路径引它的地方（`@topos/plugin-automation` 的 `lastAliveIn()`、`health/heartbeat.ts`
 * 的写方、诊断包），**改 import 路径与本轮的目的无关**，而每改一处就多一次把
 * `lastAliveIn()` 弄坏的机会——那是「应用未运行期间错过了几次」唯一的起点。
 *
 * 记录格式本身的完整论证（为什么两个间隔也写进记录、为什么 `lastScheduledEpochMs`
 * 可以是 `null`、`lifecycle` 那一格为什么必填而旧格式又为什么不抬版本号）跟着正文
 * 走了，在 `@topos/core` 的 `src/health/record.ts` 上。
 */
export {
  daemonHeartbeatPath,
  parseHeartbeat,
  serializeHeartbeat,
  supervisionFromArgv,
  type HeartbeatLifecycle,
  type HeartbeatRecord,
  type SupervisionKind,
} from '@topos/core/health';
