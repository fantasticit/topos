#!/usr/bin/env node
/**
 * Agent PostToolUse 钩子入口（Claude Code / Codex）。
 *
 * Agent 在 Edit / Write / apply_patch 后，会把工具负载以 JSON 形式写入本进程 stdin。
 * 本脚本从 Claude 的 `tool_input.file_path` 或 Codex 的 `tool_input.command` 中提取路径，
 * **只校验本次编辑的文件**，再委托
 * `verify-files.mjs`（ESLint 风格/复杂度 + 禁外键）。
 *
 * 为什么不直接让钩子跑 `verify-files.mjs`：后者无参数时会校验「整个工作区的改动文件」，
 * 在改动量大的 feature 分支上，编辑任意一个文件（哪怕是 .md）都会触发对全树几百个文件的
 * lint，既慢又会把无关的在途代码违规回灌给模型。按编辑文件精确校验才符合
 * control/rules/coding-standards.md §1.7 对「每次编辑后即时校验」的定位。
 *
 * 退出码：0 通过或无需校验；2 阻断并回灌错误（Sumi 编辑后钩子的约定）。
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));

export function extractEditedFilePaths(payload) {
  const filePath = payload?.tool_input?.file_path;
  if (typeof filePath === 'string' && filePath.length > 0) {
    return [filePath];
  }

  const patch = payload?.tool_input?.command;
  if (typeof patch !== 'string') {
    return [];
  }

  const paths = [];
  const fileHeader = /^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/gm;
  for (const match of patch.matchAll(fileHeader)) {
    const editedPath = match[1].trim();
    if (editedPath.length > 0 && !paths.includes(editedPath)) {
      paths.push(editedPath);
    }
  }
  return paths;
}

function readPayload() {
  let raw = '';
  try {
    raw = readFileSync(0, 'utf8'); // fd 0 = stdin
  } catch {
    return null;
  }
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function main() {
  const filePaths = extractEditedFilePaths(readPayload());

  // 无法判定被编辑文件（负载缺失/解析失败）时放行，避免误阻断正常编辑。
  if (filePaths.length === 0) {
    return 0;
  }

  const result = spawnSync('node', [resolve(here, 'verify-files.mjs'), ...filePaths], {
    // Sumi 只把失败命令的 stderr 送回宿主；ESLint 默认把诊断写到 stdout。
    stdio: ['ignore', process.stderr, process.stderr],
  });
  return result.status === 0 ? 0 : 2;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
