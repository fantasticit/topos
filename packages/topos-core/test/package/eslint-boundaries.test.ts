import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const eslint = new ESLint({ cwd: packageRoot });

/** 只取 no-restricted-imports 的报错，避开无关规则的噪声。 */
async function restrictedImportErrors(relPath: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: path.join(packageRoot, relPath) });
  return (result?.messages ?? [])
    .filter((message) => message.ruleId === 'no-restricted-imports')
    .map((message) => message.message);
}

const usesFs = `import { readFileSync } from 'node:fs';\nexport const read = readFileSync;\n`;
const usesPath = `import { join } from 'node:path';\nexport const j = join;\n`;

describe('ESLint 结构约束', () => {
  it('src/ 下普通模块 import node:fs 被拒绝', async () => {
    const errors = await restrictedImportErrors('src/session/log.ts', usesFs);

    expect(errors.length).toBe(1);
    expect(errors[0]).toContain('store');
  }, 20_000);

  it('src/store/local/ 是持久化豁免区，可直接使用 node:fs', async () => {
    const errors = await restrictedImportErrors('src/store/local/event-store.ts', usesFs);

    expect(errors).toEqual([]);
  }, 20_000);

  it('src/node/ 是 Node 适配层豁免区，可直接使用 node:fs', async () => {
    // realpath / readlink 属于**路径解析**而非持久化，硬塞进 store/local/ 会让
    // "store 是唯一碰盘的地方"变成谎话，还会让 scope 反向依赖 store。
    const errors = await restrictedImportErrors('src/node/path-resolver.ts', usesFs);

    expect(errors).toEqual([]);
  }, 20_000);

  it('豁免只到目录为止：src/scope/ 这类相邻模块仍被拒绝', async () => {
    const errors = await restrictedImportErrors('src/scope/paths.ts', usesFs);

    expect(errors.length).toBe(1);
    expect(errors[0]).toContain('store');
  }, 20_000);

  it('src/protocol/ 连 node:path 这类内置也禁止', async () => {
    const errors = await restrictedImportErrors('src/protocol/codec.ts', usesPath);

    expect(errors.length).toBe(1);
  }, 20_000);

  it('测试代码不受限制——校验规则本身要能读文件', async () => {
    const errors = await restrictedImportErrors('test/package/sample.test.ts', usesFs);

    expect(errors).toEqual([]);
  }, 20_000);

  it('新目录默认落在规则之内：src/context/ 同样禁止直接读写文件系统', async () => {
    // 豁免是逐目录**列举**出来的，因此新增目录天然受限——但这条得有用例钉住，
    // 否则「新目录忘了加规则」与「新目录本来就受限」在现象上完全一样，
    // 直到某天有人在里面 `fs.writeFile` 到 AGENT_HOME 才发现（design D4）。
    const errors = await restrictedImportErrors('src/context/spill-policy.ts', usesFs);

    expect(errors.length).toBe(1);
    expect(errors[0]).toContain('store');
  }, 20_000);
  it.each([
    'src/session/log.ts',
    'src/store/local/event-store.ts',
    'src/node/path-resolver.ts',
    'src/protocol/events.ts',
  ])(
    '产线文件 %s 引 @topos/core/testing 被拒绝',
    async (file) => {
      const errors = await restrictedImportErrors(
        file,
        `import { makeAgentFixture } from '@topos/core/testing';\nexport const f = makeAgentFixture;\n`,
      );

      expect(errors.length).toBe(1);
      expect(errors[0]).toContain('testing');
    },
    20_000,
  );

  it('src/testing/ 自己可以碰文件系统（夹具要建临时目录），测试文件引 testing 面不受限', async () => {
    expect(await restrictedImportErrors('src/testing/agent-fixture.ts', usesFs)).toEqual([]);
    expect(
      await restrictedImportErrors(
        'test/session/x.test.ts',
        `import { fakeTool } from '@topos/core/testing';\nexport const f = fakeTool;\n`,
      ),
    ).toEqual([]);
  }, 20_000);
});
