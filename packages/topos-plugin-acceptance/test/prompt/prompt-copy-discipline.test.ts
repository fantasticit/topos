/**
 * **插件提示词节的文风门禁**：口语词表 + 加粗密度上限，按 manifest 枚举全部插件。
 *
 * 判据与 `@topos/core`、`@topos/host` 各自那份同形，词表与阈值取同一事实源
 * （`tools/eslint-plugin-topos/prompt-copy-patterns.cjs`）。住在验收包，是因为这里是唯一能按
 * manifest 枚举插件的地方（`platform-plugin-neutral.test.ts` 同一手法）：凡 `package.json` 带
 * `toposPlugin` 的包都在扫描范围内，新插件进仓即被覆盖，不需要有人登记。
 *
 * 插件之外再把核心与宿主的节并进来算一次**合计**密度：模型每一步读到的是装配后的整份提示词，
 * 逐节都没越线、整体却慢慢加回去的回潮，只在合计上看得见。
 */
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { BUILTIN_PROMPTS_DIR } from '@topos/core';
import { parseToposPluginManifest } from '@topos/plugin-contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/*
 * 核心与宿主的节目录取各自导出的常量，不写死路径。`@/` 在本包指向宿主的 `src`（与
 * `assembly-matrix.test.ts` 同一出处）：验收包是跨包接线的家，读宿主导出不越界；
 * 称呼节由宿主运行时生成，这里照宿主自己的写法真写一份到临时目录再扫。
 */
import { HOST_PROMPT_DIRS } from '@/prompts.js';
import { userPromptsDir, writeUserPromptSection } from '@/user-prompt.js';

const {
  BOLD_TOTAL_PER_KILO_CHARS,
  COLLOQUIAL_WORDS,
  boldBudgetOf,
  boldCountOf,
  charCountOf,
  scanColloquial,
  sectionBodyOf,
} = createRequire(import.meta.url)('eslint-plugin-topos/prompt-copy-patterns.cjs') as {
  readonly BOLD_TOTAL_PER_KILO_CHARS: number;
  readonly COLLOQUIAL_WORDS: readonly string[];
  readonly boldBudgetOf: (body: string) => number;
  readonly boldCountOf: (body: string) => number;
  readonly charCountOf: (body: string) => number;
  readonly scanColloquial: (text: string) => readonly { index: number; word: string }[];
  readonly sectionBodyOf: (text: string) => string;
};

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const packagesDir = path.join(repoRoot, 'packages');

interface Section {
  readonly file: string;
  readonly body: string;
}

interface PluginPrompts {
  readonly id: string;
  readonly declared: number;
  readonly sections: readonly Section[];
}

function sectionsIn(dir: string): readonly Section[] {
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir)
    .filter((name) => name.endsWith('.md'))
    .sort()
    .map((name) => {
      const file = path.join(dir, name);
      return {
        file: path.relative(repoRoot, file),
        body: sectionBodyOf(readFileSync(file, 'utf8')),
      };
    });
}

/** 凡带 `toposPlugin` manifest 的包：声明了几节提示词，以及 `prompts/` 下实际有哪些节。 */
function pluginPrompts(): readonly PluginPrompts[] {
  return readdirSync(packagesDir)
    .map((name) => path.join(packagesDir, name))
    .filter((dir) => {
      try {
        const raw = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) as object;
        return 'toposPlugin' in raw;
      } catch {
        return false;
      }
    })
    .map((dir) => {
      const manifest = parseToposPluginManifest(
        readFileSync(path.join(dir, 'package.json'), 'utf8'),
      );
      return {
        id: manifest.id,
        declared: manifest.declares.prompts.length,
        sections: sectionsIn(path.join(dir, 'prompts')),
      };
    });
}

const plugins = pluginPrompts();
const pluginSections = plugins.flatMap((plugin) => plugin.sections);
const userHome = mkdtempSync(path.join(os.tmpdir(), 'topos-copy-user-'));
let platformSections: readonly Section[] = [];

beforeAll(async () => {
  await writeUserPromptSection(userHome, '示例称呼');
  platformSections = [
    ...sectionsIn(BUILTIN_PROMPTS_DIR),
    ...HOST_PROMPT_DIRS.flatMap((entry) => sectionsIn(entry.dir)),
    ...sectionsIn(userPromptsDir(userHome)),
  ];
});

afterAll(() => {
  rmSync(userHome, { recursive: true, force: true });
});

describe('插件提示词节的文风门禁', () => {
  it('扫得到东西：声明了节的插件确有 prompts/*.md，词表非空', () => {
    expect(COLLOQUIAL_WORDS.length).toBeGreaterThan(0);
    expect(plugins.some((plugin) => plugin.declared > 0)).toBe(true);
    const missing = plugins
      .filter((plugin) => plugin.declared > 0 && plugin.sections.length === 0)
      .map((plugin) => plugin.id);
    expect(missing).toEqual([]);
  });

  it('全部插件节正文不含口语词', () => {
    const hits = pluginSections.flatMap(({ file, body }) =>
      scanColloquial(body).map((hit) => `${file}: ${hit.word}`),
    );

    expect(hits).toEqual([]);
  });

  it('每一节的加粗处数不超过按节长折算的上限', () => {
    const over = pluginSections
      .filter(({ body }) => boldCountOf(body) > boldBudgetOf(body))
      .map(({ file, body }) => `${file}: ${boldCountOf(body)} > ${boldBudgetOf(body)}`);

    expect(over).toEqual([]);
  });

  it('核心、宿主与全部插件的节合计，加粗密度不超过上限', () => {
    const all = [...platformSections, ...pluginSections];
    const chars = all.reduce((sum, { body }) => sum + charCountOf(body), 0);
    const bold = all.reduce((sum, { body }) => sum + boldCountOf(body), 0);

    expect(platformSections.some(({ body }) => body.includes('示例称呼'))).toBe(true);
    expect(platformSections.some(({ file }) => file.endsWith('05-persona.md'))).toBe(true);
    expect(bold).toBeLessThanOrEqual((chars * BOLD_TOTAL_PER_KILO_CHARS) / 1000);
  });
});
