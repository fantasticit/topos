/**
 * 依赖审计（tasks 1.4 / 1.5）。
 *
 * 宿主只依赖 `@topos/core`。编排框架、应用框架、Electron、antd 聊天 SDK
 * 一旦进 dependencies，循环与 UI 就会长在别人的抽象上。
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/** 递归列出一棵源码树里的 `.ts`。**只看 `src/`**：测试引到不算接线。 */
function sourceFilesOf(dir: string): readonly string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return sourceFilesOf(full);
    }
    return entry.name.endsWith('.ts') ? [full] : [];
  });
}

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

/**
 * - `@topos/core`：协议与运行时本体。
 * - `@topos/doctor`：环境自检（探测只此一份），由控制面的 `doctor.check` 消费。
 *
 * 这一行曾经是一笔如实记着的欠账：声明先写、消费者后到。先写是刻意的——
 * `build-sidecar.mjs` 照着依赖把包铺进 sidecar，而**铺漏了是静默失败**（koffi 那次
 * 就是这么废了很久没人发现的，现象只是"诊断页一片空白"）。欠账已还，且下面那条
 * 用例把它钉住了：**声明了就必须有非测试的消费者**，否则它只是一份铺进产物的死重。
 */
/**
 * - `@topos/plugin-workflow` / `@topos/plugin-memory` / `@topos/plugin-context`：
 *   三块能力。它们此前住在 core 里，搬出去之后**装配它们是宿主的事**——桌面宿主是
 *   两个组合根之一，这三条依赖就是"这个部署装了流程、记忆、上下文管理"这句话的落点。
 *   **逐个点名**，不许开 `@topos/plugin-*` 通配：否则"这个部署装了什么"就从一份
 *   可读的清单退化成一次 glob 匹配，而 `build-sidecar.mjs` 照着这份清单铺产物。
 */
/**
 * - `@topos/experts`：随仓预制的专家与专家团（资产 + 一个读取函数）。**是依赖不是
 *   插件**——它一行运行时代码都不注册，`build-sidecar.mjs` 照着这份清单铺产物，
 *   漏铺的现象是「专家清单里少了 27 个人」而没有任何一处报错。
 */
/**
 * - `@topos/plugin-assistant-channels` 与两个 `@topos/assistant-channel-*`：桌面组合根持有消息通道引擎，
 *   并明确装配微信和企业微信两个提供方。它们必须随 sidecar 一起铺进桌面产物。
 */
const RUNTIME_ALLOWLIST = [
  '@larksuiteoapi/node-sdk',
  '@topos/connector-feishu',
  '@topos/connector-github',
  '@topos/connector-netease-mail',
  '@topos/connector-notion',
  '@topos/connector-canva',
  '@topos/connector-tencent-meeting',
  '@topos/assistant-channel-wecom',
  '@topos/assistant-channel-weixin',
  '@topos/plugin-assistant-channels',
  '@topos/core',
  '@topos/doctor',
  '@topos/experts',
  '@topos/plugin-app-theme',
  '@topos/plugin-desktop-pet',
  '@topos/plugin-artifact',
  '@topos/plugin-automation',
  '@topos/plugin-skill',
  '@topos/plugin-context',
  '@topos/plugin-memory',
  // 组合根读取统一目录与贡献表，不从这里感知具体插件清单。
  '@topos/plugin-runtime',
  '@topos/plugin-mcp',
  '@topos/plugin-external-agent',
  '@topos/plugin-subagent',
  '@topos/plugin-team',
  '@topos/plugin-trajectory',
  '@topos/plugin-image-understanding',
  '@topos/plugin-image-generation',
  '@topos/plugin-wiki',
  '@topos/plugin-work',
  '@topos/plugin-workflow',
];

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

  /**
   * **声明了就必须有人用。**
   *
   * 本仓为"有实现、有用例、导出了，全仓零调用者"付过学费（`orphanJobsOf`）。
   * 一个只在 `package.json` 里的依赖比那更糟：它会被 `build-sidecar.mjs` 老老实实
   * 铺进桌面产物，占着体积、还让人以为那条线已经接上了。
   *
   * 判据落在**非测试源码**上：只有 `test/` 引它，说明产线路径压根没走过它。
   */
  it('每一个运行时依赖都有非测试的消费者', () => {
    const sources = sourceFilesOf(path.join(packageRoot, 'src'));
    const orphans = runtimeDeps.filter(
      (name) =>
        !sources.some(
          (file) =>
            new RegExp(`from '${name}(/[a-z-]+)?'`).test(readFileSync(file, 'utf8')) ||
            readFileSync(file, 'utf8').includes(`require.resolve('${name}/package.json')`),
        ),
    );
    expect(orphans).toEqual([]);
  });

  it('编排框架在 devDependencies 里同样不允许', () => {
    const devDeps = Object.keys(manifest.devDependencies ?? {});
    expect(devDeps.filter(isBanned(ORCHESTRATION_BLACKLIST))).toEqual([]);
  });
});

describe('包清单', () => {
  /**
   * `prompts` 是**产物的一部分**，不是开发期文件：宿主自带的人格节住在那里
   * （`src/prompts.ts` 的 `HOST_PROMPTS_DIR`）。少发它的后果不报错——装完包的宿主
   * 照常起得来，只是模型又开始自称"AI 助手"。这条清单因此是白名单：多一样、少一样都要红。
   */
  it('是 ESM 包，files 只发布运行文件、提示词与腾讯会议组件', () => {
    expect([manifest.name, manifest.type, [...(manifest.files ?? [])].sort()]).toEqual([
      '@topos/host',
      'module',
      ['bin', 'dist', 'prompts'],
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
