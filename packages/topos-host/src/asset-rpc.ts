/**
 * 资产（技能 / 专家 / 流程）的控制面：`<kind>.list|read|write|remove`。
 *
 * ## 为什么它从 `control.ts` 里搬了出来
 *
 * `control.ts` 的活是**路由**：把方法名认出来，交给对应的处理器。这一块是本仓最后
 * 一个还内联在那里的大块处理器（近百行判断），而它旁边每一组方法都早已各有各的
 * `*-rpc.ts`（`automation-rpc.ts` / `mcp-rpc.ts` / `memory-rpc.ts` / `capability-rpc.ts`
 * / `library-rpc.ts` …）。留在路由表里的唯一后果是那个文件顶着 500 行的上限，
 * 于是**下一次新增任何一组方法都会被行数卡住**——而被卡住的那个人只能选择把自己的
 * 注释删掉，或者把别人的代码搬走。这次搬的就是它。
 *
 * 搬的是位置，一个字的行为都没动。
 *
 * ## 三条种类共用一套路由
 *
 * 方法名的形状是 `<kind>.<action>`，三种资产的动作集合不完全一样（只有技能删得掉），
 * 因此这里按 `action` 先分，再按 `kind` 分——反过来会写成三段几乎一样的代码。
 */
import { WORKFLOW_FILE_NAME, type WorkspaceContext } from '@topos/core';
import { workspaceSkillSource } from '@topos/plugin-skill';

import { describedList } from './asset-list.js';
import { removableSkillOriginOf, removeSkill } from './asset-remove-rpc.js';
import {
  listExpertsForUi,
  listNamedDirs,
  readAsset,
  workflowPath,
  writeExpert,
  writeSkill,
  writeWorkflow,
} from './assets.js';
import { failWorkspace, HostError } from './errors.js';
import type { ToposHost } from './host.js';
import { optionalString, requiredString } from './json-rpc.js';
import { skillDisplaySource } from './skill-display-source.js';
import { readSkillAvatar, skillDisplayOf } from './skill-display.js';

/** 在册的方法名。`control.ts` 用它注册，用例用它保证注册表与实现对得上。 */
export const ASSET_METHODS = [
  'skill.list',
  'skill.avatar',
  'skill.read',
  'skill.write',
  'skill.remove',
  'expert.list',
  'expert.read',
  'expert.write',
  'workflow.list',
  'workflow.read',
  'workflow.write',
] as const;

export async function handleAsset(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const workspace = await host.workspaceOf(
    optionalString(params, 'workspaceId') ?? host.selectedWorkspaceId ?? failWorkspace(),
  );
  const paths = workspace.scope.paths;
  const [kind, action] = method.split('.') as [string, string];
  /*
   * **列与读都走工作区上下文的来源，不直接扫目录。**
   *
   * 技能与专家是三层叠起来的（包自带 → 用户级 `~/.topos/skills` → 工作区级），
   * 而模型那一侧读的正是 `workspaceSkillSource(workspace)`（技能外置之后那三层住在
   * `@topos/plugin-skill` 里，core 的 `WorkspaceContext.skills` 已经没了）。
   * 这里从前直接扫工作区目录，于是
   * **界面比模型少看见一大批**：包自带的五个技能、用户装的那些，一个都不显示。
   *
   * 那不会报错，只是界面在说谎——用户以为自己没有技能，模型却在用它们；
   * 或者他装了一个技能，在界面上遍寻不着，以为装失败了。
   *
   * 工作流只有工作区一层，但也走同一个来源：两条取数路径迟早只改一条。
   */
  if (action === 'list') {
    if (kind === 'skill') {
      const source = workspaceSkillSource(workspace);
      return describedList(source, async (name) => {
        const origin = await removableSkillOriginOf(host, workspace, name);
        const displaySource = await skillDisplaySource(workspace, name);
        const display = await skillDisplayOf(
          displaySource.source,
          name,
          workspace.scope.workspaceId,
          host.process.pathResolver,
        );
        return {
          ...display,
          ...(displaySource.preset ? { preset: true as const } : {}),
          ...(origin === undefined ? {} : { origin, removable: true as const }),
        };
      });
    }
    if (kind === 'workflow') {
      /*
       * **工作流仍然扫目录，不走 `workflows.list()`。**
       *
       * 两条理由，都不是随手定的：
       *
       *  1. 那个来源返回 `{ diagnostics, metas }` 而不是名字数组——它是给模型准备的；
       *  2. 它**整份校验并过滤掉坏模板**。对模型那是对的（选中一个坏的只会在
       *     `workflow_start` 才炸），对界面正好相反：**用户得看得见那份坏的才能去修它**。
       *
       * 工作流也没有三层叠加的问题（只有工作区一层），所以扫目录这条路仍然成立。
       */
      return listNamedDirs(host.process.docs, paths.workflows, WORKFLOW_FILE_NAME);
    }
    /*
     * **专家不走 `describedList`**：它抠的是 `description`，而那是**模型面**
     * （`topos-expert-market` D1）——「只读，不改动任何文件」这句要写清边界给模型看，
     * 卡片上放不下。这一路走展示面，`displayDescription` 没写就逐字回退到
     * `description`，于是 8 份内置资产一个字不改，界面上与今天逐字一样。
     */
    return listExpertsForUi(workspace.experts);
  }
  const name = requiredString(params, 'name');
  if (action === 'avatar' && kind === 'skill') {
    return readSkillAvatar(
      (await skillDisplaySource(workspace, name)).source,
      name,
      requiredString(params, 'path'),
      host.process.pathResolver,
    );
  }
  if (action === 'remove') {
    if (kind !== 'skill') {
      throw new HostError('UNKNOWN_METHOD', `未知方法 ${method}`, { rpcCode: -32601 });
    }
    return removeSkill(host, workspace, name);
  }
  if (action === 'read') {
    const body = await loadAsset(workspace, kind, name);
    if (body === null) {
      /*
       * 三段式（`rules/user-facing-copy.md`）。此前这里只有第一段，而且把 `kind`
       * 这个内部键原样抛给了用户——屏幕上是「资产不存在：skill / research」，
       * 一半中文一半代码。
       */
      throw new HostError(
        'ASSET_MISSING',
        `找不到名为 ${name} 的${assetKindLabelOf(kind)}，无法打开它的正文。` +
          '它可能已被删除或改名。请返回列表刷新后重新选择。',
      );
    }
    return { name, body };
  }
  const body = requiredString(params, 'body');
  if (kind === 'skill') {
    await writeSkill(host.process.docs, paths, name, body);
  } else if (kind === 'expert') {
    await writeExpert(host.process.docs, paths, name, body);
  } else {
    await writeWorkflow(host.process.docs, paths, name, body);
  }
  return { name };
}

/**
 * 资产种类的**中文名**。`skill` / `expert` / `workflow` 是路由键，不是产品词汇
 * （`rules/user-facing-copy.md` 第一条禁令）。
 *
 * 认不出的落回「资产」而不是原样吐那个键：这条路由只有这三种，多出第四种时用户读到
 * 一个笼统但读得懂的词，比读到一个英文标识强。
 */
function assetKindLabelOf(kind: string): string {
  if (kind === 'skill') {
    return '技能';
  }
  if (kind === 'expert') {
    return 'Agent';
  }
  return kind === 'workflow' ? '流程' : '资产';
}

/** 按种类取正文。**三者共用同一批来源**，与模型看到的是同一份。 */
async function loadAsset(
  workspace: WorkspaceContext,
  kind: string,
  name: string,
): Promise<string | null> {
  if (kind === 'skill') {
    return workspaceSkillSource(workspace).load(name);
  }
  if (kind === 'expert') {
    return workspace.experts.load(name);
  }
  // 工作流按路径读：坏模板也要读得出来，用户才改得动它。
  return readAsset(workspace.process.docs, workflowPath(workspace.scope.paths, name)).catch(
    () => null,
  );
}
