/**
 * **「定时任务什么时候执行」这段话在本仓只许有一种说法。**
 *
 * 它今天有两个出口：编辑页上那一段（`AutomationLifecycleNotice.tsx` 的
 * `LIFECYCLE_SCOPE`），以及 `automation_create` 的回执（`@topos/plugin-automation` 的
 * `AUTOMATION_LIFECYCLE_SCOPE`）。同一个用户可能两处都读到——他从表单建任务时读前者，
 * 让模型代建时读后者。两份分叉的话，"退出应用还跑不跑"这个问题在同一个产品里有两个
 * 答案，而没有任何一处说得出为什么。
 *
 * ## 为什么是读源码比对，而不是 import
 *
 * 界面这一侧此刻还没有对 `@topos/plugin-automation` 的依赖：加它要动四处白名单
 * （`package.json`、`dependency-audit.test.ts` 的 `ALLOW` 表与说明符白名单、
 * `vitest.alias.ts`），那是 `topos-plugin-automation` tasks §9.1 的事。
 *
 * 在那之前，"逐字对齐"要么靠人记得，要么靠一条机检。选后者，形态照 `tool-labels.test.ts`
 * ——它同样跨包读源码做静态审计，不引入任何运行时依赖，因此不动那四处白名单。
 *
 * **§9.1 落地之后，正确的动作是把那份字面量换成一次 import，并删掉本文件**：那时
 * 两份合成一份，这条用例就没有可守的东西了。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { LIFECYCLE_SCOPE } from '@/AutomationLifecycleNotice.js';

const PACKAGES_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const SOURCE = path.join(PACKAGES_DIR, 'topos-plugin-automation', 'src', 'lifecycle-notice.ts');

/**
 * 从那个包的源码里把某个常量的字面量拼回来。
 *
 * 那份声明是几段单引号字符串用 `+` 接起来的（中文长句超行宽，Prettier 必然拆开），
 * 所以这里取 `= ... ;` 之间的全部单引号字面量再拼一遍。**认不出就返回空串**，
 * 于是"常量改名了 / 被删了"同样会让这条用例红，而不是悄悄比对一个空字符串。
 */
function constantOf(name: string): string {
  const text = readFileSync(SOURCE, 'utf8');
  const declaration = new RegExp(`export const ${name} =([^;]*);`).exec(text);
  const body = declaration?.[1];
  if (body === undefined) {
    return '';
  }
  return [...body.matchAll(/'([^']*)'/g)].map((match) => match[1] as string).join('');
}

describe('执行时机那段话', () => {
  it('编辑页与 automation_create 的回执是逐字相同的一句', () => {
    expect(LIFECYCLE_SCOPE).toBe(constantOf('AUTOMATION_LIFECYCLE_SCOPE'));
  });

  it('四条契约一条不少：关窗仍在跑 / 退出不执行 / 关机休眠不补跑 / 已启动的可能被中断', () => {
    const missing = ['关闭窗口', '退出应用', '关机', '休眠', '不会补执行', '可能被中断'].filter(
      (clause) => !LIFECYCLE_SCOPE.includes(clause),
    );

    expect(missing).toEqual([]);
  });
});
