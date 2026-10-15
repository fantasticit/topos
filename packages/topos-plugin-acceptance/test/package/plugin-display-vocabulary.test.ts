/**
 * **插件卡上那枚图标与那档色调，必须是界面认得的。**
 *
 * L0 呈现描述里的 `icon` / `tone` 是**不透明字符串**：核心不复制界面那两张表（复制就有
 * 两份会漂移的答案），界面认不出即降级——图标落拼图、色调落中性档，**不抛、不报**。
 * 那条降级是对的：运行时装进来的插件写错一个名字，不该让转录白屏。
 *
 * 但它对**仓里自带的这几块能力**是个坑：写错一个字母，卡照样画得出来，只是从此那枚
 * 图标变成拼图、那档色调变成灰的，而**没有任何一处会报错**。这与工具中文名那条用例
 * 守的是同一种病（那三张表就是这么散掉的），因此判据也照抄它：**扫插件的源码树，
 * 按前缀枚举而不是抄一份包名清单**——抄下来的那份漏掉下一个新插件时同样不报错。
 *
 * **放在验收包而不在 App**：它扫的是官方插件的源码树，属于架构验收（design §20.1）；
 * 放在 App 平台测试里，删掉任一官方插件包（删包终验）就会让「至少三块」那条断言失败。
 *
 * 扫的是**呈现描述里的**那两个字段，不是任意的 `icon:` / `tone:`：插件源码里还有别的
 * 东西带这两个键（工具身份表就在界面这边，但插件自己也可能有配置项）。锚点因此是
 * `extensionDisplayEvent` / `ExtensionDisplay` 出现过的那些文件——它们就是 L0 的生产端。
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { AGENT_ICON_KEYS, AGENT_TONES } from '@topos/ui/shared/lib/agent-identity.js';

const PACKAGES_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

/** 插件源码树，**按前缀枚举**（理由见文件头）。 */
function pluginSourceDirs(): readonly string[] {
  return readdirSync(PACKAGES_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith('topos-plugin-'))
    .map((entry) => path.join(PACKAGES_DIR, entry.name, 'src'))
    .filter((dir) => existsSync(dir));
}

function typeScriptFilesIn(dir: string): readonly string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...typeScriptFilesIn(full));
    } else if (entry.name.endsWith('.ts')) {
      found.push(full);
    }
  }
  return found;
}

/** 注释里写满了 `icon` / `tone` 这类字样，审计前必须去掉，否则全是误报。 */
function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
}

interface Usage {
  readonly file: string;
  readonly key: 'icon' | 'tone';
  readonly value: string;
}

/**
 * 全部 L0 生产端文件里写下的 `icon` / `tone` 字面量。
 *
 * **只看造呈现描述的那些文件**：锚点是 `ExtensionDisplay` 或 `extensionDisplayEvent`
 * ——两者之一出现过，这个文件才是 L0 的生产端。
 */
function displayVocabulary(): readonly Usage[] {
  const found: Usage[] = [];
  for (const dir of pluginSourceDirs()) {
    for (const file of typeScriptFilesIn(dir)) {
      const text = stripComments(readFileSync(file, 'utf8'));
      if (!/ExtensionDisplay|extensionDisplayEvent/.test(text)) {
        continue;
      }
      for (const match of text.matchAll(/\b(icon|tone):\s*'([^']*)'/g)) {
        found.push({
          file: path.relative(PACKAGES_DIR, file),
          key: match[1] as 'icon' | 'tone',
          value: match[2] ?? '',
        });
      }
    }
  }
  return found;
}

describe('插件呈现描述里的图标与色调', () => {
  /**
   * **这条会随着 L0 的生产端变多而自动扩面**——它扫的是目录，不是一份清单。
   * 清单为空时下面那条会红：扫不到东西与"全都合规"在断言上长得一模一样。
   */
  it('每一个都落在界面的闭集里——落不进去的会静静地变成拼图和灰色', () => {
    const offenders = displayVocabulary().filter((one) =>
      one.key === 'icon'
        ? !AGENT_ICON_KEYS.includes(one.value as (typeof AGENT_ICON_KEYS)[number])
        : !AGENT_TONES.includes(one.value as (typeof AGENT_TONES)[number]),
    );

    expect(offenders).toEqual([]);
  });

  it('真的扫到了 L0 生产端——扫不到与全都合规在断言上分不开', () => {
    const usages = displayVocabulary();

    // 至少三块能力发呈现描述，每块至少一个图标 + 一档色调。
    expect(usages.filter((one) => one.key === 'icon').length).toBeGreaterThanOrEqual(3);
    expect(usages.filter((one) => one.key === 'tone').length).toBeGreaterThanOrEqual(3);
  });
});
