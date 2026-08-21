/**
 * **视觉真的装到了模型面前**（`@topos/plugin-vision`）。
 *
 * 凭据与端点来自**共用的那份模型档案**（`<home>/config.json` 的 `models.visionId` 与
 * `models.imageGenId` 两格）——与桌面端读的是同一个文件，因此"我在桌面端指定的视觉
 * 模型"在命令行里也算数。这条不是顺手写的：模型档案那个文件开篇就写着「三端共读同一
 * 份」，各存一份的下场是同一台机器上要配两遍。
 *
 * **两格互不蕴含**：看图与生图往往不是同一个模型（Claude 全系不生图；GPT-4o 看得了
 * 图，生图要 `gpt-image-1` 走另一个端点）。因此这里有四种组合要守，不是两种。
 *
 * 断言落在两处，缺一不可：
 *
 *  1. **模型请求的工具表**——`image_describe` 有没有真的到模型手上；
 *  2. **会话日志里 `system.prompt` 的 `sections`**——`54-vision.md` 那一节有没有装上。
 *     用结构化的节清单而不是正文措辞：文案改一次就得改一次用例。
 *
 * 反过来那一半同样要守：**没指定视觉档案就整块不装**，而且是"明确的可用状态"而不是崩。
 * 这是绝大多数机器上的常态——装一条问了必然失败的路，模型会反复重试直到把步数耗光。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { SYSTEM_CONFIG_KEY, openSessionLog, type ModelProfileDoc } from '@topos/core';

import { runCli } from '@/cli.js';
import { ENV_KEYS } from '@/commands/config.js';
import { createInProcessConnector } from '@/commands/connect.js';
import { openProcess, openWorkspace } from '@/commands/runtime.js';

import { fakeModel, makeHome, saysTurn } from '../fixtures/agent-home.js';
import type { FakeModel, TempHome } from '../fixtures/agent-home.js';

const FIXED_TS = 1_700_000_000_000;
const SESSION_ID = 'sess-vision';
const SILENT = { out: () => undefined, err: () => undefined };
const homes: TempHome[] = [];

function home(): TempHome {
  const made = makeHome();
  homes.push(made);
  return made;
}

afterEach(async () => {
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

/** 用户在设置里指定了哪几格。**两格互不蕴含**，见文件头。 */
interface Configured {
  readonly vision?: boolean;
  readonly imageGen?: boolean;
}

/** 往共用档案里写一个档案，并按 `configured` 指定给看图 / 生图用。 */
async function plantProfile(temp: TempHome, configured: Configured): Promise<void> {
  const env = { [ENV_KEYS.home]: temp.home };
  const runtime = openProcess({ home: temp.home, env });
  try {
    const doc: ModelProfileDoc = {
      currentId: 'p1',
      ...(configured.vision === true ? { visionId: 'p1' } : {}),
      ...(configured.imageGen === true ? { imageGenId: 'p1' } : {}),
      profiles: [
        {
          id: 'p1',
          displayName: '桌面端配的那个',
          baseUrl: 'http://127.0.0.1:8080',
          model: '共用模型',
          fillUsage: [],
        },
      ],
      secrets: { p1: 'sk-共用' },
    };
    await runtime.docs.write(
      SYSTEM_CONFIG_KEY,
      JSON.stringify({ version: 1, models: doc, workspaces: [] }),
    );
  } finally {
    runtime.dispose();
  }
}

async function runOnce(
  temp: TempHome,
): Promise<{ model: FakeModel; env: Readonly<Record<string, string>> }> {
  const env = temp.env({});
  const model = fakeModel([saysTurn('好')]);
  await runCli(['run', '看看这张图', '--session', SESSION_ID], SILENT, {
    env,
    now: () => FIXED_TS,
    connect: createInProcessConnector({ modelTransport: model, now: () => FIXED_TS }),
  });
  return { model, env };
}

function toolNames(model: FakeModel): readonly string[] {
  return (model.requests[0]?.tools ?? []).map((one) => one.name);
}

/** 本次装配用了哪几节提示词。**结构化**，不看正文一个字。 */
async function sectionsOf(env: Readonly<Record<string, string>>): Promise<readonly string[]> {
  const runtime = openProcess({ home: env[ENV_KEYS.home] as string, env });
  try {
    const workspace = await openWorkspace(runtime, {
      userId: 'local',
      workspaceId: 'default',
      createIfMissing: false,
    });
    try {
      const records = await openSessionLog({
        store: workspace.events,
        sessionId: SESSION_ID,
      }).records();
      for (const record of records) {
        if (record.value.type === 'system.prompt') {
          return (record.value.sections ?? []).map((one) => one.split(/[\\/]/).pop() ?? one);
        }
      }
      return [];
    } finally {
      workspace.dispose();
    }
  } finally {
    runtime.dispose();
  }
}

describe('指定了视觉档案的机器', () => {
  it('工具表里有 image_describe，装配面里有看图那一节', async () => {
    const temp = home();
    await plantProfile(temp, { vision: true });

    const { model, env } = await runOnce(temp);

    expect(toolNames(model)).toContain('image_describe');
    expect(await sectionsOf(env)).toContain('54-vision.md');
  });

  /**
   * **配了视觉不等于配了生图。** 「能识图的模型一般也能生图」不成立：Claude 全系不
   * 生图，GPT-4o 生图要换成 `gpt-image-1` 走另一个端点。装上一条问了必然失败的
   * `image_generate`，模型不会停下来问——它会改描述再试，直到把步数耗光。
   */
  it('没配生图时既没有 image_generate，生图那一节也不在装配面里', async () => {
    const temp = home();
    await plantProfile(temp, { vision: true });

    const { model, env } = await runOnce(temp);

    expect(toolNames(model)).not.toContain('image_generate');
    expect(await sectionsOf(env)).not.toContain('55-image-gen.md');
  });
});

/**
 * **命令行照装生图**（这是本宿主的装配决定，理由写在 `runtime.ts` 那个调用点上）：
 * 它与看图那一半共用同一条装配，刻意不装反而要在命令行这一侧加一条特例。
 * 唯一的降级是明确的：命令行今天对扩展事件是静默丢弃的，所以画完那张卡没人看。
 */
describe('指定了生图档案的机器', () => {
  it('工具表里有 image_generate，装配面里有生图那一节', async () => {
    const temp = home();
    await plantProfile(temp, { imageGen: true });

    const { model, env } = await runOnce(temp);

    expect(toolNames(model)).toContain('image_generate');
    expect(await sectionsOf(env)).toContain('55-image-gen.md');
  });

  it('只配了生图就没有 image_describe——两格是两次不同的授权', async () => {
    const temp = home();
    await plantProfile(temp, { imageGen: true });

    const { model, env } = await runOnce(temp);

    expect(toolNames(model)).not.toContain('image_describe');
    expect(await sectionsOf(env)).not.toContain('54-vision.md');
  });
});

describe('两格都没指定的机器', () => {
  /**
   * **整块不装，而不是崩**：摘掉一块得到的必须是一个明确的可用状态
   * （`preview.seam` 那条样板）。这一轮照常跑完、提示词照常装得出来。
   */
  it('一件视觉工具都没有，两节也都不在装配面里', async () => {
    const temp = home();
    await plantProfile(temp, {});

    const { model, env } = await runOnce(temp);

    expect(toolNames(model).filter((name) => name.startsWith('image_'))).toEqual([]);
    const sections = await sectionsOf(env);
    expect(
      sections.filter((name) => name === '54-vision.md' || name === '55-image-gen.md'),
    ).toEqual([]);
    // 防空头支票：这一轮真的装出了一份提示词，不是整个装配崩了导致两条都"没有"。
    expect(sections.length).toBeGreaterThan(0);
  });
});
