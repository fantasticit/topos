import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const directory = join(process.cwd(), 'control', 'rules');
const index = readFileSync(join(directory, 'development.md'), 'utf8');
const files = readdirSync(directory)
  .filter((name) => name.endsWith('.md') && name !== 'development.md')
  .sort();
const referenced = new Set(
  [...index.matchAll(/`control\/rules\/([a-z0-9-]+\.md)`/gu)].map((match) => match[1]),
);
const problems = [];

if (existsSync(join(process.cwd(), 'rules'))) {
  problems.push('仓库根目录仍存在 rules/；规范正文应只在 control/rules/。');
}
if (files.length === 0) {
  problems.push('control/rules/ 中没有规范正文。');
}
for (const file of files) {
  if (!referenced.has(file)) {
    problems.push(`入口未列出 control/rules/${file}。`);
  }
}
for (const file of referenced) {
  if (!files.includes(file)) {
    problems.push(`入口引用的 control/rules/${file} 不存在。`);
  }
}

if (problems.length) {
  for (const problem of problems) {
    process.stderr.write(`${problem}\n`);
  }
  process.exitCode = 1;
} else {
  process.stdout.write(`control 规范目录与入口一致（${files.length} 份正文）。\n`);
}
