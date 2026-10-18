/**
 * `theme.skin.save` 的**入参映射**：把客户端发来的那袋 JSON 变成一份可以落盘的主题。
 *
 * ## 为什么它从 `control.ts` 里搬了出来
 *
 * 那份文件是方法表，卡在 `max-lines` 的上限上，而这段映射既不派发也不认识宿主——
 * 它认得的只有数据根那一个字符串，唯一的工作是**先判再挑**。两件事的规矩都由插件
 * 那一份说了算（`skinDraftProblem` 判、`pickThemeExtras` / `pickPaletteExtras` 挑），
 * **这里一条都不重写**：同一条判定两份实现，迟早漂移成两个答案。
 *
 * ## 「先判」是补上的，从前只有「挑」
 *
 * 此前这里手工枚举必填四通道 + 两个 `pick`，挑完才交给 `writeUserSkin` 去校验。
 * 那个顺序有一个安静的后果：**闭集外的键在「挑」那一步就没了**，`writeUserSkin`
 * 拿到的是一份干净清单，于是它一句话都说不出——保存成功，键静默消失。实测四种
 * （`colors.panelAlt`、拼错的 `colors.accentalt`、`heroComposition.focusZ`、
 * `tones.bogus`）在模型那条路上全部被点名拒绝，在这条路上全部悄悄落盘成半份主题。
 * 对比度那道闸更彻底：它只住在 `check.ts`，这条路从来没有过它。
 *
 * ## 为什么是「判定前置」，不是「让写盘那层拿到原始入参」
 *
 * 排除掉的那一种是：这里不判，把 `params` 原样交给 `writeUserSkin`，由它一并判。
 * 它坏在两处——
 *
 *  1. **`writeUserSkin` 的入参会从一份清单退化成一袋 JSON。** 它今天的签名是
 *     `StoredSkin`，而它有别的调用方（`tools.ts` 的 `theme_save` 交的是
 *     `checkThemeDraft` 产出的清单）。为一条 RPC 把它放宽成 `unknown`，等于让所有
 *     调用方都失去类型这一层，换来的只是少写一行调用。
 *  2. **它判不了对比度。** 那道闸只能守写入，不能守读出：盘上已经躺着的主题若被同一
 *     道闸拦下，用户会发现自己用了半年的主题从选择器里凭空消失。而 `writeUserSkin`
 *     与 `readUserSkin` 共用 `validateStoredSkin`——加在那里就是两条路一起收紧。
 *
 * 判定前置没有这两样：清单仍是清单，对比度只上写入这一条路。代价是「先判再挑」成了
 * 一条**依赖调用顺序**的纪律，所以判定就写在本函数第一行，`storedSkinOf` 的调用方
 * 绕不开它。
 *
 * ## 「门槛的输入没变」不算一次写入
 *
 * 对比度只上写入这一条路，代价是它会拦下一种本不该拦的东西：**盘上已经躺着的那份
 * 主题原样存回去**。读盘那条路没有门槛（理由见上一条第 2 点），所以低对比度的主题
 * 可以合法地在盘上、在选择器里；而界面推送外观是先存主题、后存字号明暗
 * （`appearance-sync.ts` 的 `pushAppearance`），前一条抛了后一条根本不发——用户改的
 * 是字号，一个字都没落盘，报出来的错在讲对比度。
 *
 * 所以这里把「盘上那一份」交给判定，由它放行**门槛自己的输入逐位相同**的那次写入
 * （`unchangedFrom`）——面板色、正文色、明暗三样没变，算出来就还是同一个数，这次写入
 * 不可能让可读性比盘上那份更差。别的通道改了不算数：用户挑一个新的强调色与可读性
 * 毫无关系，不该因此收到一句讲对比度的话。
 *
 * **把门槛整个撤回去**这条排除掉了——它拦住新的坏主题正是它的价值。
 *
 * **改 `pushAppearance` 的收发顺序**这条不同：它今天认为是**真缺陷**，只是不在这里收。
 * 它把两份互不相干的状态（主题文件与外观配置）用顺序 `await` 绑成一条链，前一条抛了
 * 后一条就不发；换个触发条件仍然可达（界面上传超限壁纸），所以单开一条，
 * 见 change 的已知口子。
 *
 * **归一这件事只发生在可选那几格上，必填四色不归一。** `accent` / `secondary` /
 * `surface` / `text` 走的是 `requiredString`，原样交出去；归一的是
 * `pickPaletteExtras`（`accentAlt`）与 `pickThemeExtras`（`tones` 那几组）。
 * 落盘写法仍然只有一种，因为 `validateStoredSkin` 会再 `pickPalette` 一遍。
 *
 * 那两处归一认不出写法会**抛**，拿到的是 `invalid color xxx` 这句开发者消息而不是点名的
 * 中文。归一必须与挑同时做（挑完再归一就多一趟遍历，且中间那份没归一的值有机会被别处
 * 读走），所以它是设计使然；而今天更走不到——判定在挑之前就把认不出的写法拒了。
 */
import { pickPaletteExtras, pickThemeExtras } from './schema.js';
import { skinDraftProblem } from './check.js';
import { readUserSkin, type StoredSkin } from './store.js';
import type { ThemesLocation } from './user-themes.js';

import { asRecord, ControlError, requiredString } from '@topos/core/plugin-control';

function optionalString(params: Record<string, unknown>, field: string): string | undefined {
  const value = params[field];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ControlError('INVALID_PARAMS', `${field} 必须是非空字符串。`, {
      rpcCode: -32602,
    });
  }
  return value;
}

export function storedSkinOf(
  location: ThemesLocation,
  params: Record<string, unknown>,
): StoredSkin {
  /*
   * **判定在挑之前，理由见文件头。** 走 `INVALID_PARAMS`（-32602）而不是那条兜底的
   * -32000：客户端发来的东西不合规就是参数错。那句中文由插件写好、点得出是哪一项，
   * 宿主只负责把它转成一条 RPC 失败，不改写也不补充。
   *
   * 第二个入参是**盘上同 id 的那一份**，交的是取它的办法而不是它本身：判定只在门槛
   * 要开火时才会去取，见文件头「门槛的输入没变」那一节。`id` 不是字符串时给一个取不到
   * 任何东西的标识——那种入参判定的第一行就拒了，这个分支走不到落盘。
   */
  const problem = skinDraftProblem(params, () =>
    readUserSkin(location, typeof params.id === 'string' ? params.id : ''),
  );
  if (problem !== undefined) {
    throw new ControlError('INVALID_PARAMS', problem, { rpcCode: -32602 });
  }
  const colors = asRecord(params.colors, 'colors');
  return {
    schemaVersion: 1,
    id: requiredString(params, 'id'),
    name: requiredString(params, 'name'),
    origin: 'user',
    // 判定刚过，这一格只可能是这两个值；三元只是把它收回类型里，不再是一次静默兜底。
    appearance: params.appearance === 'dark' ? 'dark' : 'light',
    /*
     * **`null` 是「没有壁纸」，不是非法参数。**
     *
     * `desktop.skin.list` 回的就是这个形状（`readUserSkin` 把没有壁纸的那份读成
     * `hero: null`），而客户端最自然的一条路正是「列出来、改两笔、再存回去」。
     * 从前这里只写 `optionalString(...) ?? null`——那句 `?? null` 永远轮不到执行，
     * 因为 `optionalString` 撞上 `null` 先抛了：一份合法的皮肤原样存回去会被拒，
     * 而用户看到的只是「存不下去」。
     *
     * **壁纸这一项不在共用判定里**，那是故意的：模型那条路不收 data URL，而这条路送
     * 的正是一段 data URL——用户传的图由 webview 读成 base64，它没有别的形态可送。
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
     * 值合不合规上面那道判定已经答过，这里不重写一遍。
     */
    ...pickThemeExtras(params),
  };
}
