/**
 * `desktop.skin.save` 的**入参映射**：把客户端发来的那袋 JSON 变成一份可以落盘的主题。
 *
 * ## 为什么它从 `control.ts` 里搬了出来
 *
 * 那份文件是方法表，卡在 `max-lines` 的上限上，而这段映射既不派发也不认识宿主——
 * 它是一个纯函数，唯一的工作是**逐项挑**。挑的规矩由插件那一份说了算
 * （`pickThemeExtras` / `pickPaletteExtras`），越界与缺项随后由 `writeUserSkin` 判，
 * **这里一条都不重写**：同一条判定两份实现，迟早漂移成两个答案。
 *
 * **一个例外要说在前面**：颜色那几格是「挑的同时归一」的，而归一认不出写法就**抛**——
 * 也就是说坏色值在这里就炸，拿到的是 `invalid color xxx` 这句开发者消息，而不是
 * `writeUserSkin` 那句点名的中文。归一必须与挑同时做（挑完再归一就多一趟遍历，
 * 且中间那份没归一的值有机会被别处读走），所以这个例外是设计使然，不是疏漏。
 * 今天走不到：界面只转发盘上已校验的值。
 */
import { pickPaletteExtras, pickThemeExtras, type StoredSkin } from '@topos/plugin-app-theme';

import { asRecord, optionalString, requiredString } from './json-rpc.js';

export function storedSkinOf(params: Record<string, unknown>): StoredSkin {
  const colors = asRecord(params.colors, 'colors');
  return {
    schemaVersion: 1,
    id: requiredString(params, 'id'),
    name: requiredString(params, 'name'),
    origin: 'user',
    appearance: params.appearance === 'dark' ? 'dark' : 'light',
    /*
     * **`null` 是「没有壁纸」，不是非法参数。**
     *
     * `desktop.skin.list` 回的就是这个形状（`readUserSkin` 把没有壁纸的那份读成
     * `hero: null`），而客户端最自然的一条路正是「列出来、改两笔、再存回去」。
     * 从前这里只写 `optionalString(...) ?? null`——那句 `?? null` 永远轮不到执行，
     * 因为 `optionalString` 撞上 `null` 先抛了：一份合法的皮肤原样存回去会被拒，
     * 而用户看到的只是「存不下去」。
     */
    hero: params.hero === null ? null : (optionalString(params, 'hero') ?? null),
    colors: {
      accent: requiredString(colors, 'accent'),
      secondary: requiredString(colors, 'secondary'),
      surface: requiredString(colors, 'surface'),
      text: requiredString(colors, 'text'),
      /*
       * **同一个陷阱的第二个入口。** 下面那段讲的「列出来、改两笔、再存回去」在这里照样成立，
       * 而此前没防住：`pickThemeExtras` 盖的是 `params` 顶层那四组，色板的可选通道却住在
       * `colors` 这个子对象里，那条防线够不到。漏掉的现象是用户动一下字号，模型刚配好的
       * 第二强调色就被那次保存抹掉——盘上不留痕迹，界面上没有一个字。
       */
      ...pickPaletteExtras(colors),
    },
    /*
     * **排版与色调那四组要原样带过去。**
     *
     * 界面最自然的一条路是「列出来、改两笔、再存回去」（`pushAppearance` 就是
     * `desktop.skin.save({ ...state.skin })`）。这里挑不干净的话，用户在设置里动一下
     * 字号，模型刚给这套主题配的等宽字体就被那次保存悄悄抹掉了——盘上不留痕迹，
     * 界面上也没有一个字。挑的规矩由插件那一份（`pickThemeExtras`）说了算，
     * 值合不合规随后由 `writeUserSkin` 判，这里不重写一遍。
     */
    ...pickThemeExtras(params),
  };
}
