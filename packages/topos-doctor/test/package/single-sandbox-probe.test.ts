/**
 * **沙箱探测只此一份。**
 *
 * `topos doctor` 自己的注释把这条风险写死了：「**同一份探测，两个消费者**——
 * 自检说 partial 而归档说 full 是最能误导人的那种不一致，而两处各写一遍探测
 * 正是它的来路」。桌面端要接诊断页时最省事的做法就是照着 cli 那段再抄一遍，
 * 而抄出来的第二份不会有任何东西报错，只会在某一台机器上给出与命令行不同的答案。
 *
 * 判据取「文件级」：一个文件既调 `confine(`、又读得出**档位**（词元 `enforcement`），
 * 那它就是在做沙箱探测。只调 `confine` 不看档位的是**能力门**（"这台机器包不包得出
 * 受限命令行"，答案是布尔），那是另一回事，不在射程内。
 *
 * 手法照抄 `@topos/core` 的 `test/package/command-tool-vocabulary.test.ts`：
 * 机械枚举，不逐个 grep——逐个 grep 靠不住，这条要防的正是"下次有人又抄一份"。
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const PACKAGES_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

/**
 * 豁免只有一个包：**`@topos/core` 自己就是沙箱接缝的实现**。
 * 后端、组合根、功能探针都住在那里，它们不是"第二份探测"，它们是被探测的那个东西。
 */
const SEAM_OWNER = 'topos-core';

/** 唯一允许产出 `SandboxFacts` 的地方。 */
const THE_PROBE = path.join('topos-doctor', 'src', 'node', 'sandbox.ts');

function sourceFiles(dir: string, into: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (entry === 'node_modules' || entry === 'dist' || entry.startsWith('.')) {
      continue;
    }
    if (statSync(full).isDirectory()) {
      sourceFiles(full, into);
    } else if (/\.tsx?$/.test(entry)) {
      into.push(full);
    }
  }
  return into;
}

/** 各包的 `src/`。测试目录不在射程内：那里造替身、断言档位都是正常的。 */
function allSources(): readonly string[] {
  const found: string[] = [];
  for (const pkg of readdirSync(PACKAGES_DIR)) {
    if (pkg === SEAM_OWNER) {
      continue;
    }
    const src = path.join(PACKAGES_DIR, pkg, 'src');
    try {
      if (statSync(src).isDirectory()) {
        sourceFiles(src, found);
      }
    } catch {
      // 没有 src/ 的包（脚本包一类）跳过。
    }
  }
  return found;
}

/**
 * 剥掉注释。**不剥的话这条机检是装饰品**：注释里顺嘴写一句 `confine` 就能让
 * 一个真的第二份探测混进来，或者让一个只提了一嘴的文件被误报。
 */
function codeOf(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');
}

describe('沙箱探测只此一份', () => {
  it('扫得到源文件——空集合会让下面那条断言空转', () => {
    expect(allSources().length).toBeGreaterThan(50);
  });

  it('既调 confine 又读档位的文件，全仓只有 @topos/doctor 那一个', () => {
    const probes = allSources().filter((file) => {
      const code = codeOf(readFileSync(file, 'utf8'));
      return /\.confine\s*\(/.test(code) && /\benforcement\b/.test(code);
    });

    expect(probes.map((file) => path.relative(PACKAGES_DIR, file))).toEqual([THE_PROBE]);
  });
});
