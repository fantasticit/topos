/** 启动尚在进行时也接收关停请求，等资源装配结束后统一清理。 */
export function stopAfterStartup(
  starting: Promise<{ stop: () => Promise<void> }>,
  effects: { report: (message: string) => void; exit: () => void },
): (why: string) => void {
  let stopping = false;
  return (why) => {
    if (stopping) {
      return;
    }
    stopping = true;
    effects.report(`[topos-host] ${why}，本进程收场。\n`);
    void starting
      .then((daemon) => daemon.stop())
      .catch((error: unknown) => {
        effects.report(`[topos-host] 收场时出错：${String(error)}\n`);
      })
      .then(effects.exit);
  };
}
