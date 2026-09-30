/**
 * 产线代码的 import 面。与 `@topos/plugin-memory` 那一份同构，理由相同：
 *
 *  - 用例可以走 `@core/...`（直通 core 包内路径，见 `vitest.config.ts`），
 *    **`src/` 一个字节都不许用**——用了就等于把 core 的内部结构当成契约，而且发布出去
 *    根本跑不起来：`@core` 只存在于测试解析器里，产物里没有这条别名。
 *  - 本包发布时只依赖 core 的公开面与统一插件 node API。
 *
 * 外加一条**本包特有**的，它是这个包存在方式的机器版本：
 * **`src/` 里不许出现 `fetch`、端点、密钥。** 出网整个住在组合根交进来的 `ImageUnderstandingPort`
 * 后面。这条一旦破，接下来必然是「插件自己去读用户的模型配置」——而那正是把
 * 「读模型凭据」变成一项插件能力，也正是这次从子进程搬进程内要消灭的东西。
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const srcDir = path.join(process.cwd(), 'src');

async function sources(): Promise<readonly { readonly name: string; readonly text: string }[]> {
  const names = (await readdir(srcDir)).filter((name) => name.endsWith('.ts'));
  return Promise.all(
    names.map(async (name) => ({ name, text: await readFile(path.join(srcDir, name), 'utf8') })),
  );
}

/** 注释里写满了「本包不 fetch」这类字样，审计前必须去掉，否则全是误报。 */
function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
}

describe('产线代码的 import 面', () => {
  it('src/ 一处都不用测试专用的 @core 别名', async () => {
    const files = await sources();
    expect(files.length).toBeGreaterThan(3);
    expect(files.filter((one) => one.text.includes("from '@core"))).toEqual([]);
  });

  it('非相对 import 只有 core 的几个入口——不悄悄长出第三方依赖', async () => {
    const specifiers = (await sources()).flatMap((one) =>
      [...one.text.matchAll(/from\s+'([^']+)'/g)].map((match) => match[1] ?? ''),
    );
    const external = [...new Set(specifiers.filter((name) => !name.startsWith('.')))];

    expect(external.sort()).toEqual([
      '@topos/core',
      '@topos/core/extension',
      '@topos/core/tool-guard',
      '@topos/plugin-node-api',
      /*
       * **`node:path` 与 `node:url` 不在这张表上，那是提示词目录一起走的。**
       * 它们此前只服务提示词目录常量（从模块位置回推包根），而本包一节提示词都不贡献
       * （`no-prompt-section.test.ts`）。于是本包连 node 内置都不碰一个——
       * 它只认识 core 那几个入口。
       */
    ]);
  });
});

describe('本包不出网', () => {
  it('src/ 里没有 fetch、没有 http 调用', async () => {
    const offenders = (await sources()).filter((one) =>
      /\bfetch\s*\(/.test(stripComments(one.text)),
    );

    expect(offenders.map((one) => one.name)).toEqual([]);
  });

  it('src/ 里没有任何形如密钥 / 端点的环境变量读取', async () => {
    const offenders = (await sources()).filter((one) =>
      /process\.env|TOPOS_VISION_|apiKey|api_key|baseUrl/i.test(stripComments(one.text)),
    );

    expect(offenders.map((one) => one.name)).toEqual([]);
  });
});
