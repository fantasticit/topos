/**
 * 模型优先绑定在外部任务上的样子：合成执行者、显式档位、直接在工作区根执行（见 `engines.ts`）。
 * 召唤与同伴建的绑定没有 `engineModel`，这里一概不碰它们。
 */
import type { ExternalAccess } from '../ports.js';
import type { ExternalSessionBinding } from '../session-binding.js';
import type { ExternalManager } from '../task-manager.js';
import type { DispatchExternalTask, ExternalPersona, ExternalTask } from '../task-types.js';
import { accessOfPermission, engineProfile, externalEngineOf } from './engines.js';

function samePersona(a: ExternalPersona | undefined, b: ExternalPersona | undefined): boolean {
  return a?.name === b?.name && a?.instructions === b?.instructions;
}

/**
 * 续作前把任务上的人格对齐到这一句平台交来的（召唤可能换了人、改了正文或撤了）。变了就作废原生
 * 会话：原生会话里的系统指令在会话内改不动（Claude 的系统提示在会话开始时定下），下一轮新建原生
 * 会话并按会话记录重建上下文。
 */
export async function retargetEnginePersona(
  manager: ExternalManager,
  binding: ExternalSessionBinding,
  taskId: string,
  persona: ExternalPersona | undefined,
): Promise<void> {
  await manager.repository.mutateOwned(
    taskId,
    binding.sessionId,
    binding.workspaceId,
    async (latest) => {
      if (samePersona(latest.persona, persona)) {
        return latest;
      }
      const at = Date.now();
      const next: { -readonly [K in keyof ExternalTask]: ExternalTask[K] } = {
        ...latest,
        revision: latest.revision + 1,
        updatedAt: at,
      };
      if (persona === undefined) {
        delete next.persona;
      } else {
        next.persona = { ...persona };
      }
      delete next.providerSessionId;
      if (latest.contextDelivery !== undefined) {
        next.contextDelivery = { ...latest.contextDelivery, invalidated: true };
      }
      return manager.repository.save(next, { kind: 'state', at, data: next });
    },
  );
}

/** 模型优先绑定开新任务时的三格；不是模型优先绑定返回 `undefined`。 */
export function engineDispatchFields(
  binding: ExternalSessionBinding,
  extraDirs: readonly string[] = [],
): Pick<DispatchExternalTask, 'profile' | 'access' | 'inPlace'> | undefined {
  const engineModel = binding.engineModel;
  const engine = engineModel === undefined ? undefined : externalEngineOf(engineModel.engineId);
  if (engineModel === undefined || engine === undefined) {
    return undefined;
  }
  // 附加目录（E8）：会话上这一轮可用的那几个，档位照旧决定能做什么。
  return {
    profile: engineProfile(engine, engineModel.model, engineModel.effort),
    access: {
      ...accessOfPermission(engineModel.permission),
      ...(extraDirs.length === 0 ? {} : { extraDirs: [...extraDirs] }),
    },
    inPlace: true,
  };
}

function sameAccess(a: ExternalAccess | undefined, b: ExternalAccess): boolean {
  return (
    a?.level === b.level &&
    a.nativeReview === b.nativeReview &&
    a.allowNetwork === b.allowNetwork &&
    (a.extraDirs ?? []).join('\0') === (b.extraDirs ?? []).join('\0')
  );
}

/**
 * 续作前把任务档位与模型对齐到绑定上这一句的（档位每句可变；按轮执行时同一引擎可换模型，留在原
 * 任务上续接原生会话）。任务指纹包含档位，改了之后这一句会重新走授权——引擎授权器按
 * 「引擎 × 工作区 × 档位」判断要不要弹卡（降档不问）。
 */
export async function retargetEngineAccess(
  manager: ExternalManager,
  binding: ExternalSessionBinding,
  taskId: string,
  extraDirs: readonly string[] = [],
): Promise<void> {
  const fields = engineDispatchFields(binding, extraDirs);
  if (fields?.access === undefined) {
    return;
  }
  const access = fields.access;
  await manager.repository.mutateOwned(
    taskId,
    binding.sessionId,
    binding.workspaceId,
    async (latest) => {
      // 推理强度每句可变，换了也要把档案对齐（续作这一句即按新强度传参）。
      const sameProfile =
        latest.profile.id === fields.profile.id && latest.profile.effort === fields.profile.effort;
      if (sameAccess(latest.access, access) && sameProfile) {
        return latest;
      }
      const at = Date.now();
      const next = {
        ...latest,
        access,
        ...(sameProfile ? {} : { profile: fields.profile }),
        revision: latest.revision + 1,
        updatedAt: at,
      };
      return manager.repository.save(next, { kind: 'state', at, data: next });
    },
  );
}
