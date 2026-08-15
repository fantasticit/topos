import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * **换传输实现不许渗到契约之上**（design D2、tasks 1.3）。
 *
 * 判据很实际：循环、工具、审批这三层若需要为了这次替换改一行，说明抽象泄漏了——
 * 那意味着「换端点只换传输层」这句话从此只是句口号。口头确认没有用，所以这里用
 * 静态扫描把它钉死：**这三个目录不许出现 SDK 的名字，也不许引到传输层实现**。
 *
 * 扫描而不是靠"跑一遍测试没红"：测试全绿只说明**这一次**没改，
 * 而下一个人顺手在循环里 `import OpenAI` 时，测试同样可以全绿。
 */
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const srcRoot = path.join(packageRoot, 'src');

/** 对模型客户端只依赖接口的三层。它们是这次替换的"不许动"清单。 */
const CONTRACT_ONLY_DIRS = ['loop', 'tools', 'security'];

/** 传输实现所在处。契约之上的模块只许引到 `model/types`、`model/index` 这类词汇。 */
const TRANSPORT_MODULES = ['model/openai', 'openai'];

async function sourceFilesIn(dir: string): Promise<readonly string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        return sourceFilesIn(full);
      }
      return entry.name.endsWith('.ts') ? [full] : [];
    }),
  );
  return nested.flat();
}

/** 只看 import 语句：注释里提到 openai 是允许的，真的引进来才是越界。 */
function importedModules(source: string): readonly string[] {
  return [...source.matchAll(/(?:from|import)\s*['"]([^'"]+)['"]/g)].map((match) => match[1] ?? '');
}

describe('传输层的替换不许渗到契约之上（tasks 1.3）', () => {
  it('循环、工具、审批三层一个 SDK 引用都没有，也引不到传输层实现', async () => {
    const offenders: string[] = [];
    for (const dir of CONTRACT_ONLY_DIRS) {
      for (const file of await sourceFilesIn(path.join(srcRoot, dir))) {
        const imported = importedModules(await readFile(file, 'utf8'));
        const bad = imported.filter((name) =>
          TRANSPORT_MODULES.some((banned) => name === banned || name.includes(`${banned}/`)),
        );
        if (bad.length > 0) {
          offenders.push(`${path.relative(srcRoot, file)} → ${bad.join('、')}`);
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  it('这三层引模型模块时只引到词汇、契约与纯逻辑，引不到任何传输实现', async () => {
    // 白名单逐个点名：`types` 是词汇，`index` 是桶，`client` 是客户端的**契约**，
    // `result` 是终止原因与用量的纯逻辑。这四个都与"端点长什么样"无关。
    const allowed = new Set([
      '../model/types.js',
      '../model/index.js',
      '../model/client.js',
      '../model/result.js',
    ]);
    const offenders: string[] = [];
    for (const dir of CONTRACT_ONLY_DIRS) {
      for (const file of await sourceFilesIn(path.join(srcRoot, dir))) {
        const imported = importedModules(await readFile(file, 'utf8'));
        const bad = imported.filter((name) => name.includes('model/') && !allowed.has(name));
        if (bad.length > 0) {
          offenders.push(`${path.relative(srcRoot, file)} → ${bad.join('、')}`);
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  it('SDK 只被传输层用到：`src/` 里引它的文件逐个点名', async () => {
    const importers: string[] = [];
    for (const file of await sourceFilesIn(srcRoot)) {
      const imported = importedModules(await readFile(file, 'utf8'));
      if (imported.some((name) => name === 'openai' || name.startsWith('openai/'))) {
        importers.push(path.relative(srcRoot, file).replaceAll('\\', '/'));
      }
    }

    // 多一个文件引 SDK 就变红：那通常意味着某处开始直接消费端点形状，
    // 而归一的活儿本该只在传输层里发生。
    expect(importers.sort()).toEqual(['model/openai/errors.ts', 'model/openai/transport.ts']);
  });
});
