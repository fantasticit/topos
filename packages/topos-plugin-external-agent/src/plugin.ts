import {
  agentExtensionContribution,
  type PluginRegistrar,
  type ToposPluginModule,
} from '@topos/plugin-node-api';
import { WORK_EXECUTOR_SLOT } from '@topos/plugin-work';

import { EXTERNAL_AGENT_NAMESPACE } from './config.js';
import { SURFACE_IDS } from './surface/ids.js';
import { EXTERNAL_MESSAGE_EVENT, EXTERNAL_RESULT_EVENT } from './session-events.js';
import { externalAgentReplayEntry } from './event-replay.js';
import { externalAgentExtension, externalPromptDir } from './runtime.js';
import { externalAgentInputTransform } from './input-transform.js';
import { createExternalPluginLifecycle } from './plugin-lifecycle.js';
import {
  EXTERNAL_SESSION_INPUT_ID,
  EXTERNAL_SESSION_PROJECTION_ID,
  externalSessionInputContribution,
  externalSessionProjection,
} from './node/session-input/index.js';
import { externalAgentRunContribution } from './run-contribution.js';
import { createExternalAgentWorkExecutorProvider } from './work-executor.js';
import { externalMemberRuntime, TEAM_MEMBER_RUNTIMES_SLOT } from './member-runtime.js';
import { externalAgentCliCommand } from './node/cli-command.js';
import {
  createExternalProfileCheckContributions,
  EXTERNAL_PROFILE_CHECK_SERVICE,
} from './node/profile-check-control.js';
import { EXTERNAL_AGENT_CONTROL_METHODS, externalAgentControl } from './control.js';
import { EXTERNAL_READINESS_METHOD, externalReadinessControl } from './readiness.js';
import {
  createExternalEngineQuotaControl,
  EXTERNAL_ENGINE_QUOTA_METHODS,
} from './quota/engine-quota-control.js';
import { createExternalTaskControl, EXTERNAL_AGENT_TASK_CONTROL_METHODS } from './task-control.js';
import { createExternalMonitorControl, EXTERNAL_MONITOR_METHOD } from './monitor-control.js';
import {
  createExternalSessionBindControl,
  EXTERNAL_SESSION_BIND_METHOD,
} from './session-bind-control.js';
import { createExternalMonitorTopic, EXTERNAL_MONITOR_TOPIC } from './monitor-topic.js';
import {
  EXTERNAL_CANCEL_TOOL_NAME,
  EXTERNAL_DISPATCH_TOOL_NAME,
  EXTERNAL_INSPECT_TOOL_NAME,
  EXTERNAL_LIST_TOOL_NAME,
  EXTERNAL_SEND_TOOL_NAME,
  EXTERNAL_WAIT_TOOL_NAME,
} from './tools.js';

/** 清单里每一块界面对应的构建产物（`vite.surface.config.ts` 的入口名）。 */
const SURFACE_ENTRIES = [
  [SURFACE_IDS.runtimes, 'center'],
  [SURFACE_IDS.conversationSettings, 'settings'],
  [SURFACE_IDS.runs, 'runs'],
  [SURFACE_IDS.taskDetails, 'details'],
  [SURFACE_IDS.turnFooter, 'turn'],
  [SURFACE_IDS.grantRow, 'grant'],
  [SURFACE_IDS.sessionIdentity, 'identity'],
  [SURFACE_IDS.sessionDirectory, 'directory'],
] as const;

const TOOL_NAMES = [
  EXTERNAL_LIST_TOOL_NAME,
  EXTERNAL_DISPATCH_TOOL_NAME,
  EXTERNAL_SEND_TOOL_NAME,
  EXTERNAL_INSPECT_TOOL_NAME,
  EXTERNAL_WAIT_TOOL_NAME,
  EXTERNAL_CANCEL_TOOL_NAME,
] as const;

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    const lifecycle = createExternalPluginLifecycle();
    const taskControl = createExternalTaskControl(lifecycle.controlRuntimeFor);
    const monitorControl = createExternalMonitorControl(lifecycle.controlRuntimeFor);
    const monitorTopic = createExternalMonitorTopic(lifecycle.controlRuntimeFor);
    // Codex 列模型先用该用户常驻 app-server 上的目录（P2-6），没有才起一次性检查进程。
    const profileCheck = createExternalProfileCheckContributions((engine) =>
      lifecycle.currentControlRuntime()?.readHostedEngineModels(engine),
    );
    const agent = agentExtensionContribution(
      externalAgentExtension(lifecycle.runtimeFor, lifecycle.sessionFactoryFor),
    );
    for (const toolId of TOOL_NAMES) {
      registrar.register('tool', toolId, agent);
    }
    registrar.register('prompt', 'external-agent', externalPromptDir());
    const externalEvent = Object.freeze({
      replayEntry: externalAgentReplayEntry,
    });
    registrar.register('event', EXTERNAL_MESSAGE_EVENT, externalEvent);
    registrar.register('event', EXTERNAL_RESULT_EVENT, externalEvent);
    registrar.register('interceptor', EXTERNAL_AGENT_NAMESPACE, agent);
    registrar.register('input-transform', 'external-agent-mention', externalAgentInputTransform);
    registrar.register('lifecycle', 'external-runtime', lifecycle.contribution);
    registrar.register(
      'session-input',
      EXTERNAL_SESSION_INPUT_ID,
      externalSessionInputContribution(
        lifecycle.currentSessionInputs,
        lifecycle.currentSummonPorts,
      ),
    );
    registrar.register(
      'session-projection',
      EXTERNAL_SESSION_PROJECTION_ID,
      externalSessionProjection(
        lifecycle.sessionInputsFor,
        registrar.manifest.declares?.brandIcons,
      ),
    );
    registrar.register(
      'run',
      'external-runtime',
      externalAgentRunContribution(lifecycle.ensureRuntime),
    );
    registrar.register(
      'consumed-slot',
      WORK_EXECUTOR_SLOT,
      createExternalAgentWorkExecutorProvider(lifecycle.runtimeFor),
    );
    // 团队成员里由本机命令行执行的那几位（G7 成员运行时槽）。
    registrar.register(
      'consumed-slot',
      TEAM_MEMBER_RUNTIMES_SLOT,
      externalMemberRuntime(lifecycle.currentControlRuntime, lifecycle.currentSummonPorts),
    );
    registrar.register(
      'background-service',
      EXTERNAL_PROFILE_CHECK_SERVICE,
      profileCheck.background,
    );
    for (const method of EXTERNAL_AGENT_CONTROL_METHODS) {
      registrar.register('control', method, externalAgentControl);
    }
    for (const method of EXTERNAL_AGENT_TASK_CONTROL_METHODS) {
      registrar.register('control', method, taskControl);
    }
    registrar.register('control', EXTERNAL_MONITOR_METHOD, monitorControl);
    registrar.register(
      'control',
      EXTERNAL_SESSION_BIND_METHOD,
      createExternalSessionBindControl(lifecycle.bindPortsFor),
    );
    // 档案检查与两款引擎的列模型（清单 `sessionEngines[].models`）共用检查请求的进程监管器。
    for (const method of profileCheck.methods) {
      registrar.register('control', method, profileCheck.control);
    }
    // 引擎来源额度（清单 `sessionEngines[].quota`）：看用户运行时里的活动会话，所以挂在用户作用域。
    const engineQuota = createExternalEngineQuotaControl(lifecycle.controlRuntimeFor);
    for (const method of EXTERNAL_ENGINE_QUOTA_METHODS) {
      registrar.register('control', method, engineQuota);
    }
    // 「插件」页卡片的就绪自报（只读落盘的检查结论，不起子进程）。
    registrar.register('control', EXTERNAL_READINESS_METHOD, externalReadinessControl);
    registrar.register('topic', EXTERNAL_MONITOR_TOPIC, monitorTopic);
    registrar.register('cli-command', 'external-agent', externalAgentCliCommand);
    // route 页面与平台同文档组合；其余细粒度界面仍由 iframe 隔离。
    for (const [id, entry] of SURFACE_ENTRIES) {
      registrar.register(
        'surface',
        id,
        id === SURFACE_IDS.runtimes
          ? Object.freeze({
              entry: 'dist/surface-app/embedded.js',
              export: 'mountPluginSurface',
            })
          : Object.freeze({ entry: `dist/surface-app/${entry}.html` }),
      );
    }
  },
});

export default plugin;
