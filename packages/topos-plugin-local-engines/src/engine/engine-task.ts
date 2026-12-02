/**
 * 模型优先绑定在外部任务上的样子：合成执行者、显式档位、直接在工作区根执行（见 `engines.ts`）。
 * 召唤与同伴建的绑定没有 `engineModel`，这里一概不碰它们。
 */
import type { ExternalAccess } from '../ports.js';
import type { ExternalSessionBinding } from '../session-binding.js';
import type { ExternalManager } from '../task-manager.js';
import type { DispatchExternalTask } from '../task-types.js';
import { accessOfPermission, engineProfile, externalEngineOf } from './engines.js';

/** 模型优先绑定开新任务时的三格；不是模型优先绑定返回 `undefined`。 */
export function engineDispatchFields(
  binding: ExternalSessionBinding,
): Pick<DispatchExternalTask, 'profile' | 'access' | 'inPlace'> | undefined {
  const engineModel = binding.engineModel;
  const engine = engineModel === undefined ? undefined : externalEngineOf(engineModel.engineId);
  if (engineModel === undefined || engine === undefined) {
    return undefined;
  }
  return {
    profile: engineProfile(engine, engineModel.model),
    access: accessOfPermission(engineModel.permission),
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
): Promise<void> {
  const fields = engineDispatchFields(binding);
  if (fields?.access === undefined) {
    return;
  }
  const access = fields.access;
  await manager.repository.mutateOwned(
    taskId,
    binding.sessionId,
    binding.workspaceId,
    async (latest) => {
      const sameProfile = latest.profile.id === fields.profile.id;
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
