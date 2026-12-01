/**
 * **把一条会话固定交给某个本机运行时（固定引擎会话）。**
 *
 * 从前这一段住在宿主（`session.create` 的 `engine` 参数）；宿主不再认识执行引擎，绑定改由
 * 本插件自己的控制方法与委派工具完成：落绑定，再把归属事实与本插件命名空间的绑定留痕一次
 * 追加进会话日志（失败即撤回，不留痕）。之后这条会话的每一句都经会话输入认领交给本插件（U19），插件缺席时平台按归属
 * 事实拒收（不落主模型）。
 */
import { realpath, stat } from 'node:fs/promises';

import { sessionHolderEvent, sessionHolderOf, type DocStore } from '@topos/core';

import type { PluginUserRuntime } from '@topos/plugin-node-api';

import { readExternalConfig } from '../config.js';
import { EXTERNAL_AGENT_PLUGIN_ID } from '../session-events.js';
import {
  bindExternalSession,
  clearExternalBinding,
  readExternalBinding,
} from '../session-binding.js';
import { EXTERNAL_SUMMON_BINDING_EVENT } from '../summon-session.js';
import type { ExternalHostFacade } from './host-runtime.js';

/** 会话里已经有过对话，不能再固定交给某个运行时（召唤与模型优先绑定共用这一句）。 */
export const SESSION_NOT_EMPTY = '已有原生会话不能切换执行引擎，请创建新会话。';

export interface ExternalBindPorts {
  readonly userId: string;
  readonly docs: DocStore;
  readonly createSession?: PluginUserRuntime['createSession'];
  readonly runtime: Pick<ExternalHostFacade, 'openSession'>;
}

export interface ExternalBindRequest {
  readonly workspaceId: string;
  readonly sessionId: string;
  readonly agent: string;
  readonly project: string;
  readonly startCommit?: string;
  readonly allowNetwork?: boolean;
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
  if (request.allowNetwork && (request.startCommit === undefined || profile.provider !== 'codex')) {
    throw new Error('仅固定基线的 Codex 修复任务支持配置网络访问。');
  }
  const project = await realpath(request.project);
  if (!(await stat(project)).isDirectory()) {
    throw new Error('请选择现有项目目录。');
  }
  const scope = { userId: ports.userId, workspaceId: request.workspaceId };
  const context = await ports.runtime.openSession(request.workspaceId, request.sessionId);
  const binding = await readExternalBinding(ports.docs, request.sessionId, scope);
  const records = await context.log.records();
  // 空会话判据与宿主同源（`session-empty.ts`）：看有没有用户消息，不看记录条数——新会话可能已有
  // `session.started`，按条数判会误拒（`slices/p1-0.md` E1/E5）。
  if (binding === undefined && records.some((record) => record.value.type === 'user.message')) {
    throw new Error(SESSION_NOT_EMPTY);
  }
  /*
   * **绑定这一刻就写归属**（design §23.15 S-APP-12），而且**要么全成、要么不留痕**：核验全部在写之前做完；
   * 先落绑定文档，再把归属事实与绑定留痕**一次追加**进会话日志——追加失败就撤掉刚落的绑定，日志里
   * 一条都没有。只在第一次认领时写归属的话，「绑定之后还没说过一句就停用插件」那条会话的首句会落到
   * 主模型上。
   */
  await bindExternalSession(ports.docs, {
    engine: 'external',
    userId: ports.userId,
    workspaceId: request.workspaceId,
    sessionId: request.sessionId,
    agent: profile.id,
    project,
    ...(request.startCommit === undefined ? {} : { startCommit: request.startCommit }),
    ...(request.allowNetwork ? { allowNetwork: true } : {}),
    ...(binding?.taskId === undefined ? {} : { taskId: binding.taskId }),
  });
  const at = Date.now();
  try {
    await context.log.append([
      ...(sessionHolderOf(records) === undefined
        ? [sessionHolderEvent(EXTERNAL_AGENT_PLUGIN_ID, at)]
        : []),
      {
        type: 'extension',
        extType: EXTERNAL_SUMMON_BINDING_EVENT,
        at,
        payload: {
          agent: profile.id,
          project,
          ...(request.startCommit === undefined ? {} : { startCommit: request.startCommit }),
          ...(request.allowNetwork ? { allowNetwork: true } : {}),
        },
        modelProjection: { version: 1, kind: 'none' },
        uiPresentation: { version: 1, kind: 'none' },
      },
    ]);
  } catch (error) {
    if (binding === undefined) {
      await clearExternalBinding(ports.docs, request.sessionId, scope).catch(() => undefined);
    }
    throw error;
  }
}
