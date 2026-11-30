import {
  closeWorkspaceProcessTasks,
  reopenWorkspaceProcessTasks,
} from './workspace-process-tasks.js';
import {
  listWorkspaceIds,
  mutateSystemConfig,
  readSystemConfig,
  registerWorkspaceEntry,
  visibleWorkspaceEntries,
  workspaceEntryOf,
  type WorkspaceContext,
} from '@topos/core';

import type { ToposHost } from './host.js';
import { withCurrentSessionStatus } from './session-list.js';
import { byRecency } from './session-order.js';
import type { HostSession } from './types.js';

export interface ListedWorkspace {
  readonly id: string;
  readonly name: string;
}

export async function listVisibleWorkspaces(host: ToposHost): Promise<readonly ListedWorkspace[]> {
  const config = await readSystemConfig(host.process.docs);
  const visible = new Map(visibleWorkspaceEntries(config).map((entry) => [entry.id, entry]));
  const hidden = new Set(
    config.workspaces.filter((entry) => entry.hidden === true).map((entry) => entry.id),
  );
  const rows: { listing: ListedWorkspace; createdAt: number }[] = [];
  for (const id of await listWorkspaceIds(host.process, host.userId)) {
    if (hidden.has(id)) {
      continue;
    }
    const workspace = await host.workspaceOf(id);
    const parsed = Date.parse(workspace.manifest.createdAt);
    rows.push({
      listing: { id, name: visible.get(id)?.name ?? workspace.manifest.name },
      // 旧清单若有不可解析的时间，稳定排在有效日期之后。
      createdAt: Number.isFinite(parsed) ? parsed : Number.MIN_SAFE_INTEGER,
    });
  }
  rows.sort((left, right) => {
    const byCreation = right.createdAt - left.createdAt;
    if (byCreation !== 0) {
      return byCreation;
    }
    if (left.listing.id === right.listing.id) {
      return 0;
    }
    return left.listing.id < right.listing.id ? -1 : 1;
  });
  return rows.map(({ listing }) => listing);
}

export async function listVisibleSessions(host: ToposHost): Promise<readonly HostSession[]> {
  const workspaces = await listVisibleWorkspaces(host);
  const grouped: (readonly HostSession[])[] = [];
  // 每批四个目录，每个目录最多八条展示读取，避免启动时随目录数放大 IO 并发。
  for (let offset = 0; offset < workspaces.length; offset += 4) {
    grouped.push(
      ...(await Promise.all(
        workspaces.slice(offset, offset + 4).map(({ id }) => host.listSessions(id)),
      )),
    );
  }
  return withCurrentSessionStatus(host, byRecency(grouped.flat()));
}

export async function rememberVisibleWorkspace(
  host: ToposHost,
  workspace: WorkspaceContext,
  name: string,
): Promise<ListedWorkspace> {
  await mutateSystemConfig(host.process.docs, (config) => ({
    config: registerWorkspaceEntry(config, {
      id: workspace.workspaceId,
      name,
      root: workspace.scope.root,
      owner: workspace.userId,
    }),
    result: undefined,
  }));
  reopenWorkspaceProcessTasks(host, workspace.workspaceId);
  return { id: workspace.workspaceId, name };
}

export async function renameWorkspaceListing(
  host: ToposHost,
  workspaceId: string,
  name: string,
): Promise<ListedWorkspace> {
  const workspace = await host.workspaceOf(workspaceId);
  await mutateSystemConfig(host.process.docs, (config) => {
    const current = workspaceEntryOf(config, workspaceId);
    return {
      config: registerWorkspaceEntry(config, {
        ...(current ?? { id: workspaceId, root: workspace.scope.root, owner: workspace.userId }),
        name,
      }),
      result: undefined,
    };
  });
  return { id: workspaceId, name };
}

export async function hideWorkspaceListing(
  host: ToposHost,
  workspaceId: string,
): Promise<{ workspaceId: string }> {
  const workspace = await host.workspaceOf(workspaceId);
  await closeWorkspaceProcessTasks(host, workspaceId);
  await mutateSystemConfig(host.process.docs, (config) => {
    const current = workspaceEntryOf(config, workspaceId);
    return {
      config: registerWorkspaceEntry(config, {
        ...(current ?? {
          id: workspaceId,
          name: workspace.manifest.name,
          root: workspace.scope.root,
          owner: workspace.userId,
        }),
        hidden: true,
      }),
      result: undefined,
    };
  });
  /*
   * **它要是当前那个去处，一并清掉。**
   *
   * 「当前是哪个工作区」记在两处：界面自己的状态，以及这里的 `selectedWorkspaceId`
   * ——后者是**二十一处**读取的兜底目标，跨十二个文件；其中十六处是各 RPC 入口那句
   * `optionalString(params, 'workspaceId') ?? host.selectedWorkspaceId ?? failWorkspace()`
   * ，也就是「不带 `workspaceId` 的请求」。
   * 只改配置里的 `hidden` 会让两处分岔：用户在列表上再也看不到它，而下一条不指定
   * 去处的请求仍然落在它里面。
   *
   * 清空之后那些调用走 `failWorkspace()`——**一句明确的"请先选一个"**，
   * 好过安静地用一个用户已经收起来的工作区。
   */
  if (host.selectedWorkspaceId === workspaceId) {
    host.selectedWorkspaceId = null;
  }
  return { workspaceId };
}
