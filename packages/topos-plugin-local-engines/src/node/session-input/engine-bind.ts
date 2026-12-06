/**
 * **按轮执行的引擎绑定**（模型优先）：用户在模型菜单里选了本插件的引擎行，平台把选择交给本插件
 * （`PluginSessionInput.engine`），这一句由所选引擎执行。会话归属不变：已有对话的会话（主模型或
 * 别的引擎答过）照样能点，历史由投递包补给引擎（`task-input.ts`）。
 *
 * - 没有绑定时以这一句落一份模型优先绑定；已有绑定时换用所选引擎（会话 × 引擎各留一份任务，
 *   `session-binding.ts` 的 `activateEngine`），同一引擎换模型留在原任务上。
 * - 执行目录是工作区根（经平台交来的会话上下文取，不自拼路径），不建隔离目录（用户裁决：直接在
 *   工作区改）。
 * - **不写归属事实**：按轮认领，不要求平台持有会话。
 * - 调用方须在会话提交锁内调用，并发的两句首句因此只落一份绑定（E7）。
 */
import { realpath, stat } from 'node:fs/promises';

import type { PluginSessionEngineSelection } from '@topos/plugin-contract';
import type { PluginSessionRef } from '@topos/plugin-node-api';

import { EFFORT_NAME } from '../../engine/engine-models.js';
import { engineProfile, externalEngineOf, modelOfRef } from '../../engine/engines.js';
import { adoptExtraDirsDraft } from '../../extra-dirs.js';
import {
  activateEngine,
  bindExternalSession,
  BINDING_NOT_REPLACEABLE,
  readExternalBinding,
  type ExternalEngineModel,
  type ExternalSessionBinding,
} from '../../session-binding.js';
import type { ExternalSessionInputContext } from './context.js';

/** 选择本身不成立（不认识的引擎、引用与引擎不符、引擎不支持的档位）：沿用「不能替换」那一句拒收。 */
function invalidSelection(): never {
  throw new Error(BINDING_NOT_REPLACEABLE);
}

async function workspaceRoot(root: string): Promise<string> {
  const target = await realpath(root);
  if (!(await stat(target)).isDirectory()) {
    throw new Error('请选择现有项目目录。');
  }
  return target;
}

/** 校验选择并给出绑定里的那一格；档位必须在该引擎的静态上限之内，不升不降。 */
export function engineModelOf(selection: PluginSessionEngineSelection) {
  const engine = externalEngineOf(selection.engineId);
  const model = engine === undefined ? undefined : modelOfRef(engine, selection.ref);
  if (
    engine === undefined ||
    model === undefined ||
    !engine.permissionLevels.includes(selection.permission)
  ) {
    return invalidSelection();
  }
  return { engine, engineModel: withEffort(engine.id, selection, model, selection.thinking) };
}

/**
 * 绑定里的那一格。推理强度是引擎行自报的档名、原样交回；不合文法的当没选（程序默认），
 * 不拒这一句。
 */
function withEffort(
  engineId: string,
  selection: Pick<PluginSessionEngineSelection, 'ref' | 'permission'>,
  model: string,
  thinking: string | undefined,
): ExternalEngineModel {
  const effort = thinking !== undefined && EFFORT_NAME.test(thinking) ? thinking : undefined;
  return {
    engineId,
    ref: selection.ref,
    model,
    permission: selection.permission,
    ...(effort === undefined ? {} : { effort }),
  };
}

/**
 * 认领时的绑定快照（在会话提交锁内）：没有引擎选择就原样返回；有选择而没有绑定就落一份绑定；
 * 已有绑定而所选引擎或模型不同就换用所选的（按轮执行）。没有 `engineModel` 的旧绑定不被引擎选择改写。
 */
export async function routedEngineBinding(
  host: ExternalSessionInputContext,
  session: PluginSessionRef,
  binding: ExternalSessionBinding | undefined,
  selection: PluginSessionEngineSelection | undefined,
): Promise<ExternalSessionBinding | undefined> {
  if (selection === undefined) {
    return binding;
  }
  if (binding === undefined) {
    return bindEngineModelSession(host, session, selection);
  }
  const { engine, engineModel } = engineModelOf(selection);
  if (binding.engineModel === undefined) {
    throw new Error(BINDING_NOT_REPLACEABLE);
  }
  if (
    binding.engineModel.engineId === engineModel.engineId &&
    binding.engineModel.model === engineModel.model
  ) {
    return binding;
  }
  // 换引擎或换模型：档位仍按这一句确认送出后再写回（`retargetEnginePermission`），这里沿用绑定上的。
  const previous = binding.engineModel;
  return activateEngine(host.docs, binding, {
    agent: engineProfile(engine, engineModel.model).id,
    engineModel: withEffort(
      engine.id,
      { ref: engineModel.ref, permission: previous.permission },
      engineModel.model,
      previous.effort,
    ),
  });
}

/**
 * 平台确认送出这一句之后，把这一句的档位写回绑定（档位每句可变）。被作废的一句不会走到这里。
 * 重读一次绑定再写：认领之后直发提交器可能已补记了任务标识。
 */
export async function retargetEnginePermission(
  host: ExternalSessionInputContext,
  session: PluginSessionRef,
  selection: PluginSessionEngineSelection | undefined,
): Promise<void> {
  if (selection === undefined) {
    return;
  }
  const current = await readExternalBinding(host.docs, session.sessionId, {
    userId: host.userId,
    workspaceId: session.workspaceId,
  });
  const engineModel = current?.engineModel;
  if (current === undefined || engineModel === undefined) {
    return;
  }
  // 档位与推理强度都是每句可变的，这一句的两格一起写回。
  const picked = engineModelOf(selection).engineModel;
  if (engineModel.permission !== picked.permission || engineModel.effort !== picked.effort) {
    await bindExternalSession(host.docs, {
      ...current,
      engineModel: withEffort(engineModel.engineId, picked, engineModel.model, picked.effort),
    });
  }
}

export async function bindEngineModelSession(
  host: ExternalSessionInputContext,
  session: PluginSessionRef,
  selection: PluginSessionEngineSelection,
): Promise<ExternalSessionBinding> {
  const { engine, engineModel } = engineModelOf(selection);
  const runtime = host.runtime();
  await runtime.ready;
  const owner = await runtime.openSession(session.workspaceId, session.sessionId);
  const binding: ExternalSessionBinding = {
    engine: 'external',
    userId: host.userId,
    workspaceId: session.workspaceId,
    sessionId: session.sessionId,
    agent: engineProfile(engine, engineModel.model).id,
    project: await workspaceRoot(owner.workspace.scope.root),
    engineModel,
  };
  await bindExternalSession(host.docs, binding);
  // 新任务在输入框里先加的附加目录（E8）记在工作区草稿里：第一次绑定时收进这条会话。
  await adoptExtraDirsDraft(host.docs, {
    userId: host.userId,
    workspaceId: session.workspaceId,
    sessionId: session.sessionId,
  });
  return binding;
}
