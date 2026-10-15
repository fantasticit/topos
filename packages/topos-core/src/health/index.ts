/**
 * 后台服务的健康判据——**两个组合根共用的那一份真相**。
 *
 * 桌面宿主与命令行都要判断同一个后台进程是否存活、心跳是否推进；记录格式与纯判据
 * 因此落在 core，两个组合根只负责各自的读盘、pid 探测与装配。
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
 * - **不翻档，也不造句**：core 只交机器可读的进程判据与事实；具体消费者如何扩展状态、
 *   如何形成用户可见说明，归消费者自己。`HealthVerdict` 因此没有 `detail`。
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
  evaluateHealth,
  type HealthInput,
  type HealthReason,
  type HealthState,
  type HealthVerdict,
  type HeartbeatReading,
} from './verdict.js';
export { readHealth, type ReadHealthOptions } from '../node/health-probe.js';
