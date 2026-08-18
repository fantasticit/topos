/**
 * **运行时装了哪些工具，界面就得认得出哪些。**
 *
 * 认不出的工具原样显示标识（那条裁决是对的：硬造一个中文名比露出标识更糟）。但那是
 * 给**用户自己装的东西**留的后路，不该被 `@topos/core` 自带的工具用上——core 那边加一个
 * 工具、这边忘了给名字，界面上就出现一行 `artifact_publish`，而**没有任何地方会报错**。
 *
 * 判据取 core 转出的那份默认工具名清单：它就是模型看得见的那一套。
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { toolIdentityOf } from '@/agent-identity.js';
import { toolLabelOf } from '@/process-names.js';

/**
 * core 那边**实际装得出来的工具名**。
 *
 * 不用 `DEFAULT_TOOL_NAMES`：那只有七个基础工具，`work_*`、`subagent_*`、`artifact_*`
 * 这些按配置装的一个都不在里面——拿它当判据，漏掉 `artifact_publish` 也照样绿
 * （实测：这条用例一开始就是这么绿的）。
 *
 * 也不在这边另抄一份名单：抄下来的那份与 core 漂移，只是把同一个问题挪了个地方。
 * 因此直接读 core 的工具源码，认两种写法：`export const X_TOOL_NAME = '…'`
 * 与工具对象里的 `name: '…'`。
 */
const TOOLS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../topos-core/src/tools',
);

function coreToolNames(): readonly string[] {
  const names = new Set<string>();
  for (const file of readdirSync(TOOLS_DIR).filter((one) => one.endsWith('.ts'))) {
    const text = readFileSync(path.join(TOOLS_DIR, file), 'utf8');
    for (const match of text.matchAll(/_TOOL_NAME = '([A-Za-z_]+)'/g)) {
      names.add(match[1] as string);
    }
    for (const match of text.matchAll(/\n\s+name: '([A-Za-z][A-Za-z_]*)',/g)) {
      const name = match[1] as string;
      // 工具名要么是 PascalCase 的那七个，要么是 snake_case；别的 `name:` 是别的东西。
      if (/^[A-Z][a-zA-Z]*$/.test(name) || /^[a-z]+(_[a-z]+)+$/.test(name)) {
        names.add(name);
      }
    }
  }
  return [...names].sort();
}

const DEFAULT_TOOL_NAMES = coreToolNames();

describe('内置工具的中文名', () => {
  it('清单不是空的——空清单会让下面每条断言空转', () => {
    expect(DEFAULT_TOOL_NAMES.length).toBeGreaterThan(5);
  });

  it('每个都有中文名，没有一个漏成原样显示', () => {
    const missing = DEFAULT_TOOL_NAMES.filter((name) => toolLabelOf(name) === name);

    expect(missing).toEqual([]);
  });

  it('每个都有自己的图标与色调，没有一个落到兜底那把扳手', () => {
    const fallback = DEFAULT_TOOL_NAMES.filter((name) => toolIdentityOf(name).icon === 'wrench');

    expect(fallback).toEqual([]);
  });

  it('用户自己装的工具仍然原样显示——那条后路不能被这次收紧堵死', () => {
    expect(toolLabelOf('mcp__github__create_issue')).toBe('mcp__github__create_issue');
    expect(toolIdentityOf('mcp__github__create_issue').icon).toBe('wrench');
  });
});
