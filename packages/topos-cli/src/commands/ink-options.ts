/**
 * 生产环境 ink `render` 选项。
 *
 * 抽成常量：测试能直接断言挂载策略，不必去 mock 真终端。
 *
 * **不开 `alternateScreen`**：对话进主缓冲，滚动与回翻交给终端自身的 scrollback
 * （与 `<Static>` 追加语义一致）。备用屏无 scrollback，长会话要自管视口，成本过高。
 */
export const INK_REPL_RENDER_OPTIONS = {
  exitOnCtrlC: false,
} as const;

/** 一次性交互挂载：无额外选项（Ctrl+C 走 ink 缺省）。 */
export const INK_ONESHOT_RENDER_OPTIONS = {} as const;
