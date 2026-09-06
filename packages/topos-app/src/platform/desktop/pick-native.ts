/**
 * **系统文件对话框那条三级阶梯**，只写一份。
 *
 * 1. 测试 / 壳注入的桩
 * 2. Tauri 的 `invoke`（`__TAURI__.core` 或 `__TAURI_INTERNALS__`）
 * 3. 都没有 → `unsupported`，由调用方退回 `<input type="file">`
 *
 * 这条阶梯此前在 `pick-archive.ts` 与 `pick-folder.ts` 各有一份。附件那条要用它的
 * 时候，抄第三份的代价不是重复代码，是**三份会分头漂移**：三态的语义（取消什么都
 * 不做、不支持才退回网页文件框）一旦有一处写歪，那一处点下去要么毫无反应、要么
 * 平白弹两个文件框，而没有任何一处会报错。
 *
 * ## 为什么是三态，不是「有没有」
 *
 * 「用户按了取消」与「这个环境没有原生对话框」必须分得开：前者该**什么都不做**，
 * 后者要退回 `<input type="file">`。合成一个 `undefined` 的话，用户按一次取消就会
 * 莫名其妙再弹一个网页版的文件框。
 *
 * ## 为什么统一成复数
 *
 * 「挑一份」是「挑几份」的特例，反过来不成立。附件那个按钮本来就是 `multiple`，
 * 而技能压缩包一次只挑一份——两者共用这一份，各自在自己那一层收窄。
 */
export type InvokeFn = (command: string) => Promise<unknown>;

export interface NativeInvokeGlobals {
  readonly __TAURI__?: { readonly core?: { readonly invoke?: InvokeFn } | undefined } | undefined;
  readonly __TAURI_INTERNALS__?: { readonly invoke?: InvokeFn } | undefined;
}

export type PathPick =
  | { readonly kind: 'picked'; readonly paths: readonly string[] }
  /** 用户按了取消。**什么都不做**——退回网页版文件框会让人莫名其妙。 */
  | { readonly kind: 'cancelled' }
  /** 这个环境没有原生对话框（浏览器里跑的开发服，或旧外壳配新页面）。 */
  | { readonly kind: 'unsupported' };

/** 这个环境有没有原生对话框可用。**只看有没有，不弹**——调用方据此决定话怎么说。 */
export function invokeOf(globals: NativeInvokeGlobals): InvokeFn | undefined {
  return globals.__TAURI__?.core?.invoke ?? globals.__TAURI_INTERNALS__?.invoke;
}

/**
 * 走一遍那条阶梯。`injected` 是注入的那一支，给了就最优先。
 *
 * `command` 之外不传参：壳那一侧的每条命令自带它该有的过滤器与是否多选，
 * 把这些从页面传下去等于让渲染层决定原生对话框长什么样。
 */
export async function pickNativePaths(
  globals: NativeInvokeGlobals,
  command: string,
  injected?: (() => Promise<readonly string[] | string | undefined>) | undefined,
): Promise<PathPick> {
  if (injected !== undefined) {
    return pickOf(await injected());
  }
  const invoke = invokeOf(globals);
  if (invoke === undefined) {
    return { kind: 'unsupported' };
  }
  try {
    return pickOf(await invoke(command));
  } catch {
    /*
     * 命令没注册（旧外壳配新页面）与对话框自己出错，在这里分不开，也不必分：
     * 两种情形下退回 `<input type="file">` 都仍然传得上，而当成"取消"会让
     * 那个按钮点下去毫无反应。
     */
    return { kind: 'unsupported' };
  }
}

/**
 * 壳回来的东西 → 三态。
 *
 * 空（`null` / 空串 / 空数组）是**取消**；形状认不出来（数组里不是字符串）是
 * **没有这条能力**——旧壳回了别的东西时退回网页文件框仍然传得上，而把 `undefined`
 * 拼进路径发给宿主只会换来一句它也解释不了的错误。
 */
function pickOf(raw: unknown): PathPick {
  if (typeof raw === 'string') {
    return raw === '' ? { kind: 'cancelled' } : { kind: 'picked', paths: [raw] };
  }
  if (!Array.isArray(raw)) {
    return { kind: 'cancelled' };
  }
  if (raw.length === 0) {
    return { kind: 'cancelled' };
  }
  return raw.every((one) => typeof one === 'string' && one !== '')
    ? { kind: 'picked', paths: raw as readonly string[] }
    : { kind: 'unsupported' };
}
