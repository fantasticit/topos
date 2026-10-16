/**
 * 产线代码的 import 面。与 `@topos/plugin-image-understanding` 那一份同构，理由相同：
 *
 *  - 用例可以走 core 的公开入口与 `@topos/core/testing`（别名，见 `vitest.config.ts`），
 *    **`src/` 一个字节都不许用**——用了就等于把 core 的内部结构当成契约，而且发布出去
 *    根本跑不起来：`@core` 只存在于测试解析器里，产物里没有这条别名。
 *  - 本包发布时只依赖 core 与统一插件注册 API。
 *
 * 外加两条**本包特有**的：
 *
 *  1. **`src/` 里不许出现 `process.env`、端点、密钥。** 数据根由组合根经 `home` 交进来，
 *     取壁纸的那一手也是。破了这条，接下来必然是「插件自己去猜用户的数据根在哪」，
 *     而那正是「插件不决定自己写在谁的机器的哪里」要防的东西。
 *  2. **`src/` 里不许 import `@topos/host`**。本包搬出来的全部意义就是不再是宿主的一部分；
 *     反向引一次，两个包就又长在一起了，而 `package.json` 的依赖表里根本没有它。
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

/** 注释里写满了「本包不读环境变量」这类字样，审计前必须去掉，否则全是误报。 */
function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
}

describe('产线代码的 import 面', () => {
  it('src/ 一处都不用测试专用的 @core 别名', async () => {
    const files = await sources();

    expect(files.length).toBeGreaterThan(4);
    expect(files.filter((one) => one.text.includes("from '@core"))).toEqual([]);
  });

  it('非相对 import 只有 core 的几个入口与 node 内置——不悄悄长出第三方依赖，也不反向引宿主', async () => {
    const specifiers = (await sources()).flatMap((one) =>
      [...one.text.matchAll(/from\s+'([^']+)'/g)].map((match) => match[1] ?? ''),
    );
    const external = [...new Set(specifiers.filter((name) => !name.startsWith('.')))];

    /*
     * **`node:url` 从这张表上消失了，那是提示词目录一起走的**：它此前只服务
     * `APP_THEME_PROMPTS_DIR`（从模块位置回推包根），而本包现在一节提示词都不贡献
     * （`no-prompt-section.test.ts`）。`node:fs` / `node:fs/promises` / `node:path` 留着，
     * 主题要落盘，工作区壁纸要在尺寸检查后异步读取。
     */
    expect(external.sort()).toEqual([
      '@topos/core',
      '@topos/core/plugin-control',
      '@topos/core/tool-guard',
      '@topos/plugin-node-api',
      'node:fs',
      'node:fs/promises',
      'node:path',
    ]);
  });
});

describe('本包不自己去找数据根', () => {
  it('src/ 里没有 process.env、没有 homedir 之类的猜测', async () => {
    const offenders = (await sources()).filter((one) =>
      /process\.env|homedir|os\.home|AGENT_HOME/i.test(stripComments(one.text)),
    );

    expect(offenders.map((one) => one.name)).toEqual([]);
  });

  it('src/ 里没有 fetch：换主题这件事一个字节都不出网', async () => {
    const offenders = (await sources()).filter((one) =>
      /\bfetch\s*\(/.test(stripComments(one.text)),
    );

    expect(offenders.map((one) => one.name)).toEqual([]);
  });
});
