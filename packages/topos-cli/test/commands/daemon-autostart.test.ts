/**
 * 开机自启接缝上**没有一格是说了没人听的**。
 *
 * 这条用例守的是一笔真账：这个接缝从前交出一个 `facts()`，里面
 * `mechanism` / `supported` / `requiresLinger` 三格有值、有类型、有注释，
 * 而**全仓零读者**。其中 `requiresLinger` 还是三平台里唯一一句关于失效的警告
 * （没有 `loginctl enable-linger`，systemd user unit 在登出时就停）。
 * 它看上去接好了，实际上一个字都不会出现在用户面前——这正是 `control/rules/tdd-workflow.md`
 * 里"Wire 未完成不算完成"点名的那种失败形态，且它不报错、不变红、不留痕。
 *
 * 判据因此不是"字段值对不对"，而是**这个接缝往外交的每一格，都有人接**。
 * 落在运行期的键上而不是类型声明上：类型可以被 `any` 绕过，键绕不过去。
 *
 * **读者的范围必须窄到"真的引了这个模块的那些文件"**，这一点是变异检验逼出来的：
 * 起初判据是"这个名字在 `src/` 下任何别的文件里出现过"，而把 `facts()` 原样加回去
 * 之后这条用例**没有红**——`repl-tui.tsx` 里恰好有一句 `options.facts()`，
 * 一个毫不相干的同名调用就把判据蹭过去了。于是改成从"谁 import 了本模块"反推读者集，
 * 判据窄了，区分力才回来。
 *
 * 剩下的钝处如实写下来：`status` / `detail` 这类名在**读者文件内部**仍可能被别的
 * 同名属性蹭到。它守得住的是新加的、专有的那些名字（`facts` / `mechanism` /
 * `requiresLinger` 都是），而那恰恰是这笔账的形状。
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { autostartRegistrarFor } from '@/commands/daemon-autostart';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const srcRoot = path.join(packageRoot, 'src');
/** 声明它的那个文件自己不算读者——自产自销正是要逮的形态。 */
const SELF = path.join(srcRoot, 'commands', 'daemon-autostart.ts');

function filesUnder(dir: string): readonly string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      return filesUnder(full);
    }
    return /\.tsx?$/.test(entry) ? [full] : [];
  });
}

/**
 * 生产代码里**引了本模块的那些文件**的正文。
 *
 * 从 import 反推而不是写死一个文件名：读者换人（或多一个）时这条用例自己跟上，
 * 而不是在某次搬家之后悄悄变成"零个读者、恒为绿"。
 */
function consumerSources(): readonly string[] {
  return filesUnder(srcRoot)
    .filter((file) => file !== SELF)
    .map((file) => readFileSync(file, 'utf8'))
    .filter((text) => /['"]\.\/daemon-autostart\.js['"]/.test(text));
}

/** 那些名字里，没有任何一个读者提到过的。 */
function unreadKeys(keys: readonly string[]): readonly string[] {
  const sources = consumerSources();
  return keys.filter((key) => !sources.some((text) => new RegExp(`\\.${key}\\b`).test(text)));
}

describe('开机自启接缝：交出去的每一格都有生产读者', () => {
  it('这个接缝至少有一个生产消费者——零消费者会让下面两条恒为绿', () => {
    expect(consumerSources().length).toBeGreaterThan(0);
  });

  it('注册器身上没有一个方法是没人调的', () => {
    const registrar = autostartRegistrarFor('linux');

    expect(unreadKeys(Object.keys(registrar))).toEqual([]);
  });

  it('撤销结果里没有一格是没人读的', async () => {
    const outcome = await autostartRegistrarFor('linux').revoke();

    expect(unreadKeys(Object.keys(outcome))).toEqual([]);
  });

  /**
   * **"没什么可撤"与"撤不掉"必须分得开**：前者不是失败，后者要让用户知道
   * 它下次登录还会回来。两者混成一句，`daemon uninstall` 的退出码就没有意义了。
   */
  it('认得出的平台是「本来就没有」，认不出的平台是「无法确认」', async () => {
    const known = await autostartRegistrarFor('darwin').revoke();
    const unknown = await autostartRegistrarFor('aix').revoke();

    expect(known.status).toBe('absent');
    expect(unknown.status).toBe('unavailable');
    // 两句原因不能是同一句——它们是用户区分这两档的唯一材料。
    expect(known.detail).not.toBe(unknown.detail);
  });
});
