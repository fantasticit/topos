import { lstatSync } from 'node:fs';

import { isGeneratedSkillEntry, isSkillAsset, isSumiGeneratedAsset } from './tools/lint-scope.mjs';

/**
 * lint-staged 配置。
 *
 * 项目级 skill 正文只在 `.agents/skills/`。仓库仍可能包含其它符号链接；prettier 对
 * 「显式传入的符号链接」会直接报错，且 `.prettierignore` 对显式路径无效——因此文本
 * 任务先剔除符号链接，再交给 prettier。
 */
const dropSymlinks = (files) =>
  files.filter((f) => {
    try {
      return !lstatSync(f).isSymbolicLink();
    } catch {
      return false;
    }
  });

const dropVendored = (files) =>
  dropSymlinks(files).filter(
    (f) => !f.includes('/node_modules/') && !isSkillAsset(f) && !isSumiGeneratedAsset(f),
  );

/**
 * 评测夹具里故意损坏的文件，prettier 解析不了；显式路径也不会走 .prettierignore。
 * 生成的技能入口也在此剔除：它的唯一写者是 `skills:sync`，格式化会让 `skills:check` 永远不过。
 * 锁文件由 pnpm 序列化；Prettier 会把它全量展开，制造数千行无语义差异。
 */
const dropUnformattable = (files) =>
  dropVendored(files).filter(
    (f) =>
      !f.endsWith('/eval/fixtures/c07-fix-json/broken.json') &&
      !f.endsWith('/pnpm-lock.yaml') &&
      !isGeneratedSkillEntry(f),
  );

const BATCH = 40;

function batchesOf(files) {
  const batches = [];
  for (let i = 0; i < files.length; i += BATCH) {
    batches.push(files.slice(i, i + BATCH));
  }
  return batches;
}

function quoted(files) {
  return files.map((file) => JSON.stringify(file)).join(' ');
}

export default {
  '*.{ts,tsx,js,mjs,cjs}': (files) => {
    const real = dropVendored(files);
    if (real.length === 0) {
      return [];
    }
    return batchesOf(real).flatMap((batch) => [
      `eslint --fix --max-warnings=0 ${quoted(batch)}`,
      `prettier --write ${quoted(batch)}`,
    ]);
  },
  // 禁占位域名 / 邮箱 / 非环回 IP:端口：与 ESLint 规则 topos/no-placeholder-domain 共用同一份正则。
  'packages/*/{src,test}/**/*.{ts,tsx}': 'node tools/check-no-placeholder.mjs',
  '*.{json,md,yaml,yml}': (files) => {
    const real = dropUnformattable(files);
    if (real.length === 0) {
      return [];
    }
    return batchesOf(real).map((batch) => `prettier --write ${quoted(batch)}`);
  },
};
