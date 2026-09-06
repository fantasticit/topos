/**
 * **这个包对用户自称什么，包内只能有一处出处。**
 *
 * 改名之前它是散在八处的字面量（侧栏版本行、起始页问候、助手气泡上的名字、能力页
 * 与插件页的说明、上手指引、会话被占用那句提示）。散着的后果不是"改起来麻烦"——
 * 是**改不干净**：漏掉一处，装出来的应用叫一个名字、界面里自称另一个，而没有任何
 * 一处会报错。这条用例就是那个会报错的地方——**在这个包的范围内**。
 *
 * `@topos/host` 有它自己的一份常量与用例（两个包互不依赖，而品牌名不能放进
 * 领域无关的 `@topos/core`）。跨包那一层今天靠人对齐，别把这条用例读成"全仓唯一"。
 *
 * ## 判据是"源码里还有没有第二处"，不是"界面上写着什么"
 *
 * 断言渲染出来的文案会把一次正常的措辞调整变成一片红（`rules/user-facing-copy.md`
 * 明说过），而且它守不住"某个组件里又写死了一遍"这件事——那正是要防的。所以扫的是
 * `src/` 的源码文本。
 *
 * ## 代码标识不在此列
 *
 * `@topos/*` 是包名、`dev.topos.desktop` 是安装标识、`~/.topos` 是数据根、
 * `ToposHost` 是个类型名——那几样是机器读的，改名不动它们（动了等于让已装的那份
 * 变成另一个应用、配置目录也跟着搬家）。因此判据只看**中文正文与用户可见字符串**
 * 里的裸品牌名。
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { BRAND_NAME, BRAND_TAGLINE } from '@/shared/lib/brand.js';

const srcDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src');

/** 旧名字。**留着它**：这条用例要防的正是"某处又写回去了"。 */
const FORMER = 'Topos';

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      return sourceFiles(full);
    }
    return /\.(ts|tsx)$/.test(name) ? [full] : [];
  });
}

/** 去掉注释：整份仓库的注释里全是历史说明，那里出现旧名字是记录，不是文案。 */
function code(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

/**
 * 这一行里的 `Topos` 是**代码标识**吗。
 *
 * 包名（`@topos/core`）、类型名（`ToposHost`）、自定义协议（`topos-plugin`）、
 * 数据根（`.topos`）都算——它们与"产品叫什么"无关。
 */
function identifierOnly(line: string): boolean {
  return (
    line.replace(/@topos\/[\w-]+|Topos[A-Z]\w*|topos[-.]\w+|toposHost/g, '').indexOf('Topos') === -1
  );
}

describe('品牌名只有一处出处', () => {
  it('常量本身就是产品名', () => {
    expect(BRAND_NAME).toBe('象外');
  });

  it('品牌释义也只有一个明确出处', () => {
    expect(BRAND_TAGLINE).toBe('万象之外，自有其序');
  });

  /**
   * **`index.html` 也算**：它的 `<title>` 在开发态的浏览器标签页上看得见，而改名
   * 那一轮它漏了网——桌面壳没露馅只是因为 Tauri 不把 `document.title` 同步到窗口
   * 标题，正是"没有任何一处会报错"的那种形态。
   */
  it('index.html 的标题跟着改', () => {
    const html = readFileSync(path.join(srcDir, '..', 'index.html'), 'utf8');

    expect(html).toContain(`<title>${BRAND_NAME}</title>`);
    expect(html).not.toContain(`<title>${FORMER}</title>`);
  });

  it('src 里没有第二处写死的品牌名——漏一处就是界面与安装包互相打架', () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(srcDir)) {
      if (file.endsWith(path.join('src', 'shared/lib/brand.ts'))) {
        continue;
      }
      for (const [at, line] of code(readFileSync(file, 'utf8')).split('\n').entries()) {
        if (line.includes(FORMER) && !identifierOnly(line)) {
          offenders.push(`${path.relative(srcDir, file)}:${String(at + 1)} ${line.trim()}`);
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  it('新名字也不许绕过常量再写死一遍', () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(srcDir)) {
      if (file.endsWith(path.join('src', 'shared/lib/brand.ts'))) {
        continue;
      }
      for (const [at, line] of code(readFileSync(file, 'utf8')).split('\n').entries()) {
        if (line.includes(BRAND_NAME)) {
          offenders.push(`${path.relative(srcDir, file)}:${String(at + 1)} ${line.trim()}`);
        }
      }
    }

    expect(offenders).toEqual([]);
  });
});
