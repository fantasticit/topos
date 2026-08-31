/**
 * 后台服务的健康判据与监管。
 *
 * 这一块是 `topos-automation` §6 的四件事，也是 §2 拆掉三重保护（`parent-watchdog`
 * 的"父没了就自杀"、壳侧 `supervise` 的重启循环、`forward_stderr` → `sidecar.log`）
 * 之后的**替代品**：
 *
 *  1. **健康判据不是 pid 活着**——心跳记录（含最后一次成功调度的墙钟）
 *     + 三档判定，两者都在 `@topos/core/health`；
 *  2. **谁重启它**——`SupervisionKind`：平台自启机制（launchd `KeepAlive` /
 *     systemd `Restart=`）承担重启，**本进程不自己再写一个重启循环**；没接上时
 *     是一档看得见的降级，不是静默失效；
 *  3. **拒绝了自启的用户有答案**——`probe.ts` 把判据接成 `AutomationSchedulerProbe`，
 *     「关闭应用后定时任务将不会执行」这句后果由判据自己带出来；
 *  4. **stderr 的落点**——`log.ts` 自己落一份并轮转（参数与被它替代的壳侧线路相同）。
 *
 * 本目录**一个接线都不做**：起心跳、接 stderr、装探针分别是 §2 在 `main.ts` /
 * `listen.ts` / 组合根上的动作。这里交的是接缝与判据。
 *
 * ## 判据那一半已经下沉 `@topos/core/health`
 *
 * 上面第 1 条（记录格式 + 三档判定）与第 3 条的读判部分**两个组合根都要**——命令行
 * 的 `topos daemon status` 读的是同一份文件、要的是同一个结论。它们因此住在
 * `@topos/core`，本目录经这里原样转出去（论证见 `topos-plugin-automation` design §4）。
 *
 * 留在本包的是**只有后台服务这个进程才有的那三件**：心跳的**写方**
 * （`heartbeat.ts`）、stderr 的落点（`log.ts`），以及把三档翻成「定时任务」四档的
 * 那一层（`probe.ts` 的 `automationSchedulerProbeFrom`，它多出来的 `unavailable`
 * 是宿主自己的词汇，core 不认识）。
 *
 * ## 转出去的只有**真有人从这里引**的那几个
 *
 * 这一段从前列着十六个名字，其中十二个**没有任何人从这个桶里引**——注意是"从这里"：
 * 那十二个里有五个（`serializeHeartbeat`、`HeartbeatLifecycle`、`HeartbeatRecord`、
 * `SupervisionKind`、`HealthVerdict`）在本包里用得好好的，只是各处直接引
 * `@topos/core/health`，绕过了这一层。而本包的 `src/index.ts` 也不转出 health，
 * 于是这个桶对它们而言既不是公开面、也不是任何人的入口，只是一份**会与 core 那侧漂开
 * 而不报错**的名单：core 那边改个名，这里跟着编译不过；core 那边**加**一个，
 * 这里静静地少一格，而没有任何一处说得出这份名单该长什么样。
 *
 * 现在留下的四个各自都有实名调用点：`daemonHeartbeatPath`（`diagnostics/bundle.ts`）、
 * `parseHeartbeat` 与 `evaluateHealth`（用例）、`supervisionFromArgv`（`main.ts`）。
 * **要用别的，直接引 `@topos/core/health`**——那才是它们的主人。
 */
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
export { automationSchedulerProbeFrom, readHealth, type HostReadHealthOptions } from './probe.js';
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
