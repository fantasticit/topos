/**
 * 在一个临时数据根里种一个**真的**内核插件包，外加一本**真的**授信账本。
 *
 * 单开一个文件而不是塞进 `support.ts`：资源那条路要的是"盘上真有这么一棵树、
 * 账本里真有这么一条记录"，与 `withHost` 那一套（造宿主、开工作区、灌模型）
 * 没有交集，混在一起只会让两边互相牵制。
 */
import { mkdirSync, readlinkSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import {
  createAgentHomeLayout,
  serializeTrustLedger,
  surveyKernelPlugins,
  type PathResolver,
  type PluginTrustRecord,
} from '@topos/core';

/**
 * 用例这一侧的路径解析端口。
 *
 * 生产上这个端口由组合根装配（宿主拿的是 `host.process.pathResolver`），core 的
 * `src/` 禁止 import `node:fs`，所以它**刻意没有默认值**——缺省一个"什么都不解析"
 * 的解析器等于默认关掉软链防护。用例里也照这条规矩来：给一个真的。
 */
export const nodePathResolver: PathResolver = {
  realpath: (target: string) => realpathSync.native(target),
  readlink: (target: string) => readlinkSync(target),
};

/**
 * 插件包的最小可发现形态：`package.json` + 入口 + 一个 `ui/` 目录。
 *
 * `registers` **必须非空**：清单解析器拒绝"什么都不注册"的包（理由是那样的确认
 * 卡片对着一份空声明说不出任何东西）。
 *
 * **`declareUi` 默认为真**，因为这份夹具的用途就是一个带前端资源的插件：宿主只对
 * 声明过前端入口的插件发可执行 JS（裁决见 `plugin-assets.ts`）。传假即"它没声明"，
 * 那正是一个只贡献专家的包的形态。
 */
export function plantPluginPackage(
  home: string,
  id: string,
  options: { readonly declareUi?: boolean } = {},
): string {
  const root = path.join(home, 'plugins', id);
  mkdirSync(path.join(root, 'ui'), { recursive: true });
  writeFileSync(
    path.join(root, 'package.json'),
    `${JSON.stringify(
      {
        name: id,
        version: '1.0.0',
        type: 'module',
        // 工具名只许字母开头、字母数字下划线——插件 id 里的连字符过不了那一关。
        toposKernel: {
          entry: 'index.mjs',
          registers: {
            tools: [`${id.replace(/[^a-zA-Z0-9]/g, '_')}_ping`],
            ...(options.declareUi === false ? {} : { ui: ['ui/index.js'] }),
          },
        },
      },
      null,
      2,
    )}\n`,
  );
  writeFileSync(path.join(root, 'index.mjs'), 'export default { register() {} };\n');
  return root;
}

/**
 * 写一本授信账本。**走 core 的序列化器**：账本格式只有一个主人，用例自己拼一份
 * JSON 的话，格式改了这里不会红，而"批过的插件突然全变成没批过"是线上才发现的。
 */
export function plantLedger(
  home: string,
  entries: readonly { readonly id: string; readonly digest: string }[],
): void {
  const usersDir = path.join(home, 'users');
  mkdirSync(usersDir, { recursive: true });
  const records = entries.map((one): PluginTrustRecord => ({
    id: one.id,
    digest: one.digest,
    approvedAt: 1,
    // 账本里的 `registers` 是**留痕不是判据**（判据只有 `digest`），但每一档都必填。
    registers: {
      tools: [],
      events: [],
      interceptors: [],
      experts: [],
      ui: [],
      prompts: [],
      commands: [],
      connectors: [],
    },
  }));
  writeFileSync(path.join(usersDir, 'plugin-trust.json'), serializeTrustLedger(records));
}

/**
 * 把刚种下的那个插件写进账本。
 *
 * 摘要**从 survey 现算**（`kernelPluginDigest` 不在 core 的公开出口上，而这也更对：
 * 用例与被测代码问的是同一个人"这一刻这棵树的摘要是多少"）。用例自己拼一个摘要
 * 只能证明"两处字符串相等"。
 */
export async function trustPlantedPlugin(home: string, id: string): Promise<string> {
  const survey = await surveyKernelPlugins({ layout: createAgentHomeLayout(home) });
  const entry = survey.entries.find((one) => one.id === id);
  if (entry === undefined) {
    throw new Error(`插件 ${id} 没被发现，种的形态不对：${JSON.stringify(survey.rejected)}`);
  }
  plantLedger(home, [{ id, digest: entry.digest }]);
  return entry.digest;
}
