export function summarize(frames) {
  const valid = frames.filter((frame) => frame.trace);
  const rpc = valid.flatMap((frame) =>
    frame.trace.rpc.map((row) => ({ ...row, frame: frame.index })),
  );
  const groups = new Map();
  for (const row of rpc) {
    const key = `${row.frame}:${row.signature}`;
    groups.set(key, (groups.get(key) ?? 0) + 1);
  }
  return {
    // 不跨 frame 相加 CLS；每个文档各有一份定义，保留明细供核对。
    maxFrameShiftSum: valid.some((f) => f.trace.allShiftSum !== null)
      ? Math.max(...valid.map((f) => f.trace.allShiftSum ?? 0))
      : null,
    rpcCount: rpc.length,
    duplicateRpcCount: [...groups.values()].reduce((n, count) => n + Math.max(0, count - 1), 0),
    rpcWaterfall: rpc.map((row) => ({
      ...row,
      durationMs: row.end === null ? null : row.end - row.at,
      concurrentAtStart: rpc.filter(
        (other) =>
          other !== row && other.at <= row.at && (other.end === null || other.end > row.at),
      ).length,
    })),
    // 同一主线程的 frame longtask 可能重复，先按时间/时长去重。
    longtasks: [
      ...new Map(
        valid.flatMap((f) => f.trace.longtasks ?? []).map((r) => [`${r.at}:${r.duration}`, r]),
      ).values(),
    ],
    resources: valid.flatMap((f) => f.trace.resources.map((r) => ({ ...r, frame: f.index }))),
    profilerAvailable: valid.some((f) => f.trace.profiler !== null),
    hostRpcDuration: null,
  };
}
