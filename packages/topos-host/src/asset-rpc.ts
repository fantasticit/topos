/** Host 暂时保留的 Agent 资产控制面；Workflow 控制面已经由插件 owner 接管。 */
import { listExpertsForUi, writeExpert } from './assets.js';
import { failWorkspace, HostError } from './errors.js';
import type { ToposHost } from './host.js';
import { optionalString, requiredString } from './json-rpc.js';

/** 在册的方法名。`control.ts` 用它注册，用例用它保证注册表与实现对得上。 */
export const ASSET_METHODS = ['expert.list', 'expert.read', 'expert.write'] as const;

export async function handleAsset(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const workspace = await host.workspaceOf(
    optionalString(params, 'workspaceId') ?? host.selectedWorkspaceId ?? failWorkspace(),
  );
  const action = method.split('.')[1];
  if (action === 'list') {
    /*
     * **专家不走 `describedList`**：它抠的是 `description`，而那是**模型面**
     * （`topos-expert-market` D1）——「只读，不改动任何文件」这句要写清边界给模型看，
     * 卡片上放不下。这一路走展示面，`displayDescription` 没写就逐字回退到
     * `description`，于是 8 份内置资产一个字不改，界面上与今天逐字一样。
     */
    return listExpertsForUi(workspace.experts);
  }
  const name = requiredString(params, 'name');
  if (action === 'read') {
    const body = await workspace.experts.load(name);
    if (body === null) {
      /*
       * 三段式（`control/rules/user-facing-copy.md`）。此前这里只有第一段，而且把 `kind`
       * 这个内部键原样抛给了用户——屏幕上会混入路由键与资产名，
       * 一半中文一半代码。
       */
      throw new HostError(
        'ASSET_MISSING',
        `找不到名为 ${name} 的 Agent，无法打开它的正文。` +
          '它可能已被删除或改名。请返回列表刷新后重新选择。',
      );
    }
    return { name, body };
  }
  const body = requiredString(params, 'body');
  await writeExpert(host.process.docs, workspace.scope.paths, name, body);
  return { name };
}
