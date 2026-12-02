/** 等在途执行结束，或调用方信号中止，二者先到者为准。 */
export async function waitOrAbort(done: Promise<void>, signal: AbortSignal): Promise<void> {
  let resolve!: () => void;
  const aborted = new Promise<void>((finish) => {
    resolve = finish;
  });
  signal.addEventListener('abort', resolve, { once: true });
  try {
    if (signal.aborted) {
      return;
    }
    await Promise.race([done, aborted]);
  } finally {
    signal.removeEventListener('abort', resolve);
  }
}
