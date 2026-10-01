/**
 * `artifact_draft`：把中间过程写进草稿目录。
 *
 * 与 `artifact_publish` 的差别**只有两点**：落在哪个目录、进不进资料库。
 * 落点那一半是共用实现（`artifact-write.ts` 的 `landArtifactFile`）——
 * 别在这里另拼一次路径。
 *
 * ## 它为什么必须存在
 *
 * 只给发布工具的话，模型手里就只剩「交付」这一个动作，而它的活儿大半是中间过程：
 * 抓下来的原始数据、试算脚本、日志。这些东西它总得写到某处，于是又要自己想路径——
 * 而「自己想路径」正是这次要治的病。给它第二个工具，两个动作各有各的工具，
 * 提示词里因此一个目录名都不必出现。
 *
 * ## 草稿不要求「覆盖前先读」
 *
 * `Write` 有那道闸（覆盖会丢掉模型没看过的内容）。草稿这条路上没有：那是模型
 * **自己刚写的**工作面，反复覆写是常态，逼它先读一遍只是多一次往返。
 * 用户的东西在 `uploads/`，那一侧照旧走 `Write` 的闸。
 */
import { createAppendLedger, landArtifactFile, landingSchemaProperties } from './artifact-write.js';

import type { Tool, ToolContext, ToolInputSchema, ToolResult } from '@topos/core';

export const ARTIFACT_DRAFT_TOOL_NAME = 'artifact_draft';

const SCHEMA: ToolInputSchema = {
  properties: landingSchemaProperties('草稿'),
  required: ['name', 'contents'],
  type: 'object',
};

export interface ArtifactDraftToolOptions {
  /** 草稿目录名（相对工作区根）。**由装配点给**：工具不认识部署约定。 */
  readonly dir: string;
}

export function createArtifactDraftTool(options: ArtifactDraftToolOptions): Tool {
  // 与发布那件工具**各记各的**：两者落在不同目录，同名不是同一份东西。见 `AppendLedger`。
  const appends = createAppendLedger();
  return {
    description:
      '写一份中间过程的东西：草稿、脚本、日志、抓下来的原始数据。落在哪儿由运行时决定，' +
      '你只需要给名字与内容；回话会告诉你它的路径，接着用别的工具读它、跑它。' +
      '它不是交付物，不进资料库，用户也不会在成果里看到它——最终成果请用 artifact_publish。' +
      '内容一次说不完就分段：同一个 name 连着调用几次、每次带 append，它们会接成一份。',
    inputSchema: SCHEMA,
    kind: 'write',
    name: ARTIFACT_DRAFT_TOOL_NAME,
    async execute(input: unknown, context: ToolContext): Promise<ToolResult> {
      const landed = await landArtifactFile(context, options.dir, input, appends);
      if (landed.kind === 'rejected') {
        return landed.result;
      }
      /*
       * **补了扩展名就必须说**：草稿的用途就是"接着拿别的工具去读它、跑它"，
       * 而回执里这个路径是模型唯一的线索。落点与它给的名字不一样却不出声，
       * 下一步 `Read` / `Bash` 就会指着一个不存在的文件。
       *
       * 草稿这一侧**不提"没有扩展名"**：草稿不进资料库、不进界面，没有扩展名不妨碍
       * 任何事，那句提醒在这里只是噪音。它留给 `artifact_publish`。
       */
      const added = landed.file.naming.added;
      return {
        ok: true,
        output:
          `已写入草稿 ${landed.file.at}（${landed.file.content.byteLength} 字节）。` +
          `${added === undefined ? '' : '你给的名字没带扩展名，已按内容的格式补上——按上面这个路径读它。'}` +
          '它是一个普通文件，按这个路径读它、改它、拿命令跑它都可以。' +
          '它不会进资料库；这份东西如果最后成了交付物，用 artifact_publish 把定稿发出去。',
      };
    },
  };
}
