/**
 * 依赖审计（tasks 1.4 / 1.5）。
 *
 * 宿主只依赖 `@topos/core`。编排框架、应用框架、Electron、antd 聊天 SDK
 * 一旦进 dependencies，循环与 UI 就会长在别人的抽象上。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const manifest = JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf8')) as {
  name: string;
  version: string;
  type: string;
  files?: readonly string[];
  engines?: Record<string, string>;
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

const ORCHESTRATION_BLACKLIST = [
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
  'mastra',
  '@mastra/',
];

const APP_FRAMEWORK_BLACKLIST = [
  'oclif',
  '@oclif/',
  '@nestjs/',
  'commander',
  'yargs',
  'meow',
  'cac',
  'clipanion',
  'inversify',
  'tsyringe',
  'express',
  'fastify',
  'koa',
  'hono',
];

const DESKTOP_BLACKLIST = [
  'electron',
  'electron-builder',
  '@electron/',
  '@ant-design/x',
  '@ant-design/x-sdk',
];

const RUNTIME_ALLOWLIST = ['@topos/core'];

const runtimeDeps = [
  ...Object.keys(manifest.dependencies ?? {}),
  ...Object.keys(manifest.peerDependencies ?? {}),
];

const isBanned =
  (list: readonly string[]) =>
  (name: string): boolean =>
    list.some((banned) => (banned.endsWith('/') ? name.startsWith(banned) : name === banned));

describe('依赖审计', () => {
  it('运行时依赖不含任何 agent 编排框架', () => {
    expect(runtimeDeps.filter(isBanned(ORCHESTRATION_BLACKLIST))).toEqual([]);
  });

  it('运行时依赖不含任何应用框架', () => {
    expect(runtimeDeps.filter(isBanned(APP_FRAMEWORK_BLACKLIST))).toEqual([]);
  });

  it('运行时依赖不含 Electron 与 @ant-design/x 一族', () => {
    expect(runtimeDeps.filter(isBanned(DESKTOP_BLACKLIST))).toEqual([]);
  });

  it('运行时依赖是逐个点名的白名单', () => {
    expect([...runtimeDeps].sort()).toEqual([...RUNTIME_ALLOWLIST].sort());
  });

  it('编排框架在 devDependencies 里同样不允许', () => {
    const devDeps = Object.keys(manifest.devDependencies ?? {});
    expect(devDeps.filter(isBanned(ORCHESTRATION_BLACKLIST))).toEqual([]);
  });
});

describe('包清单', () => {
  it('是 ESM 包，files 只发布 dist 与 bin', () => {
    expect([manifest.name, manifest.type, [...(manifest.files ?? [])].sort()]).toEqual([
      '@topos/host',
      'module',
      ['bin', 'dist'],
    ]);
  });

  it('工作区内引用 @topos/core', () => {
    expect(manifest.dependencies?.['@topos/core']).toBe('workspace:*');
  });

  it('源码里的版本常量与清单一致', async () => {
    const { HOST_VERSION } = await import('@/version.js');
    expect(HOST_VERSION).toBe(manifest.version);
  });
});
