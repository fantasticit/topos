/**
 * 产线代码的 import 面。与 `@topos/plugin-memory` 那一份同构，理由相同：
 *
 *  - 用例的夹具走 `@topos/core/testing`（测试专用入口，仅限仓内契约），
 *    **`src/` 一个字节都不许用**——用了就等于把测试夹具带进产物；
 *    `@core` 这条旧别名同理，只存在于测试解析器里，产物里没有。
 *  - 本包发布时只依赖 core 的公开面与统一插件 node API；扩展槽身份来自自己的 manifest，
 *    不静态导入 owner 包。
 *
 * 本包拥有识图协议适配器，因此会出网；它不拥有模型配置存储。宿主只注入通用的、只读的
 * 模型绑定访问面，插件不得读取配置文件、环境变量或 DocStore。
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

function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
}

describe('产线代码的 import 面', () => {
  it('src/ 一处都不用测试专用的 @core 别名', async () => {
    const files = await sources();
    expect(files.length).toBeGreaterThan(3);
    expect(files.filter((one) => one.text.includes("from '@core"))).toEqual([]);
  });

  it('src/ 不引 @topos/core/testing——测试面不进产物', async () => {
    const files = await sources();
    expect(files.length).toBeGreaterThan(3);
    expect(files.filter((one) => one.text.includes('@topos/core/testing'))).toEqual([]);
  });

  it('非相对 import 只有 core 的几个入口与两个纯 JS 编解码库——不悄悄长出第三方依赖', async () => {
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
       * 联系表要解 PNG / JPEG、编 JPEG（`raster.ts`）。两个都是纯 JS、零原生依赖：
       * 插件随两个宿主分发，原生模块要按平台各打一份，交叉编译最容易在那里出事。
       */
      'jpeg-js',
      'pngjs',
      /*
       * **`node:path` 与 `node:url` 不在这张表上，那是提示词目录一起走的。**
       * 它们此前只服务提示词目录常量（从模块位置回推包根），而本包一节提示词都不贡献
       * （`no-prompt-section.test.ts`）。于是本包连 node 内置都不碰一个——
       * 它只认识 core 那几个入口。
       */
    ]);
  });
});

describe('本包不读取平台配置存储', () => {
  it('src/ 里没有环境变量、配置文档或 DocStore 读取', async () => {
    const offenders = (await sources()).filter((one) =>
      /process\.env|readSystemConfig|readModelDoc|DocStore|TOPOS_VISION_/i.test(
        stripComments(one.text),
      ),
    );

    expect(offenders.map((one) => one.name)).toEqual([]);
  });
});
