/**
 * **用户设了图片主题时，协作面让壁纸透出来；它里面的浮层与输入井不让。**
 *
 * 用户原话：「agent 协作中心整体都看不到（壁纸）。」根因是这块面的每一栏都各刷了一层
 * 不透明的 `--card`——面、顶栏、两条导轨、成员栏，一层压一层，壁纸一个像素都到不了。
 *
 * 治法不是在这份样式里再补一条 `[data-bg-image='on']` 的例外（那只会让「别处也要记得
 * 加一条」这类错误再来一次），而是让它们读 `--surface-content`：那一格在壁纸档是透明的，
 * 底由工作纸画一次。浓度与对比度的数钉在 `@topos/app` 的 `wallpaper-surfaces.test.ts`，
 * 这里守的是**这块面接上了没有**，以及**哪几处刻意没接**。
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const SHEET = readFileSync(
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../src/surface/collaboration-pane.module.css',
  ),
  'utf8',
  // 注释里写满了色值与被否掉的旧写法，不去掉全是误报。
).replace(/\/\*[\s\S]*?\*\//gu, '');

/** 某个类选择器那一块里 `background` 最终写的是什么。 */
/** 真正 import 某份样式的那几个文件的正文。**不扫全仓**：别的包里的 `styles.x` 指的是别的样式。 */
function importersOf(sheet: string): readonly string[] {
  const surface = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src/surface');
  return readdirSync(surface)
    .filter((name) => name.endsWith('.ts') || name.endsWith('.tsx'))
    .map((name) => readFileSync(path.join(surface, name), 'utf8'))
    .filter((text) => text.includes(sheet));
}

function backgroundOf(className: string): string | undefined {
  const block = new RegExp(`(?:^|[,}])\\s*\\.${className}\\s*\\{([^}]*)\\}`, 'u').exec(SHEET);
  return /background:\s*([^;]+);/u.exec(block?.[1] ?? '')?.[1]?.trim();
}

describe('协作面在壁纸档的让位', () => {
  /**
   * 整块面、顶栏、分区导轨——**这一屏上还活着的内容面就这三张**，底下压着的是壁纸。
   * 少接一处，那一栏就会在壁纸上留一条不透明的白带，而不会有任何东西报错。
   *
   * ## 为什么从五张变成三张
   *
   * 原来还点着 `groupRail` 与 `roster`，以及下面那条原本点着 `referencePicker` /
   * `composer` / `taskSearch`。**那五个类都属于「项目群聊」，而那一块已经整块下线**
   * ——规则还留在样式表里，所以这两条一直是绿的，**断言的却是一段不再上屏的代码**。
   * 清掉死规则时它们才现形。
   *
   * 这不是放宽：活着的那三张一个没少，而「井仍是实色」那一条**今天没有对象可守**
   * ——这一屏上已经没有井了。等哪天真再长出一个，连同断言一起补，而不是现在
   * 留一条指着空气的用例。
   */
  it('活着的内容面都读同一个 token', () => {
    for (const surface of ['workbench', 'topbar', 'sectionNav']) {
      expect(backgroundOf(surface)).toBe('var(--surface-content)');
    }
  });

  /**
   * **这一屏不许再长出没人引的类。** 上面那两条曾经守着五个死类而毫无察觉，
   * 根因是样式表里留着规则、没有任何一处 `styles.X` 读它——机器从不报错，
   * 而读代码的人会去维护它、去"修"永远不生效的东西。
   *
   * 判据用的是**真导入者**：只数真正 import 这份样式的那几个文件里的 `styles.X`，
   * 不能扫全仓——别的包里的 `styles.composer` 指的是它自己那份样式，
   * 把它算进来会让这条守卫永远绿（这个坑我踩过一次，第一遍算出 31，真值是 33）。
   */
  it('样式表里没有无人引用的类', () => {
    const scoped = SHEET.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/:global\([^)]*\)/gu, '');
    /*
     * `m[1]` 在类型上是 `string | undefined`（捕获组可能没匹配上），而这个正则的第一组
     * 是必选的——不断言一下，下面那句 `used.has(name)` 就拿 `undefined` 去查一个
     * `Set<string>`，`tsc` 当场拒收。这是本分支留下的一条类型欠账。
     */
    const defined = new Set(
      [...scoped.matchAll(/\.([A-Za-z][A-Za-z0-9_]*)/gu)].map((m) => m[1] as string),
    );
    const used = new Set<string>();
    for (const file of importersOf('collaboration-pane.module.css')) {
      for (const hit of file.matchAll(/styles\.([A-Za-z][A-Za-z0-9_]*)/gu)) {
        used.add(hit[1] as string);
      }
    }
    expect([...defined].filter((name) => !used.has(name))).toEqual([]);
  });
});
