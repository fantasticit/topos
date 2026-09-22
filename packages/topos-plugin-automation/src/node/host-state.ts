import {
  automationStoreFor as automationStoreForProcess,
  type AutomationDowntimeProbe,
  type AutomationSchedulerProbe,
  type AutomationStore,
} from '@topos/plugin-automation/node';

import type { AutomationOwner } from './host-context.js';

const PROBES = new WeakMap<AutomationOwner, AutomationSchedulerProbe>();

export function provideAutomationScheduler(
  host: AutomationOwner,
  probe: AutomationSchedulerProbe,
): () => void {
  PROBES.set(host, probe);
  return () => {
    if (PROBES.get(host) === probe) {
      PROBES.delete(host);
    }
  };
}

export function automationSchedulerProbeFor(
  host: AutomationOwner,
): AutomationSchedulerProbe | undefined {
  return PROBES.get(host);
}

export function reportSchedulerProbeFailure(error: unknown): void {
  process.stderr.write(`[topos-host] 询问后台服务状态失败：${String(error)}\n`);
}

const DOWNTIMES = new WeakMap<AutomationOwner, AutomationDowntimeProbe>();

const MANUAL_RUNS = new WeakMap<AutomationOwner, (taskId: string) => Promise<string>>();

export function provideAutomationManualRun(
  host: AutomationOwner,
  run: (taskId: string) => Promise<string>,
): () => void {
  MANUAL_RUNS.set(host, run);
  return () => {
    if (MANUAL_RUNS.get(host) === run) {
      MANUAL_RUNS.delete(host);
    }
  };
}

export function automationManualRunFor(
  host: AutomationOwner,
): ((taskId: string) => Promise<string>) | undefined {
  return MANUAL_RUNS.get(host);
}

export function provideAutomationDowntime(
  host: AutomationOwner,
  probe: AutomationDowntimeProbe,
): () => void {
  DOWNTIMES.set(host, probe);
  return () => {
    if (DOWNTIMES.get(host) === probe) {
      DOWNTIMES.delete(host);
    }
  };
}

export function automationDowntimeFor(host: AutomationOwner): AutomationDowntimeProbe | undefined {
  return DOWNTIMES.get(host);
}

export function automationStoreFor(host: AutomationOwner): AutomationStore {
  return automationStoreForProcess(host.process, host.userId);
}
