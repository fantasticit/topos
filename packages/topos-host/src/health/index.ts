/** 后台服务通用健康判据、心跳写方与日志落点。领域状态翻译由插件负责。 */
export {
  daemonHeartbeatPath,
  parseHeartbeat,
  supervisionFromArgv,
  evaluateHealth,
} from '@topos/core/health';
export {
  DEFAULT_BEAT_INTERVAL_MS,
  startHeartbeat,
  type HeartbeatController,
  type HeartbeatOptions,
  type HeartbeatTimerSeam,
} from './heartbeat.js';
export { lastDaemonAliveEpochMs, readHealth, type HostReadHealthOptions } from './probe.js';
/*
 * **`isProcessAlive` 从这里转出去的那一份，与 `src/index.ts` 转的是同一个实现。**
 *
 * 从前 `probe.ts` 里自带一份同名同语义的复制（"全仓第三份同样的十行"），于是同一个包的
 * 两个公开面上摆着两个同名不同实现的函数——调用方按 import 路径拿到不同的东西，
 * 而两份里哪天有一份改了判据，没有任何一处会报错。
 *
 * **`daemon-endpoint.ts` 里那一份不在收编范围内**：它把 `EPERM` 判成**陈旧**，而这一份
 * 判成**活着**。两者问的是不同的问题（"这个 pid 上还有进程吗" vs "写下这份记录的还是
 * 它吗"），方向相反是对的，合并会让其中一处无声地反过来。理由写在 `process-alive.ts`。
 */
export { isProcessAlive } from '../process-alive.js';
export {
  HEALTH_LOG_MAX_BYTES,
  captureStderr,
  createRotatingLog,
  type CaptureStderrOptions,
  type LogFileSink,
  type RotatingLog,
  type RotatingLogOptions,
  type StderrLike,
} from './log.js';
