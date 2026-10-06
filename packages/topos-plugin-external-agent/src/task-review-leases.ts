interface ReviewLease {
  readonly signal: AbortSignal;
  readonly done: Promise<void>;
  abort(): void;
  finish(): void;
}

/** 审阅与合入的中止、互斥和关闭排空共用同一份租约身份。 */
export class TaskReviewLeases {
  private readonly leases = new Map<string, ReviewLease>();

  has(taskId: string): boolean {
    return this.leases.has(taskId);
  }

  open(taskId: string): ReviewLease {
    const abort = new AbortController();
    let settle!: () => void;
    const done = new Promise<void>((resolve) => {
      settle = resolve;
    });
    const lease: ReviewLease = {
      signal: abort.signal,
      done,
      abort: () => abort.abort(),
      finish: () => {
        if (this.leases.get(taskId) === lease) {
          this.leases.delete(taskId);
        }
        settle();
      },
    };
    this.leases.set(taskId, lease);
    return lease;
  }

  abort(taskId: string): void {
    this.leases.get(taskId)?.abort();
  }

  abortAll(): void {
    for (const lease of this.leases.values()) {
      lease.abort();
    }
  }

  pending(): readonly Promise<void>[] {
    return [...this.leases.values()].map((lease) => lease.done);
  }
}
