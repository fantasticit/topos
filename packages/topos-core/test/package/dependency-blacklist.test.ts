import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const manifest = JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf8')) as {
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
};

/**
 * 禁止清单：agent / graph / chain 编排框架。
 *
 * Topos 的存在理由就是不把质量旋钮交给别人的编排层；一旦这些包进入 dependencies，
 * 循环、工具、上下文策略会立刻长在框架的抽象上，后续再拆的代价是重写。
 * 前缀匹配，覆盖同族的 scope 包（如 @langchain/* 、@ai-sdk/*）。
 */
const BLACKLIST = [
  'langchain',
  '@langchain/',
  'langgraph',
  '@langgraph/',
  'deepagents',
  'pi-coding-agent',
  '@mariozechner/pi-',
  '@anthropic-ai/claude-agent-sdk',
  '@anthropic-ai/claude-code',
  'ai',
  '@ai-sdk/',
  'llamaindex',
  'crewai',
  'autogen',
];

const runtimeDeps = [
  ...Object.keys(manifest.dependencies ?? {}),
  ...Object.keys(manifest.peerDependencies ?? {}),
];

/**
 * 运行时依赖的**白名单**。逐个点名，且只有一个。
 *
 * `openai` 是模型接入的官方 SDK（design D1）：OpenAI 的接口形状是当前的事实标准，
 * 绝大多数端点都提供兼容层，自写 HTTP 客户端等于长期追着各端点的分块形态、错误结构、
 * 字段差异做适配，而那些适配不产生任何本项目独有的价值。
 *
 * **放行它不等于放松这条约束**：禁的是**规定 agent 怎么想**的编排框架——循环、
 * 工具调度、审批、上下文管理必须留在本项目手里。API 客户端不在此列，编排框架仍然全禁。
 * 白名单从空集变成单元素集，而不是变成一条"别太多就行"的软规矩。
 */
const RUNTIME_ALLOWLIST = ['openai'];

const isBlacklisted = (name: string): boolean =>
  BLACKLIST.some((banned) => (banned.endsWith('/') ? name.startsWith(banned) : name === banned));

describe('依赖黑名单', () => {
  it('dependencies / peerDependencies 不含任何 agent 编排框架', () => {
    expect(runtimeDeps.filter(isBlacklisted)).toEqual([]);
  });

  it('运行时依赖是逐个点名的白名单，眼下恰好只有官方 SDK 一个', () => {
    // 白名单从空集变成单元素集，判据仍然是"整体相等"而不是"数量别太多"：
    // 后者是一条软规矩，第二个依赖会以「反正还没超」的姿态混进来。
    expect([...runtimeDeps].sort()).toEqual([...RUNTIME_ALLOWLIST].sort());
  });

  it('白名单里的那一个也必须扛得住黑名单——放行不等于免检', () => {
    expect(RUNTIME_ALLOWLIST.filter(isBlacklisted)).toEqual([]);
  });

  it('黑名单匹配规则本身有效：精确名与 scope 前缀都能命中', () => {
    expect(isBlacklisted('ai')).toBe(true);
    expect(isBlacklisted('@langchain/core')).toBe(true);
    expect(isBlacklisted('@anthropic-ai/claude-agent-sdk')).toBe(true);
    // 不得误伤：名字里含 ai 的正常包必须放行
    expect(isBlacklisted('aim')).toBe(false);
    expect(isBlacklisted('fast-xml-parser')).toBe(false);
  });
});
