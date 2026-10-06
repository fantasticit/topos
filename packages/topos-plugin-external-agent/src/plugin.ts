import {
  agentExtensionContribution,
  type PluginRegistrar,
  type ToposPluginModule,
} from '@topos/plugin-node-api';
import { WORK_EXECUTOR_SLOT } from '@topos/plugin-work';

import { EXTERNAL_AGENT_NAMESPACE } from './config.js';
import { EXTERNAL_MESSAGE_EVENT } from './conversation-message.js';
import { EXTERNAL_RESULT_EVENT, projectExternalResult } from './delivery.js';
import { externalAgentReplayEntry } from './event-replay.js';
import { externalAgentExtension, externalPromptDir } from './runtime.js';
import { externalAgentInputTransform } from './input-transform.js';
import { createExternalPluginLifecycle } from './plugin-lifecycle.js';
import { externalAgentRunContribution } from './run-contribution.js';
import { createExternalAgentWorkExecutorProvider } from './work-executor.js';
import { externalAgentCliCommand } from './node/cli-command.js';
import { externalLegacyRunCompatibility } from './node/legacy-run.js';
import {
  createExternalProfileCheckContributions,
  EXTERNAL_PROFILE_CHECK_METHOD,
  EXTERNAL_PROFILE_CHECK_SERVICE,
} from './node/profile-check-control.js';
import { EXTERNAL_AGENT_CONTROL_METHODS, externalAgentControl } from './control.js';
import { createExternalTaskControl, EXTERNAL_AGENT_TASK_CONTROL_METHODS } from './task-control.js';
import { createExternalMonitorControl, EXTERNAL_MONITOR_METHOD } from './monitor-control.js';
import { createExternalMonitorTopic, EXTERNAL_MONITOR_TOPIC } from './monitor-topic.js';
import {
  EXTERNAL_CANCEL_TOOL_NAME,
  EXTERNAL_DISPATCH_TOOL_NAME,
  EXTERNAL_INSPECT_TOOL_NAME,
  EXTERNAL_LIST_TOOL_NAME,
  EXTERNAL_SEND_TOOL_NAME,
  EXTERNAL_WAIT_TOOL_NAME,
} from './tools.js';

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
    const profileCheck = createExternalProfileCheckContributions();
    const agent = agentExtensionContribution(externalAgentExtension(lifecycle.runtimeFor));
    for (const toolId of TOOL_NAMES) {
      registrar.register('tool', toolId, agent);
    }
    registrar.register('prompt', 'external-agent', externalPromptDir());
    const externalEvent = Object.freeze({
      project: projectExternalResult,
      replayEntry: externalAgentReplayEntry,
    });
    registrar.register('event', EXTERNAL_MESSAGE_EVENT, externalEvent);
    registrar.register('event', EXTERNAL_RESULT_EVENT, externalEvent);
    registrar.register('interceptor', EXTERNAL_AGENT_NAMESPACE, agent);
    registrar.register('input-transform', 'external-agent-mention', externalAgentInputTransform);
    registrar.register('lifecycle', 'external-runtime', lifecycle.contribution);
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
    registrar.register('control', EXTERNAL_PROFILE_CHECK_METHOD, profileCheck.control);
    registrar.register('topic', EXTERNAL_MONITOR_TOPIC, monitorTopic);
    registrar.register('cli-command', 'external-agent', externalAgentCliCommand);
    registrar.register(
      'legacy-cli-compatibility',
      'external-run-v1',
      externalLegacyRunCompatibility,
    );
  },
});

export default plugin;
