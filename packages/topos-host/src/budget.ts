export function createRunBudget(limit: number): RunBudget {
  return new RunBudget(limit);
}

export class RunBudget {
  private running = 0;
  readonly waiters: Array<() => void> = [];

  constructor(readonly limit: number) {}

  get active(): number {
    return this.running;
  }

  get full(): boolean {
    return this.running >= this.limit;
  }

  acquire(): boolean {
    if (this.full) {
      return false;
    }
    this.running += 1;
    return true;
  }

  release(): void {
    this.running = Math.max(0, this.running - 1);
    const next = this.waiters.shift();
    next?.();
  }

  wait(): Promise<void> {
    return new Promise((resolve) => {
      this.waiters.push(resolve);
    });
  }
}

export function createSubprocessBudget(limit: number): SubprocessBudget {
  return new SubprocessBudget(limit);
}

export class SubprocessBudget {
  private running = 0;

  constructor(readonly limit: number) {}

  get full(): boolean {
    return this.running >= this.limit;
  }

  tryEnter(): boolean {
    if (this.full) {
      return false;
    }
    this.running += 1;
    return true;
  }

  leave(): void {
    this.running = Math.max(0, this.running - 1);
  }
}

export function quotaToolResult(): {
  readonly ok: false;
  readonly code: 'invalid-input';
  readonly output: string;
} {
  return {
    ok: false,
    code: 'invalid-input',
    output: '子进程预算已满，本次调用未执行；模型可稍后重试。',
  };
}

export const PROCESS_TOOLS = new Set(['Bash']);
