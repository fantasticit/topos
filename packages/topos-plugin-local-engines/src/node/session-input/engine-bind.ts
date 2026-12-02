/**
 * **首句即绑定**（模型优先）：用户在模型菜单里选了本插件的引擎行，平台把选择交给本插件
 * （`PluginSessionInput.engine`）。没有绑定时以这一句落一份模型优先绑定，之后整条会话由本插件持有。
 *
 * - 空会话判据与宿主一致：**日志里没有 `user.message`**（`topos-host/src/session-empty.ts`）。新会话
 *   可能已有 `session.started`，按记录条数判会误拒（`slices/p1-0.md` §3 E1）。认领时本句尚未写入
 *   日志，所以不会把自己算进去。
 * - 执行目录是工作区根（经平台交来的会话上下文取，不自拼路径），不建隔离目录（用户裁决：直接在
 *   工作区改）。
 * - **不自写归属事实**：认领结果带 `holdSession`，归属由平台写且只写一次（E6）。
 * - 调用方须在会话提交锁内调用，并发的两句首句因此只落一份绑定（E7）。
 */
import { realpath, stat } from 'node:fs/promises';

import type { PluginSessionEngineSelection } from '@topos/plugin-contract';
import type { PluginSessionRef } from '@topos/plugin-node-api';

import { engineProfile, externalEngineOf, modelOfRef } from '../../engine/engines.js';
import {
  bindExternalSession,
  BINDING_NOT_REPLACEABLE,
  readExternalBinding,
  type ExternalSessionBinding,
} from '../../session-binding.js';
import type { ExternalSessionInputContext } from './context.js';

/** 已有原生会话的会话不能再换引擎：只能新开一条。 */
export const SESSION_NOT_EMPTY = '已有原生会话不能切换执行引擎，请创建新会话。';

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
  return {
    engine,
    engineModel: {
      engineId: engine.id,
      ref: selection.ref,
      model,
      permission: selection.permission,
    },
  };
}

/**
 * 认领时的绑定快照（在会话提交锁内）：没有引擎选择就原样返回；有选择而没有绑定就首句绑定；
 * 已有绑定则引擎与模型必须一致（召唤与同伴建的旧绑定不被引擎选择改写）。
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
  const { engineModel } = engineModelOf(selection);
  if (
    binding.engineModel?.engineId !== engineModel.engineId ||
    binding.engineModel.model !== engineModel.model
  ) {
    throw new Error(BINDING_NOT_REPLACEABLE);
  }
  return binding;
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
  if (engineModel.permission !== selection.permission) {
    await bindExternalSession(host.docs, {
      ...current,
      engineModel: { ...engineModel, permission: engineModelOf(selection).engineModel.permission },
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
  const records = await owner.log.records();
  if (records.some((record) => record.value.type === 'user.message')) {
    throw new Error(SESSION_NOT_EMPTY);
  }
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
  return binding;
}
