/**
 * **模型优先会话的授权：引擎 × 工作区 × 档位一次**（用户裁决，`specs/engine/boundary.md`
 * 「P1/P2 取舍」；卡片文字逐字取自 `slices/copy-drafts-p1-p3.md` A.3 获批推荐稿）。
 *
 * - 某工作区第一次用某引擎、以「只读 / 越界询问 / 自动」之一执行时弹一次；之后同档与更低档不再问，
 *   升档再问一次。
 * - 「完全放行」不弹本卡：权限菜单里已有二次确认（S10），确认即记作该工作区该档的授权。
 * - 同意记录在本插件自己的工作区数据下（持久，重启后仍有效）。本机程序更新后的重授由宿主程序
 *   授权兜住（摘要变化即拒启动，走 P0-A 的 N18/N19），这里不另记摘要。
 */
import type { DocStore, InputRequest, InputResponder } from '@topos/core';
import type { SessionEnginePermission } from '@topos/plugin-contract';

import { workspacePrefix, type ExternalScope } from '../scope.js';
import type { AuthorizeTask, TaskAuthorization } from '../task-types.js';
import {
  engineOfProvider,
  permissionOfAccess,
  permissionRank,
  type ExternalEngine,
} from './engines.js';

export interface EngineConsentScope extends ExternalScope {
  readonly docs: DocStore;
}

type ConsentRecord = Readonly<Record<string, SessionEnginePermission>>;

function consentKey(scope: ExternalScope): string {
  return `${workspacePrefix(scope)}/engine-consents.json`;
}

async function readConsents(scope: EngineConsentScope): Promise<ConsentRecord> {
  const raw = await scope.docs.read(consentKey(scope));
  if (raw === null) {
    return {};
  }
  const value = JSON.parse(raw) as unknown;
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as ConsentRecord)
    : {};
}

function covers(granted: SessionEnginePermission | undefined, wanted: SessionEnginePermission) {
  return granted !== undefined && permissionRank(granted) >= permissionRank(wanted);
}

/** 只升不降：已记的是更高档时保持不变。 */
async function recordConsent(
  scope: EngineConsentScope,
  engineId: string,
  permission: SessionEnginePermission,
): Promise<void> {
  const write = async () => {
    const current = await readConsents(scope);
    if (!covers(current[engineId], permission)) {
      await scope.docs.write(
        consentKey(scope),
        JSON.stringify({ ...current, [engineId]: permission }),
      );
    }
  };
  if (scope.docs.runExclusive === undefined) {
    throw new Error('会话绑定需要互斥存储。');
  }
  await scope.docs.runExclusive(consentKey(scope), write);
}

const LEVEL_NAMES: Readonly<Record<SessionEnginePermission, string>> = {
  'read-only': '只读',
  'ask-outside': '越界询问',
  'native-auto': '自动',
  full: '完全放行',
};

function levelSentence(engine: string, permission: SessionEnginePermission): string {
  if (permission === 'read-only') {
    return `${engine} 只能读取此工作区内的文件，不会修改文件。`;
  }
  return permission === 'native-auto'
    ? `${engine} 可以读取和修改此工作区内的文件并执行命令；超出工作区的操作由本机程序自动审查，必要时仍需确认。`
    : `${engine} 可以读取和修改此工作区内的文件并执行命令；超出工作区的操作不会自动执行。`;
}

/** 获批推荐稿 A.3：标题、四行事实、档位说明与有效范围句；按钮沿用既有两项。 */
export function engineAuthorizationRequest(
  engine: ExternalEngine,
  request: TaskAuthorization,
  permission: SessionEnginePermission,
): InputRequest {
  const { task } = request;
  const name = engine.title;
  const details = [
    `程序：${name}（${task.profile.command}）`,
    `模型：${task.profile.model ?? ''}`,
    `工作区：${task.directory.project}`,
    `权限：${LEVEL_NAMES[permission]}`,
  ].join('  \n');
  return {
    type: 'input',
    prompt: `授权 ${name} 在此工作区执行\n\n${details}\n\n${levelSentence(name, permission)}\n此授权对 ${name} 在此工作区持续有效，改用更低的权限档位时不再询问；本机程序更新后需重新授权。`,
    choices: [
      { id: 'reject', label: '暂不执行' },
      { id: 'authorize-task', label: '授权并执行' },
    ],
  };
}

export function engineTaskAuthorizer(
  ask: InputResponder | undefined,
  scope: EngineConsentScope,
  signal?: AbortSignal,
): AuthorizeTask {
  return async (request) => {
    const engine = engineOfProvider(request.task.profile.provider);
    if (engine === undefined || signal?.aborted === true) {
      return false;
    }
    const permission = permissionOfAccess(request.task.access);
    if (covers((await readConsents(scope))[engine.id], permission)) {
      return true;
    }
    if (permission !== 'full') {
      if (ask === undefined) {
        return false;
      }
      const answer = await ask(engineAuthorizationRequest(engine, request, permission), {
        signal,
      });
      if (
        signal?.aborted ||
        answer.outcome !== 'answered' ||
        answer.choiceId !== 'authorize-task'
      ) {
        return false;
      }
    }
    await recordConsent(scope, engine.id, permission);
    return true;
  };
}
