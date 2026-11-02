/**
 * 产线代码只认 core 的**公开面**。
 *
 * 用例走 core 的 `@topos/core/testing` 测试面（真实本地接缝与夹具；仓内契约，不对第三方承诺），
 * 其余一律走公开入口。测试专用的 `@core` 别名**`src/` 一个字节都不许用**——
 * 用了就等于本包把 core 的内部结构当成了契约，而且**发布出去根本跑不起来**：
 * `@core` 只存在于测试解析器里，产物里没有这条别名。
 *
 * 顺带钉住第二件事：浏览器安全的主体只依赖 core；`src/node/` 可使用清单中明确声明的
 * 文件锁依赖。审计必须递归，否则恰好会漏掉这条唯一的第三方运行时依赖。
 *
 * 第三件：`src/surface/` 是设置弹窗里那一格的 iframe 界面（C2-7），它的依赖单列——
 * 只许界面库与插件界面协议，不许回头引运行时本体。
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const srcDir = path.join(process.cwd(), 'src');
const packageFile = path.join(process.cwd(), 'package.json');

interface Source {
  readonly name: string;
  readonly text: string;
}

async function sources(dir = srcDir): Promise<readonly Source[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry): Promise<readonly Source[]> => {
      const at = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        return sources(at);
      }
      return /\.tsx?$/u.test(entry.name)
        ? [
            {
              name: path.relative(srcDir, at).split(path.sep).join('/'),
              text: await readFile(at, 'utf8'),
            },
          ]
        : [];
    }),
  );
  return nested.flat();
}

/** 注释会说明边界本身，审计前先去掉，避免把说明误判为调用。 */
function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
}

describe('产线代码的 import 面', () => {
  it('src/ 一处都不用测试专用的 @core 别名', async () => {
    const files = await sources();
    expect(files.length).toBeGreaterThan(5);
    expect(files.filter((source) => source.text.includes("from '@core"))).toEqual([]);
  });

  it('递归审计全部源码，第三方 import 与清单声明的运行时依赖一致', async () => {
    const imports = (await sources()).flatMap((source) =>
      [...source.text.matchAll(/from\s+'([^']+)'/g)].map((match) => ({
        source: source.name,
        specifier: match[1] ?? '',
      })),
    );
    const external = [
      ...new Set(imports.map((entry) => entry.specifier).filter((name) => !name.startsWith('.'))),
    ];
    const packageNamesOf = (specifiers: readonly string[]) =>
      specifiers
        .filter((name) => !name.startsWith('.') && !name.startsWith('node:'))
        .map((name) =>
          name.startsWith('@')
            ? name.split('/').slice(0, 2).join('/')
            : (name.split('/')[0] ?? name),
        );

    const runtimePackages = packageNamesOf(external);
    const manifest = JSON.parse(await readFile(packageFile, 'utf8')) as {
      dependencies?: Readonly<Record<string, string>>;
    };

    expect([...new Set(runtimePackages)].sort()).toEqual(
      Object.keys(manifest.dependencies ?? {}).sort(),
    );
    expect(external.filter((name) => name.startsWith('node:')).sort()).toEqual([
      'node:crypto',
      'node:fs/promises',
      'node:path',
      'node:url',
    ]);
    expect(
      [
        ...new Set(
          imports
            .filter(
              (entry) => !entry.source.startsWith('node/') && !entry.source.startsWith('surface/'),
            )
            .map((entry) => entry.specifier)
            .filter((name) => !name.startsWith('.') && !name.startsWith('node:')),
        ),
      ].sort(),
    ).toEqual([
      '@topos/core',
      '@topos/core/extension',
      '@topos/core/observability',
      '@topos/plugin-node-api',
      '@topos/plugin-work',
    ]);
    expect([
      ...new Set(
        packageNamesOf(
          imports
            .filter((entry) => entry.source.startsWith('node/'))
            .map((entry) => entry.specifier),
        ),
      ),
    ]).toEqual(['@topos/core', '@topos/plugin-node-api', 'proper-lockfile']);
    expect(
      [
        ...new Set(
          packageNamesOf(
            imports
              .filter((entry) => entry.source.startsWith('surface/'))
              .map((entry) => entry.specifier),
          ),
        ),
      ].sort(),
    ).toEqual([
      '@phosphor-icons/react',
      '@topos/plugin-ui-api',
      '@topos/ui',
      'antd',
      'react',
      'react-dom',
    ]);
  });

  it('设置界面不引运行时本体：只经 surface client 与本插件 control 对话', async () => {
    const surface = (await sources()).filter((source) => source.name.startsWith('surface/'));
    expect(surface.length).toBeGreaterThan(5);
    expect(
      surface.filter((source) =>
        /from\s+'(?:@topos\/core|@topos\/plugin-node-api|@topos\/plugin-work|node:)/u.test(
          source.text,
        ),
      ),
    ).toEqual([]);
  });
});

describe('出网只限专用重排协议适配器', () => {
  it('递归扫描 src/，仅显式协议所有者可以持有 fetch、端点或模型凭据', async () => {
    const offenders = (await sources()).filter((source) => {
      const code = stripComments(source.text);
      return /\bfetch\s*\(|apiKey|api_key|baseUrl|\/chat\/completions|\/embeddings/iu.test(code);
    });

    // 精确豁免：topos-memory-rerank-model/design.md；专用协议按统一插件边界归 owner，
    // 回调只接收自己声明槽的绑定。保留原扫描并要求持续命中，不能把出网扩散到仓储或召回器。
    expect(offenders.map((source) => source.name)).toEqual(['rerank-model.ts']);
  });
});
