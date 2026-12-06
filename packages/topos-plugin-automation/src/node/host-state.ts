import {
  automationStoreFor as automationStoreForProcess,
  type ScheduleDispatch,
  type AutomationDowntimeProbe,
  type AutomationSchedulerProbe,
  type AutomationStore,
} from '@topos/plugin-automation/node';
import type { ProcessContext } from '@topos/core';

import type { AutomationOwner } from './host-context.js';
import type { WebhookServerState } from './webhook/server.js';

interface AutomationProcessState {
  scheduler?: AutomationSchedulerProbe | undefined;
  downtime?: AutomationDowntimeProbe | undefined;
  manualRun?: ((taskId: string) => Promise<string>) | undefined;
  dispatch?: ScheduleDispatch | undefined;
  webhook?: AutomationWebhookService | undefined;
}

/** 后台服务持有的 Webhook 服务；控制方法经它读状态、在设置改动后重启监听。 */
export interface AutomationWebhookService {
  state(): WebhookServerState;
  reconfigure(): Promise<WebhookServerState>;
}

export function provideAutomationWebhook(
  host: AutomationOwner,
  service: AutomationWebhookService,
): () => void {
  stateOf(host).webhook = service;
  return () => {
    const state = stateOf(host);
    if (state.webhook === service) {
      state.webhook = undefined;
    }
  };
}

export function automationWebhookFor(host: AutomationOwner): AutomationWebhookService | undefined {
  return stateOf(host).webhook;
}

type AutomationStateRegistry = WeakMap<ProcessContext, AutomationProcessState>;

/*
 * 发行目录中的插件与宿主静态依赖可能是同一个包的两个模块实例。模块局部 WeakMap 在
 * 那种装配下会裂成两张表：宿主明明装了探针，插件 control 却永远只能读到 unavailable。
 * Symbol.for 只统一插件自己的进程级口袋，不向 core 的十个接缝里伪造第十一个服务。
 */
const STATE_REGISTRY = Symbol.for('@topos/plugin-automation/process-state/v1');

function registry(): AutomationStateRegistry {
  const root = globalThis as typeof globalThis & {
    [STATE_REGISTRY]?: AutomationStateRegistry;
  };
  if (root[STATE_REGISTRY] === undefined) {
    root[STATE_REGISTRY] = new WeakMap();
  }
  return root[STATE_REGISTRY];
}

function stateOf(host: AutomationOwner): AutomationProcessState {
  const states = registry();
  const found = states.get(host.process);
  if (found !== undefined) {
    return found;
  }
  const created: AutomationProcessState = {};
  states.set(host.process, created);
  return created;
}

export function provideAutomationScheduler(
  host: AutomationOwner,
  probe: AutomationSchedulerProbe,
): () => void {
  stateOf(host).scheduler = probe;
  return () => {
    const state = stateOf(host);
    if (state.scheduler === probe) {
      state.scheduler = undefined;
    }
  };
}

export function automationSchedulerProbeFor(
  host: AutomationOwner,
): AutomationSchedulerProbe | undefined {
  return stateOf(host).scheduler;
}

export function reportSchedulerProbeFailure(error: unknown): void {
  process.stderr.write(`[topos-host] 询问后台服务状态失败：${String(error)}\n`);
}

export function provideAutomationManualRun(
  host: AutomationOwner,
  run: (taskId: string) => Promise<string>,
): () => void {
  stateOf(host).manualRun = run;
  return () => {
    const state = stateOf(host);
    if (state.manualRun === run) {
      state.manualRun = undefined;
    }
  };
}

export function automationManualRunFor(
  host: AutomationOwner,
): ((taskId: string) => Promise<string>) | undefined {
  return stateOf(host).manualRun;
}

export function provideAutomationDispatch(
  host: AutomationOwner,
  dispatch: ScheduleDispatch,
): () => void {
  stateOf(host).dispatch = dispatch;
  return () => {
    const state = stateOf(host);
    if (state.dispatch === dispatch) {
      state.dispatch = undefined;
    }
  };
}

export function automationDispatchFor(host: AutomationOwner): ScheduleDispatch | undefined {
  return stateOf(host).dispatch;
}

export function provideAutomationDowntime(
  host: AutomationOwner,
  probe: AutomationDowntimeProbe,
): () => void {
  stateOf(host).downtime = probe;
  return () => {
    const state = stateOf(host);
    if (state.downtime === probe) {
      state.downtime = undefined;
    }
  };
}

export function automationDowntimeFor(host: AutomationOwner): AutomationDowntimeProbe | undefined {
  return stateOf(host).downtime;
}

export function automationStoreFor(host: AutomationOwner): AutomationStore {
  return automationStoreForProcess(host.process, host.userId);
}
