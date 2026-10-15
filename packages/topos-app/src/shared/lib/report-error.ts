/**
 * 把一次 fire-and-forget 的失败摆到界面上。**给 `void f().catch(reportTo(dispatch))` 用。**
 *
 * 写成一个共用的钩子而不是每处抄一遍那五行：抄的代价不是啰嗦，是**漏抄不会报错**。
 * 引导页上的建工作区就漏了一处，而那一步不能跳过——失败之后用户看到的是"点了没反应"，
 * 没有第二条路可走，控制台里只剩一条没人看的 unhandled rejection。
 */
export function reportTo(
  dispatch: (action: {
    readonly type: 'error';
    readonly message: string;
    readonly code?: string | undefined;
  }) => void,
): (error: unknown) => void {
  return (error: unknown) => {
    dispatch({ type: 'error', message: messageOf(error), code: codeOf(error) });
  };
}

/**
 * 宿主给的**机器可读码**（`control.ts` 的 `failure` 把它放进 `data.code`）。
 *
 * 界面靠它决定摆不摆「强制接管」那个按钮。不靠匹配中文——文案改一次，
 * 用户撞上会话被占用时唯一的出路就悄悄没了。
 */
export function codeOf(error: unknown): string | undefined {
  const data = (error as { data?: unknown })?.data;
  if (typeof data !== 'object' || data === null) {
    return undefined;
  }
  const code = (data as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

export function messageOf(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }
  /*
   * **宿主只回机器码、不回话时不把码当话显示**（例如归属插件缺席，design §23.15 ①）：那一档的
   * 说法由界面按插件目录自己拼，摆一串内部标识给用户等于没说。
   */
  return codeOf(error) === error.message ? '' : error.message;
}
