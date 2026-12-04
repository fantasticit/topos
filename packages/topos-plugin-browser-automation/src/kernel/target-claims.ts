/**
 * 按目标标识认领新页面。
 *
 * 开标签页是「发请求拿到目标标识」与「浏览器另行通知有新页面」两件事，两者谁先到不一定，
 * 并发开页时页面到达的顺序也不保证与请求一致。所以不按到达顺序配对：每个到达的页面先等
 * 所有在途的开页请求拿到标识，再按标识找认领方；没人认领的才算别处来的页面。
 */
export function createTargetClaims<P>(timeoutMs: number) {
  const waiting = new Map<string, (page: P) => void>();
  const inflight = new Set<Promise<unknown>>();

  return {
    /** `create` 发出开页请求并答回目标标识；返回该目标对应的页面。 */
    async open(create: () => Promise<string>): Promise<P> {
      let deliver!: (page: P) => void;
      const page = new Promise<P>((resolve) => {
        deliver = resolve;
      });
      // 登记必须发生在请求兑现的同一步里，这样等在途请求的到达方醒来时一定看得到。
      const created = create().then((targetId) => {
        waiting.set(targetId, deliver);
        return targetId;
      });
      inflight.add(created);
      let targetId: string;
      try {
        targetId = await created;
      } finally {
        inflight.delete(created);
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      const expired = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('page did not arrive')), timeoutMs);
      });
      try {
        return await Promise.race([page, expired]);
      } finally {
        clearTimeout(timer);
        waiting.delete(targetId);
      }
    },

    /** 有页面到达。被认领返回真；返回假表示它不是经 `open` 开出来的。 */
    async arrived(targetId: string, page: P): Promise<boolean> {
      await Promise.allSettled([...inflight]);
      const deliver = waiting.get(targetId);
      if (deliver === undefined) {
        return false;
      }
      waiting.delete(targetId);
      deliver(page);
      return true;
    },
  };
}

export type TargetClaims<P> = ReturnType<typeof createTargetClaims<P>>;
