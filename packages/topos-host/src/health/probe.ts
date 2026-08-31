/** 后台健康读方只具体化宿主的 pid 判据；插件负责解释自己的领域状态。 */
import { readFileSync } from 'node:fs';

import {
  parseHeartbeat,
  readHealth as readHealthWith,
  type HealthVerdict,
  type ReadHealthOptions,
} from '@topos/core/health';

import { isProcessAlive } from '../process-alive.js';

export type HostReadHealthOptions = Omit<ReadHealthOptions, 'isProcessAlive'> & {
  readonly isProcessAlive?: ((pid: number) => boolean) | undefined;
};

/** 读盘出错保持 core 的 unhealthy 判据，不把未知状态伪装成停止。 */
export function readHealth(options: HostReadHealthOptions): HealthVerdict {
  return readHealthWith({ ...options, isProcessAlive: options.isProcessAlive ?? isProcessAlive });
}

/** 在本轮心跳覆盖文件之前冻结上一轮最后存活时刻；读不到就明确缺席。 */
export function lastDaemonAliveEpochMs(path: string): number | undefined {
  try {
    return parseHeartbeat(readFileSync(path, 'utf8'))?.beatEpochMs;
  } catch {
    return undefined;
  }
}
