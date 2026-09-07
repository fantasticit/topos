import koffi from 'koffi';

/** 句柄仅由宿主持有，宿主崩溃时内核关闭句柄并清理整个 Job。 */
export function attachWindowsJob(pid: number): () => void {
  const kernel = koffi.load('kernel32.dll');
  const create = kernel.func('void * __stdcall CreateJobObjectW(void *, void *)');
  const close = kernel.func('int __stdcall CloseHandle(void *)');
  const assign = kernel.func('int __stdcall AssignProcessToJobObject(void *, void *)');
  const open = kernel.func('void * __stdcall OpenProcess(uint32_t, int, uint32_t)');
  const set = kernel.func('int __stdcall SetInformationJobObject(void *, int, void *, uint32_t)');
  const lastError = kernel.func('uint32_t __stdcall GetLastError()');
  const basic = koffi.struct({
    processTime: 'int64_t',
    jobTime: 'int64_t',
    flags: 'uint32_t',
    minimumWorkingSet: 'size_t',
    maximumWorkingSet: 'size_t',
    activeLimit: 'uint32_t',
    affinity: 'uintptr_t',
    priority: 'uint32_t',
    scheduling: 'uint32_t',
  });
  const extended = koffi.struct({
    basic,
    io: koffi.array('uint64_t', 6),
    processMemory: 'size_t',
    jobMemory: 'size_t',
    peakProcessMemory: 'size_t',
    peakJobMemory: 'size_t',
  });
  const limits = Buffer.alloc(koffi.sizeof(extended));
  limits.writeUInt32LE(0x2000, koffi.offsetof(basic, 'flags'));
  const job: unknown = create(null, null);
  if (job === null) {
    throw new Error(`无法创建进程监督对象：${String(lastError())}`);
  }
  let closed = false;
  const dispose = () => {
    if (!closed) {
      close(job);
      closed = true;
    }
  };
  const processHandle: unknown = open(0x0101, 0, pid);
  try {
    if (
      processHandle === null ||
      set(job, 9, limits, limits.length) === 0 ||
      assign(job, processHandle) === 0
    ) {
      throw new Error(`无法建立进程树监督：${String(lastError())}`);
    }
  } catch (error) {
    dispose();
    throw error;
  } finally {
    if (processHandle !== null) {
      close(processHandle);
    }
  }
  return dispose;
}
