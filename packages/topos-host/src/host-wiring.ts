import type { ToposHost } from './host.js';
import { watchSummonProviderDrain } from './summon-release.js';
import { wireToolGates } from './tool-gate.js';
import { startStorageService } from './storage/service.js';

export function wireHostServices(host: ToposHost): void {
  wireToolGates(host);
  startStorageService(host);
  // 召唤提供方停用时平台统一取消它名下的召唤（不靠提供方自觉）。
  watchSummonProviderDrain(host);
}
