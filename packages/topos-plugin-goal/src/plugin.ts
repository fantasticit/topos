import {
  backgroundServiceContribution,
  controlContribution,
  toolExtensionContribution,
  type PluginRegistrar,
  type ToposPluginModule,
} from '@topos/plugin-node-api';
import type { ToolExtension } from '@topos/core';
import { asRecord, requiredString } from '@topos/core/plugin-control';
import { goalEntry, recoverGoals, tickGoals, closeGoals } from './runtime.js';
import type { GoalVerdict, SetGoalInput } from './types.js';
const METHODS = [
  'goal.read',
  'goal.set',
  'goal.pause',
  'goal.resume',
  'goal.clear',
  'goal.complete',
];
const control = controlContribution(
  METHODS,
  async (context, method, params) => {
    const { runtime, userId, agent } = context;
    if (
      runtime === undefined ||
      userId === undefined ||
      agent === undefined ||
      context.sessions?.exists === undefined
    ) {
      throw new Error('当前宿主未提供持续执行所需能力，请打开任务后重试。');
    }
    const ref = {
      workspaceId: requiredString(params, 'workspaceId'),
      sessionId: requiredString(params, 'sessionId'),
    };
    if (!(await context.sessions.exists(ref.workspaceId, ref.sessionId))) {
      throw new Error('任务不存在或已归档，请重新选择任务。');
    }
    context.signal?.throwIfAborted();
    const controller = goalEntry(runtime, userId, ref, agent)!.controller;
    if (method === 'goal.read') {
      return controller.read();
    }
    if (method === 'goal.set') {
      const input = asRecord(params.value, 'value') as unknown as SetGoalInput;
      if (context.models === undefined) {
        throw new Error('尚未连接可用模型，请先配置模型来源。');
      }
      await context.models.require(input.modelProfileId);
      return controller.set(input);
    }
    if (method === 'goal.resume') {
      return controller.resume(params.expectedRevision as number);
    }
    if (method === 'goal.pause') {
      return controller.pause();
    }
    if (method === 'goal.complete') {
      return controller.complete();
    }
    return controller.clear();
  },
  { dataScope: 'user' },
);
const tools: ToolExtension = ({ run }) => {
  const workspace = run.session.workspace;
  const ref = { workspaceId: workspace.workspaceId, sessionId: run.session.sessionId };
  const entry = goalEntry(workspace.process, workspace.userId, ref);
  if (entry === undefined) {
    return [];
  }
  return [
    {
      name: 'goal_status',
      description:
        '报告当前持续目标的结构化状态。仅当本轮来自目标执行时可用；continue 继续，complete 完成，blocked 阻塞。',
      inputSchema: {
        type: 'object',
        properties: {
          status: { type: 'string', enum: ['continue', 'complete', 'blocked'] },
          generation: { type: 'integer' },
        },
        required: ['status', 'generation'],
        additionalProperties: false,
      },
      security: { effect: 'write' },
      async execute(raw) {
        run.signal.throwIfAborted();
        const params = asRecord(raw, 'input');
        const state = await entry.controller.read();
        const inputId = entry.agent.session(ref.sessionId)?.activeInputId;
        if (state === null || inputId === undefined || state.lastInputId !== inputId) {
          return { ok: false, output: '当前轮次不属于目标执行，目标保持不变。' };
        }
        await entry.controller.verdict(
          inputId,
          params.status as GoalVerdict,
          params.generation as number,
        );
        return { ok: true, output: '目标状态已记录，将在本轮结束后核对。' };
      },
    },
  ];
};
const background = backgroundServiceContribution(async (context) => {
  const { runtime, userId, agent } = context;
  if (runtime === undefined || userId === undefined || agent === undefined) {
    throw new Error('持续目标后台能力不可用，请使用支持本机持续执行的宿主。');
  }
  await recoverGoals(runtime, userId, agent);
  const stop = agent.subscribe((event) => {
    if (event.type === 'status' && event.stopped === true && event.sessionId !== undefined) {
      const session = agent.session(event.sessionId);
      if (session !== undefined) {
        void goalEntry(runtime, userId, {
          workspaceId: session.workspaceId,
          sessionId: event.sessionId,
        })
          ?.controller.pause()
          .catch(() => closeGoals(runtime, userId));
      }
      return;
    }
    if (event.type === 'status') {
      void tickGoals(runtime, userId, event.sessionId).catch(() => closeGoals(runtime, userId));
    }
  });
  return {
    async close() {
      stop();
      await closeGoals(runtime, userId);
    },
  };
});
const plugin: ToposPluginModule = {
  activate(registrar: PluginRegistrar) {
    registrar.register(
      'surface',
      'goal-controls',
      Object.freeze({
        definition: {
          id: 'goal-controls',
          capabilityId: 'goal',
          slot: 'composer-addon',
          layout: 'inline',
          title: '持续目标',
          icon: 'target',
        },
        entry: 'dist/surface-app/embedded.js',
        export: 'mountPluginSurface',
      }),
    );
    for (const method of METHODS) {
      registrar.register('control', method, control);
    }
    registrar.register('tool', 'goal_status', toolExtensionContribution(tools));
    registrar.register('background-service', 'goal-controller', background);
  },
};
export default plugin;
