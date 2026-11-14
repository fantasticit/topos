#!/usr/bin/env node
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { __parsePrettierYamlConfig as parseYaml } from 'prettier/plugins/yaml';

const GENERATED_MARKER = '<!-- 由 tools/project-skills.mjs 生成；请勿手改。 -->';
const CANONICAL_DIRECTORY = '.agents/skills';
const CLAUDE_DIRECTORY = '.claude/skills';
const SUMI_GENERATED_MARKER = '<!-- generated-by: sumi update;';

function isSumiSkill(root, name) {
  if (!name.startsWith('sumi-')) {
    return false;
  }
  const file = path.join(root, name, 'SKILL.md');
  return (
    existsSync(file) &&
    lstatSync(file).isFile() &&
    readFileSync(file, 'utf8').includes(SUMI_GENERATED_MARKER)
  );
}
const ALLOWED_FRONTMATTER_KEYS = new Set([
  'name',
  'description',
  'license',
  'compatibility',
  'allowed-tools',
  'metadata',
]);

function normalizedText(text) {
  return text.replaceAll('\r\n', '\n').replaceAll('\r', '\n');
}

function requiredString(metadata, key, source, maximum) {
  const value = metadata[key];
  const length = typeof value === 'string' ? [...value].length : 0;
  if (typeof value !== 'string' || value.trim().length === 0 || length > maximum) {
    throw new Error(`${source} 的 ${key} 必须是 1-${maximum} 个字符的字符串。`);
  }
  return value;
}

function optionalString(metadata, key, source, maximum = Number.POSITIVE_INFINITY) {
  if (!(key in metadata)) {
    return;
  }
  requiredString(metadata, key, source, maximum);
}

function validateMetadata(metadata, source) {
  if (!('metadata' in metadata)) {
    return;
  }
  const value = metadata.metadata;
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${source} 的 metadata 必须是字符串到字符串的映射。`);
  }
  for (const [key, item] of Object.entries(value)) {
    if (key.length === 0 || typeof item !== 'string') {
      throw new Error(`${source} 的 metadata 必须是字符串到字符串的映射。`);
    }
  }
}

function parsedFrontmatter(frontmatter, source) {
  let metadata;
  try {
    metadata = parseYaml(frontmatter);
  } catch (error) {
    throw new Error(`${source} 的 YAML frontmatter 无效：${error.message}`, { cause: error });
  }
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    throw new Error(`${source} 的 YAML frontmatter 必须是映射。`);
  }
  const unexpected = Object.keys(metadata).filter((key) => !ALLOWED_FRONTMATTER_KEYS.has(key));
  if (unexpected.length > 0) {
    throw new Error(`${source} 包含不支持的 frontmatter 键：${unexpected.join('、')}`);
  }
  const name = requiredString(metadata, 'name', source, 64);
  const description = requiredString(metadata, 'description', source, 1024);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(name)) {
    throw new Error(`${source} 的 name 必须使用不含连续连字符的 kebab-case。`);
  }
  optionalString(metadata, 'license', source);
  optionalString(metadata, 'compatibility', source, 500);
  optionalString(metadata, 'allowed-tools', source);
  validateMetadata(metadata, source);
  return { name, description };
}

/** 按 Agent Skills 规范解析 YAML frontmatter 与 Markdown 正文。 */
export function parseSkillDocument(text, source) {
  const lines = normalizedText(text).split('\n');
  if (lines[0] !== '---') {
    throw new Error(`${source} 缺少合法的 YAML frontmatter 起始分隔符。`);
  }
  const closing = lines.indexOf('---', 1);
  if (closing < 2) {
    throw new Error(`${source} 缺少合法的 YAML frontmatter 结束分隔符。`);
  }
  const frontmatter = lines.slice(1, closing).join('\n');
  const { name, description } = parsedFrontmatter(frontmatter, source);
  const body = lines
    .slice(closing + 1)
    .join('\n')
    .trim();
  if (body.length === 0) {
    throw new Error(`${source} 的正文为空。`);
  }
  return { name, description, frontmatter, body };
}

function assertNoLinks(root, label = CANONICAL_DIRECTORY) {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const entryLabel = `${label}/${entry.name}`;
    if (entry.isSymbolicLink()) {
      throw new Error(`${entryLabel} 不能是链接。`);
    }
    if (entry.isDirectory()) {
      assertNoLinks(path.join(root, entry.name), entryLabel);
    }
  }
}

function canonicalSkills(repoRoot) {
  const root = path.resolve(repoRoot, CANONICAL_DIRECTORY);
  if (!existsSync(root) || !lstatSync(root).isDirectory() || lstatSync(root).isSymbolicLink()) {
    throw new Error(`${CANONICAL_DIRECTORY} 必须是实体目录。`);
  }
  assertNoLinks(root);
  const entries = readdirSync(root, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory() && !isSumiSkill(root, entry.name))
    .map((entry) => {
      const skillRoot = path.join(root, entry.name);
      const source = path.join(skillRoot, 'SKILL.md');
      if (!existsSync(source)) {
        throw new Error(`${CANONICAL_DIRECTORY}/${entry.name} 缺少 SKILL.md。`);
      }
      const document = parseSkillDocument(readFileSync(source, 'utf8'), source);
      if (document.name !== entry.name) {
        throw new Error(`${source} 的 name 必须与目录名一致。`);
      }
      return {
        name: document.name,
        description: document.description,
        frontmatter: document.frontmatter,
      };
    })
    .sort((left, right) => left.name.localeCompare(right.name));
}

function claudeEntry(skill) {
  const target = `../../../.agents/skills/${skill.name}/SKILL.md`;
  return `---\n${skill.frontmatter}\n---\n\n${GENERATED_MARKER}\n\n# Claude 发现入口\n\n读取并严格执行项目唯一正文 [\`${target}\`](${target})。正文引用的相对路径均以\n\`.agents/skills/${skill.name}/\` 为基准。本入口不保存技能正文。\n`;
}

function assertPhysicalDirectory(directory, label, mode) {
  if (!existsSync(directory)) {
    if (mode === 'check') {
      throw new Error(`${label} 未同步：目录不存在。`);
    }
    mkdirSync(directory, { recursive: true });
  }
  if (!lstatSync(directory).isDirectory() || lstatSync(directory).isSymbolicLink()) {
    throw new Error(`${label} 必须是实体目录。`);
  }
}

function removeStaleEntries(claudeRoot, expectedNames, mode) {
  for (const entry of readdirSync(claudeRoot, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) {
      throw new Error(`${CLAUDE_DIRECTORY}/${entry.name} 不能是链接。`);
    }
    if (
      !entry.isDirectory() ||
      expectedNames.has(entry.name) ||
      isSumiSkill(claudeRoot, entry.name)
    ) {
      continue;
    }
    const entryRoot = path.join(claudeRoot, entry.name);
    const files = readdirSync(entryRoot);
    const skillPath = path.join(entryRoot, 'SKILL.md');
    const generated =
      files.length === 1 &&
      files[0] === 'SKILL.md' &&
      readFileSync(skillPath, 'utf8').includes(GENERATED_MARKER);
    if (!generated || mode === 'check') {
      throw new Error(`${CLAUDE_DIRECTORY}/${entry.name} 未同步或不是生成入口。`);
    }
    unlinkSync(skillPath);
    rmdirSync(entryRoot);
  }
}

export function syncProjectSkills({ repoRoot, mode }) {
  if (mode !== 'check' && mode !== 'write') {
    throw new Error('mode 必须是 check 或 write。');
  }
  const skills = canonicalSkills(repoRoot);
  const claudeRoot = path.resolve(repoRoot, CLAUDE_DIRECTORY);
  assertPhysicalDirectory(claudeRoot, CLAUDE_DIRECTORY, mode);
  removeStaleEntries(claudeRoot, new Set(skills.map(({ name }) => name)), mode);

  for (const skill of skills) {
    const entryRoot = path.join(claudeRoot, skill.name);
    assertPhysicalDirectory(entryRoot, `${CLAUDE_DIRECTORY}/${skill.name}`, mode);
    const entryPath = path.join(entryRoot, 'SKILL.md');
    const entries = readdirSync(entryRoot);
    const unexpected = entries.filter((entry) => entry !== 'SKILL.md');
    if (unexpected.length > 0) {
      throw new Error(
        `${CLAUDE_DIRECTORY}/${skill.name} 只能包含生成的 SKILL.md，发现：${unexpected.join('、')}`,
      );
    }
    const hasEntry = entries.includes('SKILL.md');
    if (hasEntry) {
      const entry = lstatSync(entryPath);
      if (entry.isSymbolicLink() || !entry.isFile()) {
        throw new Error(`${CLAUDE_DIRECTORY}/${skill.name}/SKILL.md 必须是实体文件。`);
      }
    }
    const expected = claudeEntry(skill);
    if (hasEntry && normalizedText(readFileSync(entryPath, 'utf8')) === expected) {
      continue;
    }
    if (mode === 'check') {
      throw new Error(`${CLAUDE_DIRECTORY}/${skill.name}/SKILL.md 未同步。`);
    }
    writeFileSync(entryPath, expected);
  }
  return skills.map(({ name }) => name);
}

function cliArguments(args) {
  const writes = args.includes('--write');
  const checks = args.includes('--check');
  if (writes === checks) {
    throw new Error('请且只请指定 --check 或 --write。');
  }
  const mode = writes ? 'write' : 'check';
  const rootIndex = args.indexOf('--repo-root');
  const repoRoot =
    rootIndex >= 0
      ? args[rootIndex + 1]
      : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  if (!repoRoot) {
    throw new Error('--repo-root 缺少路径。');
  }
  return { mode, repoRoot };
}

const launched =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (launched) {
  try {
    const options = cliArguments(process.argv.slice(2));
    const skills = syncProjectSkills(options);
    process.stdout.write(`项目 skill 入口已同步（${skills.length} 个）。\n`);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
