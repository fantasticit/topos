/**
 * 主题的**盘上形态**：`<数据根>/desktop/themes/<id>/`，装一份 `theme.json` 加一张
 * `hero.{png,jpg,webp}`。
 *
 * ## 这个包为什么写得进 `<home>/desktop/`
 *
 * 它此前住在 `packages/topos-host/src/desktop-skins.ts`，而那份文件的头上写着两条
 * 「主题工具为什么不能做成插件」的理由：**插件被沙箱关着写不进 `<home>/desktop/`**、
 * **插件是子进程发不了进程内广播**。
 *
 * **两条都写于插件还是子进程的年代，今天一条都不成立**：能力块与 core 同进程、
 * 同信任级、不进沙箱（`kernel-plugins.ts` 那条链管的是「谁能进这个进程」，进来之后
 * 就是同一级）；广播由组合根交进来的 `onApplied` 回调发，插件根本不需要认识信封。
 * 挡着主题插件化的那道墙，到这一刻只剩注释。
 *
 * ## 落点由组合根给
 *
 * `home` 是入参，本模块一个字都不去猜它在哪（不读环境变量、不拼用户目录）。这与
 * `@topos/plugin-skill` 的 `skillsDir` 同一条：**插件不决定自己写在谁的机器的哪里**。
 */
import fs from 'node:fs';
import path from 'node:path';

import {
  paletteExtrasProblem,
  pickPaletteExtras,
  pickThemeExtras,
  themeExtrasProblem,
  type PaletteExtras,
  type ThemeExtras,
} from './schema.js';

const OWNER_ONLY = 0o600;
const THEME_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const HEX = /^#[0-9A-F]{6}$/i;

/**
 * 主题目录的名字。**与宿主的 `DESKTOP_CONFIG_DIRNAME` 是同一个字面量**，而两处各写
 * 一遍是刻意的：宿主那一份管的是 `config.json`（用户名、工作区选择、自动压缩），
 * 本包一个字段都不认识它。共享一个常量等于让主题插件依赖桌面宿主的配置形状。
 */
export const DESKTOP_DIRNAME = 'desktop';

/**
 * 一张壁纸的字节上限。
 *
 * **两条实测约束逼出来的，不是拍脑袋**：
 *
 *  1. webview 读不了磁盘上的图（`assetProtocol` 没开、没有 fs 插件、sidecar 的 HTTP 面
 *     鉴权通过后一律 404）。**唯一的路是 sidecar 读字节 → base64 → WebSocket → 前端
 *     拼 data URL**，也就是说这张图要**整份进一次 JSON-RPC 应答**，而 base64 再膨胀 33%。
 *  2. 前端那一侧必须把它直设成 `background-image`——Chromium 对 CSS 自定义属性的值有
 *     2 MiB 硬上限（实测 Chrome 151：2,097,152 字节整），超了**整条声明被静默丢弃**。
 *
 * 6 MiB 的原图 base64 之后是 8 MiB，一条 WS 帧扛得住，也远在「一屏壁纸该有多大」
 * 的合理范围之上。**上限本身比具体的数重要**：今天一条都没有，一份手改的
 * `theme.json` 可以塞进任意大的图，而症状是客户端连上之后卡住，没有任何一句话。
 */
export const MAX_HERO_BYTES = 6 * 1024 * 1024;

/** 四个必填通道，加上可选的那些（`accentAlt`）。可选那半边缺省即**不出现这个键**。 */
export interface StoredSkinColors extends PaletteExtras {
  readonly accent: string;
  readonly secondary: string;
  readonly surface: string;
  readonly text: string;
}

/**
 * 一份主题清单。
 *
 * **名字仍是 `StoredSkin`**：线上那几条 RPC 叫 `desktop.skin.*`、界面整套状态也叫
 * `skin`，把这一层单独改名会得到「同一件事两个词」——那比名字不够贴切贵得多。
 */
export interface StoredSkin extends ThemeExtras {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly name: string;
  readonly origin: 'user';
  readonly appearance: 'light' | 'dark';
  readonly hero: string | null;
  readonly colors: StoredSkinColors;
}

export function themesRoot(home: string): string {
  return path.join(home, DESKTOP_DIRNAME, 'themes');
}

/**
 * 落一份主题。
 *
 * **壁纸先过上限再建目录**：反过来的话，一张超限的图会留下一个只有 `theme.json`
 * 的半份主题——而半份主题比没有主题坏，它会出现在选择器里，点下去是一套没有壁纸
 * 的配色，用户不知道自己看到的不是他存的那一份。
 */
export function writeUserSkin(home: string, skin: StoredSkin): void {
  const manifest = validateStoredSkin(skin);
  const hero = heroBytesOf(manifest.hero);
  const dir = path.join(themesRoot(home), manifest.id);
  fs.mkdirSync(dir, { recursive: true });
  const heroName = hero === undefined ? null : writeHero(dir, hero);
  const body = {
    schemaVersion: 1,
    id: manifest.id,
    name: manifest.name,
    origin: 'user',
    appearance: manifest.appearance,
    hero: heroName,
    colors: manifest.colors,
    ...pickThemeExtras(manifest),
  };
  const file = path.join(dir, 'theme.json');
  fs.writeFileSync(file, `${JSON.stringify(body, null, 2)}\n`, {
    encoding: 'utf8',
    mode: OWNER_ONLY,
  });
  fs.chmodSync(file, OWNER_ONLY);
}

/**
 * 一份主题读不出来时叫一声。**不给即照旧静默跳过**——界面那条路（`listSkins`）
 * 不需要，多一个抛点只会让整个设置页打不开。
 */
export type SkinRejected = (id: string, reason: string) => void;

/**
 * 列出盘上的用户主题。**读不出来的那些不是不存在，是读不出来**。
 *
 * `.topos` 对模型可写之后多了一条谁都没设计过的路：模型绕开 `theme_save`，直接用
 * `Write` 往 `themes/<id>/theme.json` 里写一份——那份文件不过结构校验、也不过对比度
 * 门槛。此前的下场是无声丢弃：盘上有文件、界面上没有卡片、日志里没有一个字，
 * 而模型是靠 `theme_list` 观察的，它只会看到自己刚写的东西凭空消失，然后原样再写一遍。
 *
 * 所以被拒的那份要能报出来，且**带上具体哪一项不对**——一句笼统的「非法」会让模型
 * 把每个字段挨个换一遍重试，那正是 `check.ts` 逐项点名的同一条理由。
 */
export function readUserSkins(home: string, onRejected?: SkinRejected): readonly StoredSkin[] {
  const root = themesRoot(home);
  let names: string[];
  try {
    names = fs.readdirSync(root);
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    const loaded = readUserSkin(home, name, onRejected);
    return loaded === undefined ? [] : [loaded];
  });
}

export function readUserSkin(
  home: string,
  id: string,
  onRejected?: SkinRejected,
): StoredSkin | undefined {
  if (!THEME_ID.test(id)) {
    /*
     * **这一条不报**：主题目录底下混着 `.DS_Store` 之类的东西，它们压根不是主题，
     * 每次列举都为它们嚷一句，真正的坏主题会被淹掉。
     */
    return undefined;
  }
  const dir = path.join(themesRoot(home), id);
  let raw: string;
  try {
    raw = fs.readFileSync(path.join(dir, 'theme.json'), 'utf8');
  } catch {
    return undefined;
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    /*
     * **目录名就是这张皮肤的身份，`theme.json` 里的 `id` 说了不算。**
     *
     * 写（`writeUserSkin` 落在 `themes/<id>/`）与删（`removeUserSkin` 删
     * `themes/<id>`）一直按目录名寻址，只有读按清单里的字段。用户手动往
     * themes 底下拷一份主题（正是「我在里面放了新的主题」那条路）时两者立刻分岔：
     * 两个目录报同一个 id，界面上就是两张一模一样的卡片，而删除只删得掉与 id
     * 同名的那个目录——另一份每次列举又回来，用户点多少次都去不掉。
     *
     * 覆盖而不是拒收：手写的主题不必把目录名再抄一遍到清单里，缺 `id` 照样读得出。
     */
    const injected =
      typeof parsed === 'object' && parsed !== null ? { ...(parsed as object), id } : parsed;
    const manifest = validateStoredSkin(injected);
    return { ...manifest, hero: readHero(dir, manifest.hero) };
  } catch (error) {
    onRejected?.(id, error instanceof Error ? error.message : String(error));
    return undefined;
  }
}

export function removeUserSkin(home: string, id: string): void {
  if (!THEME_ID.test(id)) {
    return;
  }
  fs.rmSync(path.join(themesRoot(home), id), { recursive: true, force: true });
}

/** 壁纸的字节与扩展名。`undefined` 是「这份主题没有壁纸」，与「壁纸坏了」不同。 */
function heroBytesOf(hero: string | null): { bytes: Buffer; ext: string } | undefined {
  if (hero === null || hero === '') {
    return undefined;
  }
  const bytes = decodeDataUrl(hero);
  if (bytes.byteLength > MAX_HERO_BYTES) {
    throw new Error(
      `hero 有 ${String(bytes.byteLength)} 字节，超过上限 ${String(MAX_HERO_BYTES)}：` +
        '这张图要整份经 WebSocket 送进界面（webview 读不了磁盘上的图），换一张小的。',
    );
  }
  return { bytes, ext: extOfDataUrl(hero) };
}

function writeHero(dir: string, hero: { bytes: Buffer; ext: string }): string {
  const name = `hero${hero.ext}`;
  const file = path.join(dir, name);
  fs.writeFileSync(file, hero.bytes, { mode: OWNER_ONLY });
  fs.chmodSync(file, OWNER_ONLY);
  return name;
}

function readHero(dir: string, relative: string | null): string | null {
  if (relative === null || relative === '') {
    return null;
  }
  if (relative.startsWith('data:')) {
    return relative;
  }
  if (relative.includes('..') || path.isAbsolute(relative)) {
    return null;
  }
  try {
    const bytes = fs.readFileSync(path.join(dir, relative));
    // 盘上那张图同样过上限：目录是用户可写的，一张手动拷进去的巨图与一张手写的
    // 巨 data URL 是同一件事，而这条路今天走的是同一次 JSON-RPC 应答。
    return bytes.byteLength > MAX_HERO_BYTES ? null : encodeDataUrl(bytes, path.extname(relative));
  } catch {
    return null;
  }
}

function validateStoredSkin(value: unknown): StoredSkin {
  if (value === null || typeof value !== 'object') {
    throw new Error('skin must be an object');
  }
  const input = value as Record<string, unknown>;
  if (input.schemaVersion !== 1 || typeof input.id !== 'string' || !THEME_ID.test(input.id)) {
    throw new Error('invalid skin id');
  }
  if (typeof input.name !== 'string' || input.name.trim() === '') {
    throw new Error('invalid skin name');
  }
  if (input.appearance !== 'light' && input.appearance !== 'dark') {
    throw new Error('invalid skin appearance');
  }
  const colors = input.colors;
  if (colors === null || typeof colors !== 'object') {
    throw new Error('invalid skin colors');
  }
  /*
   * **四组新字段与四个色值同一道闸**：这份文件是用户手改得到的，也可能是模型直接
   * `Write` 出来的。放行一条带分号的字体栈，界面那边就会把它原样写进一条 CSS 声明。
   */
  const extras = themeExtrasProblem(input);
  if (extras !== undefined) {
    throw new Error(extras);
  }
  /*
   * **可选通道与必填那四个同一道闸**，判定同样只有 `schema.ts` 那一份。这里抛，
   * `check.ts` 那一层把同一句话返给模型——两层各自决定怎么交出去，判定不各写一遍。
   */
  const channels = paletteExtrasProblem(colors);
  if (channels !== undefined) {
    throw new Error(channels);
  }
  const palette = colors as Record<string, unknown>;
  return {
    schemaVersion: 1,
    id: input.id,
    name: input.name.trim(),
    origin: 'user',
    appearance: input.appearance,
    hero: typeof input.hero === 'string' ? input.hero : null,
    colors: {
      accent: hexOf(palette.accent),
      secondary: hexOf(palette.secondary),
      surface: hexOf(palette.surface),
      text: hexOf(palette.text),
      ...pickPaletteExtras(palette),
    },
    ...pickThemeExtras(input),
  };
}

function hexOf(value: unknown): string {
  if (typeof value !== 'string' || !HEX.test(value)) {
    throw new Error('invalid hex');
  }
  return value.toUpperCase();
}

function extOfDataUrl(url: string): string {
  if (url.startsWith('data:image/jpeg') || url.startsWith('data:image/jpg')) {
    return '.jpg';
  }
  if (url.startsWith('data:image/webp')) {
    return '.webp';
  }
  return '.png';
}

function decodeDataUrl(url: string): Buffer {
  const comma = url.indexOf(',');
  return Buffer.from(comma === -1 ? url : url.slice(comma + 1), 'base64');
}

function encodeDataUrl(bytes: Buffer, ext: string): string {
  let mime = 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') {
    mime = 'image/jpeg';
  } else if (ext === '.webp') {
    mime = 'image/webp';
  }
  return `data:${mime};base64,${bytes.toString('base64')}`;
}
