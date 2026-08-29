/**
 * 后台服务的健康判据——**两个组合根共用的那一份真相**。
 *
 * 这一块从 `@topos/host` 下沉到这里，判据是 `topos-plugin-automation` design §1 的那一条：
 * **两个组合根需不需要同一份真相**。桌面宿主要它（装探针、界面上报「定时任务会不会
 * 按时执行」），命令行也要它（`topos daemon status` 要答"跑没跑、健不健康"）。不下沉的
 * 结果只有两种，本仓两种都得过：命令行说一句与实际无关的话，或者长出第二份判定
 * ——"两套互不知情、契约只有一侧"，`topos-automation` design §2.5 点名的招牌病。
 *
 * `cli/src/commands/daemon-records.ts` 的文件头从前自己写着这条出路（"真正的出路是把
 * 这份记录的格式挪到 `@topos/core`——三边都看得见的那一层"）。这里就是那一层。
 *
 * ## 三件事，界线是死的
 *
 *  1. **记录格式**（`record.ts`）——后台服务写在盘上的那一份自述，以及它的编解码；
 *  2. **判定**（`verdict.ts`）——**纯逻辑**：一份读数 + 一次墙钟 + 一条 pid 探测 → 三档；
 *  3. **读方**（`../node/health-probe.js`）——去盘上读那一份。它落在 `src/node/`，
 *     因为本包只许那里与 `src/store/local/` 直接碰文件系统。
 *
 * ## 这里**不**做的两件事
 *
 * - **不接线**：起心跳、装探针都是组合根的动作（宿主 `main.ts` / 命令行 `daemon.ts`）。
 * - **不翻档**：把三档翻成「定时任务」那一侧的四档（多一个 `unavailable` = "本进程
 *   压根没有后台服务这东西"）是**定时任务专有的一层**，两个组合根各写一次。core 只
 *   交判据——它不认识"定时任务"这个词，也不该认识。
 *
 * 心跳的**写方**（`health/heartbeat.ts`）与排障日志（`health/log.ts`）留在 `@topos/host`：
 * 写心跳的只有后台服务那一个进程，按同一条判据，它们不该在共享层。
 */
export {
  daemonHeartbeatPath,
  parseHeartbeat,
  serializeHeartbeat,
  supervisionFromArgv,
  type HeartbeatLifecycle,
  type HeartbeatRecord,
  type SupervisionKind,
} from './record.js';
export {
  HEALTH_REASONS,
  MISSED_BEATS_BEFORE_STALE,
  MISSED_TICKS_BEFORE_STALE,
  evaluateHealth,
  type HealthInput,
  type HealthReason,
  type HealthState,
  type HealthVerdict,
  type HeartbeatReading,
} from './verdict.js';
export { readHealth, type ReadHealthOptions } from '../node/health-probe.js';
