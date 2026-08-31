import type {
  KernelPluginDefinition,
  KernelPluginRegistry,
  PluginInstallation,
  PluginProcessContext,
} from '@topos/core';

import { AUTOMATION_PLUGIN_ID, AUTOMATION_PLUGIN_OWNER } from '../types.js';
import { AUTOMATION_CLI_COMMAND } from '../cli/index.js';
import {
  AUTOMATION_CONTROL_METHODS,
  runAutomationControl,
  type AutomationHostFacts,
} from './control.js';
import { automationPromptDir } from './prompts.js';
import { automationToolExtension } from './tools/index.js';
import { automationSchedulerStatusOf } from './health.js';
import { startScheduleLoop, type ScheduleLoopLock, type ScheduleTimerSeam } from './loop.js';
import { createAutomationDispatch, type AutomationAgentHost } from './dispatch.js';
import { startRunOutcomeWatcher, type EnvelopeSource } from './outcome.js';
import { automationStoreFor, resolveSchedulerStatus } from './wiring.js';
import { automationDiagnosticTargets, automationDiagnosticArchive } from './diagnostics.js';

interface HostProcessFacts extends AutomationHostFacts {
  readonly agentHost?: AutomationAgentHost | undefined;
  readonly subscribe?: EnvelopeSource | undefined;
  readonly processLock?: ScheduleLoopLock | undefined;
  readonly schedule?: ScheduleTimerSeam | undefined;
  readonly tickIntervalMs?: number | undefined;
  readonly enabled?: ((capabilityId: string) => boolean | Promise<boolean>) | undefined;
  readonly markBackgroundProgress?: (() => void) | undefined;
}

const DEFAULT_SCHEDULE_TICK_MS = 30_000;

function hostFacts(context: PluginProcessContext): HostProcessFacts | undefined {
  const value = context.adapters.host;
  return typeof value === 'object' && value !== null ? (value as HostProcessFacts) : undefined;
}

function installAutomationProcess(context: PluginProcessContext): PluginInstallation {
  const facts = hostFacts(context);
  if (
    facts?.agentHost === undefined ||
    facts.subscribe === undefined ||
    facts.processLock === undefined
  ) {
    throw new Error('宿主没有提供 process worker 所需的运行提交、状态订阅或单实例锁 Adapter。');
  }
  const store = automationStoreFor(context.process, facts.userId);
  const outcomes = startRunOutcomeWatcher({
    subscribe: facts.subscribe,
    store,
    ...(facts.onError === undefined ? {} : { onError: facts.onError }),
  });
  const loop = startScheduleLoop({
    store,
    lock: facts.processLock,
    dispatch: createAutomationDispatch(facts.agentHost, outcomes),
    now: facts.now ?? Date.now,
    tickIntervalMs: facts.tickIntervalMs ?? DEFAULT_SCHEDULE_TICK_MS,
    ...(facts.schedule === undefined ? {} : { schedule: facts.schedule }),
    ...(facts.enabled === undefined
      ? {}
      : { enabled: () => facts.enabled?.(AUTOMATION_PLUGIN_ID) ?? true }),
    onRoundComplete: facts.markBackgroundProgress ?? (() => undefined),
    ...(facts.onError === undefined ? {} : { onError: facts.onError }),
  });
  return async () => {
    loop.stop();
    try {
      await loop.quiesce();
    } finally {
      outcomes.stop();
    }
  };
}

export const AUTOMATION_BUILTIN_PLUGIN: KernelPluginDefinition<KernelPluginRegistry> =
  Object.freeze({
    manifest: Object.freeze({
      id: AUTOMATION_PLUGIN_OWNER,
      version: '0.0.1',
      entry: 'dist/plugin-entry.js',
      registers: Object.freeze({
        tools: Object.freeze([
          'automation_create',
          'automation_list',
          'automation_update',
          'automation_delete',
        ]),
        events: Object.freeze([]),
        interceptors: Object.freeze([]),
        experts: Object.freeze([]),
        ui: Object.freeze(['dist/ui/bundle.js']),
        prompts: Object.freeze([
          { id: 'topos_plugin_automation.main', order: 58, when: 'automation' },
        ]),
        commands: Object.freeze([]),
        capabilities: Object.freeze([AUTOMATION_PLUGIN_ID]),
        control: Object.freeze(AUTOMATION_CONTROL_METHODS),
        cli: Object.freeze(['automation']),
        lifecycle: Object.freeze(['automation.scheduler']),
        diagnostics: Object.freeze(['automation.scheduler']),
        services: Object.freeze([]),
        runtime: Object.freeze(['automation.runtime']),
      }),
    }),
    activate(registry: KernelPluginRegistry): void {
      registry.addCapability({
        id: AUTOMATION_PLUGIN_ID,
        label: '定时任务',
        description: '按计划触发运行，并查看执行记录。',
        requires: [],
      });
      registry.addPromptDirectory(automationPromptDir());
      registry.addCliCommand(AUTOMATION_CLI_COMMAND);
      for (const name of AUTOMATION_CONTROL_METHODS) {
        registry.addControlMethod({
          name,
          run: (context, params) => runAutomationControl(context, name, params),
        });
      }
      registry.addProcessLifecycle({
        id: 'automation.scheduler',
        install: installAutomationProcess,
      });
      registry.addDiagnostic({
        id: 'automation.scheduler',
        targets: automationDiagnosticTargets,
        archive: automationDiagnosticArchive,
        collect: async (context) => {
          const read = hostFacts(context)?.daemonHealth;
          const status = await resolveSchedulerStatus(
            read === undefined ? undefined : () => automationSchedulerStatusOf(read()),
          );
          return {
            ...status,
            presentation: {
              label: '定时任务',
              summary: {
                running: '后台服务运行正常',
                stopped: '后台服务已停止',
                unhealthy: '后台服务运行异常',
                unavailable: '当前宿主未提供后台服务',
              }[status.state],
              detail: status.detail,
            },
          };
        },
      });
      registry.addRuntimeContext({
        id: 'automation.runtime',
        contribute: ({ services }) => ({
          toolExtensions: [
            automationToolExtension({
              scheduler: () => automationSchedulerStatusOf(services.daemonHealth()),
            }),
          ],
          promptFlags: { automation: true },
        }),
      });
    },
  });
