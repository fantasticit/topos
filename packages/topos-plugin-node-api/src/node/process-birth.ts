import { readFile } from 'node:fs/promises';

/** 仅供组合根对登记的进程作出生身份复核；未知平台明确不提供可终止证明。 */
export async function readNodeProcessBirth(pid: number): Promise<string | null> {
  if (!Number.isSafeInteger(pid) || pid <= 0) {
    return null;
  }
  try {
    if (process.platform === 'linux') {
      const text = await readFile(`/proc/${pid}/stat`, 'utf8');
      const fields = text
        .slice(text.lastIndexOf(')') + 2)
        .trim()
        .split(/\s+/);
      const startTicks = fields[19];
      return startTicks !== undefined && /^\d+$/.test(startTicks) ? `linux:${startTicks}` : null;
    }
    if (process.platform === 'darwin') {
      const { default: koffi } = await import('koffi');
      const nativeModule = koffi.load('/usr/lib/libproc.dylib');
      const info = nativeModule.func(
        'int proc_pidinfo(int pid, int flavor, uint64_t arg, void *buffer, int size)',
      );
      // proc_bsdinfo 的两个 uint64_t 起始字段为秒与微秒；不使用仅精确到秒的 ps 输出授权。
      const buffer = Buffer.alloc(136);
      if (info(pid, 3, 0, buffer, buffer.length) !== buffer.length) {
        return null;
      }
      return `darwin:${buffer.readBigUInt64LE(120)}:${buffer.readBigUInt64LE(128)}`;
    }
    return null;
  } catch {
    return null;
  }
}
