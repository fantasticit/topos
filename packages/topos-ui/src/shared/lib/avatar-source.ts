/**
 * **头像的按需取与缓存。**
 *
 * ## 为什么不是随清单一起来
 *
 * 宿主 `SummonListing.avatar` 给的是一条相对包根的路径，不是字节——整段理由写在
 * `topos-host/src/summon-avatar.ts` 的文件头上，一句话是：随仓那 41 张头像共 10 MB，
 * base64 之后约 13 MB，而 `summon.list` 在目录页、`/` 清单、`+` 菜单每次露面都会调。
 *
 * ## 为什么缓存在模块里，而不是某个组件的 state
 *
 * 同一张头像会同时出现在好几处：目录卡、详情弹窗、输入框下方那枚芯片、转录里每一条
 * 派生运行行、活动面板里每一条成员行。每处各存一份的后果是同一张图被取好几遍——
 * 而它是 300 KB 一张。键是 `<包 id>/<相对路径>`，**同一张图在整个界面里只取一次**。
 *
 * 缓存里存的是 `data:` URL 而不是 `Blob`/`ObjectURL`：后者要有人负责 `revokeObjectURL`，
 * 而这份缓存的生命周期就是整个窗口——没有释放点，也就不该造需要释放的东西。
 *
 * ## 失败也记，且记的是失败本身
 *
 * 取不到的那一次记成 `null` 并**不再重试**。不记的后果实测过一次同类形态（
 * `use-summon.ts` 那段「落不下去的写在 300ms 内发了 5832 次」）：每次重渲染都会
 * 再发一遍，而失败是稳定的——它不会因为多试几次变好。界面拿到 `null` 就画兜底图标，
 * 那正是「没有头像」该有的样子。
 */
export interface AvatarSource {
  readonly read: (ref: AvatarRef) => Promise<unknown>;
}

/** 一张头像在缓存里的键。**包 id 与相对路径一起才是一个引用**。 */
export interface AvatarRef {
  readonly id: string;
  readonly path: string;
}

export function avatarKeyOf(ref: AvatarRef): string {
  return `${ref.id}/${ref.path}`;
}

/** `null` = 取过了、取不到。`undefined`（不在表里） = 还没取过。 */
const cache = new Map<string, string | null>();
/** 正在飞的那几次。同一张图并发要好几次时只发一趟。 */
const inflight = new Map<string, Promise<string | null>>();

/** 已经取到的那一份；没取过或取不到都回 `undefined`。**同步**，渲染路径直接读它。 */
export function cachedAvatar(ref: AvatarRef): string | undefined {
  return cache.get(avatarKeyOf(ref)) ?? undefined;
}

/**
 * 取一张头像，回 `data:` URL；取不到回 `null`。
 *
 * **同一个键第二次调直接回缓存**，不发请求；正在飞的那次由 `inflight` 合并。
 */
export async function loadAvatar(source: AvatarSource, ref: AvatarRef): Promise<string | null> {
  const key = avatarKeyOf(ref);
  const known = cache.get(key);
  if (known !== undefined) {
    return known;
  }
  const flying = inflight.get(key);
  if (flying !== undefined) {
    return flying;
  }
  const attempt = source
    .read(ref)
    .then((reply) => dataUrlOf(reply))
    .catch(() => null)
    .then((url) => {
      cache.set(key, url);
      inflight.delete(key);
      return url;
    });
  inflight.set(key, attempt);
  return attempt;
}

/**
 * 回话 → `data:` URL。**两栏缺一即当没有**：一个只有 `bytes` 没有 `mediaType` 的回话
 * 拼出来的是 `data:undefined;base64,…`，浏览器会把它当 `text/plain` 画成一片空白，
 * 而那与「这张图坏了」在屏幕上完全同形。
 */
function dataUrlOf(reply: unknown): string | null {
  if (typeof reply !== 'object' || reply === null) {
    return null;
  }
  const { mediaType, bytes } = reply as Record<string, unknown>;
  if (typeof mediaType !== 'string' || typeof bytes !== 'string' || bytes === '') {
    return null;
  }
  return `data:${mediaType};base64,${bytes}`;
}

/** 仅供用例：把缓存清空，好让每条用例从同一个起点开始。 */
/**
 * 丢掉键以某个前缀打头的那几张。**给上传那条路用**。
 *
 * 缓存键是 `<id>/<path>`，而覆盖一张同格式的头像**路径一个字都不变**——键不变，
 * `loadAvatar` 第一句就回旧的那份 data URL。现象是表单里换好了、目录卡上还是旧的，
 * **同一位 Agent 同一时刻两张脸**，正是 `AgentAvatar` 那段文件头说要修的那个缺陷。
 *
 * **不清全表**：别的工作区、随应用提供的那些都还好好的，连坐会让整屏重新取一遍图。
 */
export function forgetAvatarsWithPrefix(prefix: string): void {
  for (const key of [...cache.keys()]) {
    if (key.startsWith(prefix)) {
      cache.delete(key);
      inflight.delete(key);
    }
  }
}

export function resetAvatarCache(): void {
  cache.clear();
  inflight.clear();
}
