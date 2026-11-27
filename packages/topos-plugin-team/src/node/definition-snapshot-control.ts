import { createHash } from 'node:crypto';
import type { WorkspaceContext } from '@topos/core';
import { ControlError, requiredString } from '@topos/core/plugin-control';
import { controlContribution } from '@topos/plugin-node-api';
import { controlWorkspaceOf } from './control-workspace.js';
import { teamSummonProvider } from './summon-catalog.js';

export const DEFINITION_SNAPSHOT_METHODS = ['team.definitions.snapshot'] as const;

/** 定义所有者返回固定正文；调用方只能保存自己的副本，不取得源存储路径。 */
export function definitionSnapshotControl(
  instructions: (workspace: WorkspaceContext, id: string, body: string) => Promise<string>,
) {
  return controlContribution(DEFINITION_SNAPSHOT_METHODS, async (context, _method, params) => {
    const workspace = await controlWorkspaceOf(context, params);
    const definitionId = requiredString(params, 'definitionId');
    const resolved = await teamSummonProvider(instructions).resolve({ workspace }, definitionId);
    if (resolved?.persona === undefined) {
      throw new ControlError(
        'DEFINITION_UNAVAILABLE',
        '该角色不支持固定正文，请选择内置运行方式的角色。',
      );
    }
    context.signal?.throwIfAborted();
    const { name, description, body, tools } = resolved.persona;
    const persona = { name, description, body, tools: [...tools], source: '角色定义快照' };
    if (Buffer.byteLength(body) > 1024 * 1024) {
      throw new ControlError('DEFINITION_TOO_LARGE', '角色内容超过支持范围，请缩减后重试。');
    }
    const hash = createHash('sha256').update(JSON.stringify(persona)).digest('hex');
    return { schemaVersion: 1, definitionId, hash, persona };
  });
}
