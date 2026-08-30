import type {
  KernelPluginDefinition,
  KernelPluginRegistry,
  PluginRuntimeContext,
  PluginRuntimePatch,
} from '@topos/core';
import { WORK_INJECTED_EVENT, projectWorkInjected } from './events.js';
import {
  APPROVAL_PROMPT_FLAG,
  WORK_CONFIG_KEY,
  WORK_PLUGIN_ID,
  WORK_PROMPT_FLAG,
  workAgentExtension,
  workInjectionInterceptor,
  workPromptDir,
  workToolExtension,
  type WorkConfig,
} from './runtime.js';
import { WORK_TOOL_NAMES } from './tools.js';
import {
  createWorkspaceWorkStores,
  WORK_EXECUTORS_SERVICE,
  WORK_STORE_SERVICE,
  type WorkspaceWorkStores,
} from './scoped-services.js';
import { createSessionJobPool, WORK_JOBS_SERVICE, type SessionJobPool } from './session-jobs.js';
import { createWorkExecutionHandle, type WorkExecutionHandle } from './runtime-executors.js';
import { workTreeControl } from './control.js';

async function contribute(context: PluginRuntimeContext): Promise<PluginRuntimePatch> {
  const { run, config, services } = context;
  if (services.scope === undefined) {
    throw new Error('工作项插件需要作用域服务。');
  }
  const stores = await services.scope.resolve<WorkspaceWorkStores>(WORK_STORE_SERVICE);
  const handle = await services.scope.resolve<WorkExecutionHandle>(WORK_EXECUTORS_SERVICE);
  const existing = config.extensions?.[WORK_CONFIG_KEY] as WorkConfig | undefined;
  const work: WorkConfig = {
    store: stores.forRun(run),
    executors: handle.registry,
    ...(services.lifecycleId === undefined ? {} : { lifecycleId: services.lifecycleId }),
    ...existing,
  };
  handle.configure({ ...config, extensions: { ...config.extensions, [WORK_CONFIG_KEY]: work } });
  services.onDispose?.(() => handle.flush());
  return {
    extensions: { [WORK_CONFIG_KEY]: work },
    toolExtensions: [workToolExtension()],
    agentExtensions: [workAgentExtension()],
    promptFlags: {
      [WORK_PROMPT_FLAG]: true,
      [APPROVAL_PROMPT_FLAG]: config.ask !== undefined || config.permission !== undefined,
    },
  };
}

export const WORK_BUILTIN_PLUGIN: KernelPluginDefinition<KernelPluginRegistry> = {
  manifest: {
    id: WORK_PLUGIN_ID,
    version: '0.0.1',
    entry: 'dist/plugin-entry.js',
    registers: {
      tools: [...WORK_TOOL_NAMES],
      events: [WORK_INJECTED_EVENT],
      interceptors: [
        {
          id: workInjectionInterceptor.id,
          order: workInjectionInterceptor.order,
          phase: 'preparation',
        },
      ],
      experts: [],
      ui: ['dist/ui/bundle.js'],
      prompts: [
        { id: 'topos_plugin_work.main', order: 50, when: WORK_PROMPT_FLAG },
        { id: 'topos_plugin_work.approval', order: 51, when: APPROVAL_PROMPT_FLAG },
      ],
      commands: [],
      capabilities: ['work'],
      runtime: ['work.runtime'],
      services: [WORK_STORE_SERVICE, WORK_JOBS_SERVICE, WORK_EXECUTORS_SERVICE],
      control: ['tree'],
    },
  },
  activate(registry) {
    registry.addCapability({
      id: 'work',
      label: '任务清单',
      description: '跟踪任务依赖、后台作业与执行进度。',
      envKey: 'TOPOS_WORK',
      requires: [],
    });
    registry.addModelVisibleEvent(WORK_INJECTED_EVENT, projectWorkInjected);
    registry.addRunInterceptor(workInjectionInterceptor);
    registry.addPromptDirectory(workPromptDir());
    registry.addControlMethod({ name: 'tree', run: workTreeControl });
    registry.addScopedService({
      key: WORK_STORE_SERVICE,
      scope: 'workspace',
      create(context) {
        if (context.level !== 'workspace') {
          throw new Error('任务存储需要工作区作用域。');
        }
        return createWorkspaceWorkStores(context);
      },
    });
    registry.addScopedService({
      key: WORK_JOBS_SERVICE,
      scope: 'session',
      create: () => createSessionJobPool(),
      async dispose(value) {
        await (value as SessionJobPool).dispose();
      },
    });
    registry.addScopedService({
      key: WORK_EXECUTORS_SERVICE,
      scope: 'run',
      dependencies: [WORK_JOBS_SERVICE],
      async create(context, services) {
        if (context.level !== 'run') {
          throw new Error('执行者需要运行作用域。');
        }
        return createWorkExecutionHandle(
          context,
          await services.resolve<SessionJobPool>(WORK_JOBS_SERVICE),
        );
      },
    });
    registry.addRuntimeContext({ id: 'work.runtime', contribute });
  },
};
