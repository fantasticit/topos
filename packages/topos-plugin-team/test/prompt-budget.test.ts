/**
 * **本包提示词节的体量与装配条件**（`openspec/changes/topos-prompt-hygiene-and-web-access`
 * design §1.5「体量闸」）。
 *
 * 矫正前三节共 10074 字节，`68-team.md` 一节 7070 字节。裁决是 68 节压到 4KB 以下、
 * 全部节合计不超过矫正前的 65%（6548 字节）。数字写死在这里是刻意的：它是一条上限，
 * 不是一个会随内容"自然增长"的观测值——要加字先回答为什么这一条该放宽。
 *
 * 顺带钉一条结构：每份节文件 frontmatter 里的 `when` 都是本包自己声明的标志。引用别的
 * 插件的合成标志（`plugin.xxx`）在那个插件不在场时会以 `UNKNOWN_FLAG` 让整份提示词装不
 * 出来，而本包的用例里一个都看不见。
 */
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { TEAM_PROMPTS_DIR, teamPromptFlags } from '@/runtime';

const TOTAL_LIMIT_BYTES = 6548;
const SINGLE_LIMIT_BYTES = 4096;

async function sections(): Promise<readonly { readonly name: string; readonly text: string }[]> {
  const names = (await readdir(TEAM_PROMPTS_DIR)).filter((name) => name.endsWith('.md')).sort();
  return Promise.all(
    names.map(async (name) => ({
      name,
      text: await readFile(path.join(TEAM_PROMPTS_DIR, name), 'utf8'),
    })),
  );
}

describe('团队提示词节的体量', () => {
  it('有内容——一个空目录会让下面两条恒绿', async () => {
    expect((await sections()).length).toBeGreaterThan(0);
  });

  it('单节不超过 4KB', async () => {
    for (const section of await sections()) {
      expect(Buffer.byteLength(section.text, 'utf8'), section.name).toBeLessThanOrEqual(
        SINGLE_LIMIT_BYTES,
      );
    }
  });

  it('全部节合计不超过矫正前的 65%', async () => {
    const total = (await sections()).reduce(
      (sum, section) => sum + Buffer.byteLength(section.text, 'utf8'),
      0,
    );

    expect(total).toBeLessThanOrEqual(TOTAL_LIMIT_BYTES);
  });
});

describe('团队提示词节的装配条件', () => {
  it('每份节的 when 都是本包自己声明的标志', async () => {
    const declared = new Set(Object.keys(teamPromptFlags({})));
    for (const section of await sections()) {
      const when = /^when:\s*!?([A-Za-z_][A-Za-z0-9_.]*)\s*$/mu.exec(section.text)?.[1];

      expect(when, `${section.name} 没有 when`).not.toBeUndefined();
      expect(declared.has(when ?? ''), `${section.name} 的 when=${String(when)}`).toBe(true);
    }
  });
});
