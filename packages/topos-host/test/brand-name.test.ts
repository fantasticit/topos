/**
 * **这个包对用户自称什么，包内只能有一处出处。**
 *
 * 宿主也会直接对用户说话——插件的提示词没赶上那一句里就写着「请重新启动 GoodJob」。
 * 改名那一轮它是第二处写死的字面量，而 `@topos/app` 那条用例只扫 app 的 `src`，
 * 够不着这里：漏网的形态正是"没有任何一处会报错"。
 *
 * 跨包那一层没有共同的落点：两个包互不依赖，而品牌名**不能放进 `@topos/core`**
 * （领域无关的运行时装不下宿主的业务概念，五个面六份跳闸用例守着这条）。所以纪律是
 * **每个包内只此一处**，各自有一条这样的用例。
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { BRAND_NAME } from '@/brand.js';

const srcDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../src');
const promptsDir = path.join(srcDir, '..', 'prompts');

/** 旧名字。**留着它**：这条用例要防的正是"某处又写回去了"。 */
const FORMER = 'Topos';

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      return sourceFiles(full);
    }
    return /\.ts$/.test(name) ? [full] : [];
  });
}

/** 去掉注释：整份仓库的注释里全是历史说明，那里出现旧名字是记录，不是文案。 */
function code(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

/** 这一行里的 `Topos` 是**代码标识**吗（类型名、包名、协议名、数据根）。 */
function identifierOnly(line: string): boolean {
  return (
    line.replace(/@topos\/[\w-]+|Topos[A-Z]\w*|topos[-.]\w+|toposHost/g, '').indexOf(FORMER) === -1
  );
}

describe('宿主对用户自称的名字只有一处出处', () => {
  it('常量本身就是产品名', () => {
    expect(BRAND_NAME).toBe('GoodJob');
  });

  it('src 里没有第二处写死的品牌名', () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(srcDir)) {
      if (file.endsWith(path.join('src', 'brand.ts'))) {
        continue;
      }
      for (const [at, line] of code(readFileSync(file, 'utf8')).split('\n').entries()) {
        if ((line.includes(FORMER) && !identifierOnly(line)) || line.includes(BRAND_NAME)) {
          offenders.push(`${path.relative(srcDir, file)}:${String(at + 1)} ${line.trim()}`);
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  /**
   * **人格提示词是另一回事，它不该引常量。**
   *
   * 那是一份 markdown 资产，随包发布、由用户改得动；把它做成模板等于让改名多一处
   * 机关。这条只钉住"它确实已经改过来了"——模型自称的名字与应用名不一致，是用户
   * 第一句话就会撞上的破绽。
   */
  it('人格提示词里模型自称的是产品名', () => {
    const persona = readFileSync(path.join(promptsDir, '05-persona.md'), 'utf8');

    expect(persona).toContain(BRAND_NAME);
    expect(persona).not.toContain(`你是 **${FORMER}`);
  });
});
