/**
 * **把一条会话固定交给某个本机运行时（固定引擎会话）。**
 *
 * 从前这一段住在宿主（`session.create` 的 `engine` 参数）；宿主不再认识执行引擎，绑定改由
 * 本插件自己的控制方法与委派工具完成：先写归属事实、再落绑定、最后留一条本插件命名空间的
 * 绑定留痕。之后这条会话的每一句都经会话输入认领交给本插件（U19），插件缺席时平台按归属
 * 事实拒收（不落主模型）。
 */
import { realpath, stat } from 'node:fs/promises';

import { sessionHolderEvent, sessionHolderOf, type DocStore } from '@topos/core';

import { readExternalConfig } from '../config.js';
import { EXTERNAL_AGENT_PLUGIN_ID } from '../session-events.js';
import { bindExternalSession, readExternalBinding } from '../session-binding.js';
import { EXTERNAL_SUMMON_BINDING_EVENT } from '../summon-session.js';
import type { ExternalHostFacade } from './host-runtime.js';

export interface ExternalBindPorts {
  readonly userId: string;
  readonly docs: DocStore;
  readonly runtime: Pick<ExternalHostFacade, 'openSession'>;
}

export interface ExternalBindRequest {
  readonly workspaceId: string;
  readonly sessionId: string;
  readonly agent: string;
  readonly project: string;
}

export async function bindEngineSession(
  ports: ExternalBindPorts,
  request: ExternalBindRequest,
): Promise<void> {
  const profile = (await readExternalConfig(ports.docs)).profiles.find(
    (item) => item.id === request.agent && item.enabled,
  );
  if (profile === undefined) {
    throw new Error('Agent 运行时档案不存在或已停用。');
  }
  const project = await realpath(request.project);
  if (!(await stat(project)).isDirectory()) {
    throw new Error('请选择现有项目目录。');
  }
  const scope = { userId: ports.userId, workspaceId: request.workspaceId };
  const context = await ports.runtime.openSession(request.workspaceId, request.sessionId);
  const binding = await readExternalBinding(ports.docs, request.sessionId, scope);
  const records = await context.log.records();
  if (binding === undefined && records.length > 0) {
    throw new Error('已有原生会话不能切换执行引擎，请创建新会话。');
  }
  /*
   * **绑定这一刻就写归属**（design §23.15 S-APP-12）：先写归属事实、再落绑定。只在第一次认领时
   * 写的话，「绑定之后还没说过一句就停用插件」那条会话的首句会落到主模型上。
   */
  if (sessionHolderOf(records) === undefined) {
    await context.log.append([sessionHolderEvent(EXTERNAL_AGENT_PLUGIN_ID, Date.now())]);
  }
  await bindExternalSession(ports.docs, {
    engine: 'external',
    userId: ports.userId,
    workspaceId: request.workspaceId,
    sessionId: request.sessionId,
    agent: profile.id,
    project,
    ...(binding?.taskId === undefined ? {} : { taskId: binding.taskId }),
  });
  await context.log.append([
    {
      type: 'extension',
      extType: EXTERNAL_SUMMON_BINDING_EVENT,
      at: Date.now(),
      payload: { agent: profile.id, project },
      modelProjection: { version: 1, kind: 'none' },
      uiPresentation: { version: 1, kind: 'none' },
    },
  ]);
}
