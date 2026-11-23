import { prepareWorkspace } from './workspace.mjs';
import { grade } from './grade.mjs';

function stageStop(result) {
  if (result.reason !== undefined) {
    return result.reason;
  }
  if (result.terminal !== 'ok' || result.exitCode !== 0) {
    return result.terminal && result.terminal !== 'ok' ? result.terminal : 'agent-error';
  }
  return 'ok';
}

function validIdentifier(value) {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]+$/.test(value);
}

export function validateSuite(tasks) {
  const ids = new Set();
  if (!Array.isArray(tasks) || tasks.length === 0) {
    throw new Error('任务集为空');
  }
  for (const task of tasks) {
    if (!validIdentifier(task.id) || ids.has(task.id)) {
      throw new Error('任务 ID 无效或重复');
    }
    ids.add(task.id);
    if (
      typeof task.fixture !== 'string' ||
      !task.category ||
      !Array.isArray(task.stages) ||
      task.stages.length === 0
    ) {
      throw new Error(`任务 ${task.id} 缺少起始仓库、分类或阶段`);
    }
    for (const stage of task.stages) {
      if (
        typeof stage.prompt !== 'string' ||
        !stage.prompt.trim() ||
        !Array.isArray(stage.probes) ||
        stage.probes.length === 0
      ) {
        throw new Error(`任务 ${task.id} 存在没有提示或没有独立验收的阶段`);
      }
      for (const probe of stage.probes) {
        const json = Object.hasOwn(probe, 'input') && Object.hasOwn(probe, 'expected');
        const script = typeof probe.script === 'string' && probe.script.length > 0;
        if (typeof probe.name !== 'string' || json === script) {
          throw new Error(`任务 ${task.id} 的验收必须提供 JSON 期望或外部校验脚本`);
        }
      }
    }
  }
  return tasks;
}

export function schedule(tasks, repeats, engines) {
  return Array.from({ length: repeats }, (_, rep) =>
    tasks.flatMap((task, index) => {
      const offset = (index + rep) % engines.length;
      const order = [...engines.slice(offset), ...engines.slice(0, offset)];
      return order.map((engine) => ({ task, engine, repeat: rep + 1 }));
    }),
  ).flat();
}

export async function runTrial({ task, engine, repeat, execute, timeoutMs }) {
  const workspace = await prepareWorkspace(task.fixture);
  const stages = [];
  const probes = [];
  let sessionId;
  try {
    for (const [index, stage] of task.stages.entries()) {
      probes.push(...stage.probes);
      const result = await execute({ prompt: stage.prompt, workspace, sessionId, timeoutMs });
      const status = stageStop(result);
      const checks = await grade(workspace.files, probes);
      stages.push({
        index: index + 1,
        status,
        checks,
        passed: status === 'ok' && checks.every((check) => check.passed),
        wallMs: result.wallMs,
        ...(result.queueMs === undefined ? {} : { queueMs: result.queueMs }),
        usage: result.usage ?? null,
        tools: result.tools ?? null,
        toolFailures: result.toolFailures ?? null,
        toolStats: result.toolStats,
        stdoutSkippedLines: result.stdoutSkippedLines,
        errorCode:
          typeof result.errorCode === 'string' && /^[a-zA-Z0-9_.-]+$/.test(result.errorCode)
            ? result.errorCode
            : undefined,
      });
      // 续跑只允许沿已打开的会话继续，CLI 路由异常须显式暴露。
      if (
        sessionId !== undefined &&
        result.sessionId !== undefined &&
        result.sessionId !== sessionId
      ) {
        stages.at(-1).status = 'session-mismatch';
        stages.at(-1).passed = false;
        break;
      }
      sessionId ??= result.sessionId;
      if (status !== 'ok' || sessionId === undefined) {
        break;
      }
    }
    return {
      type: 'trial',
      engine,
      repeat,
      caseId: task.id,
      category: task.category,
      stages,
      expectedStages: task.stages.length,
      passed: stages.length === task.stages.length && stages.every((stage) => stage.passed),
      wallMs: stages.reduce((ms, stage) => ms + stage.wallMs, 0),
      queueMs: stages.reduce((ms, stage) => ms + (stage.queueMs ?? 0), 0),
    };
  } finally {
    await workspace.clean();
  }
}
