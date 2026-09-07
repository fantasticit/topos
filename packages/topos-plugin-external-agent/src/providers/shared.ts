import type { ProviderEvent, ProviderTurn } from '../ports.js';

export function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 进程回调是同步的，持久化必须按收到的顺序等待完成。 */
export class EventDelivery {
  private pending: Promise<void> = Promise.resolve();
  private failure: unknown;
  public constructor(private readonly turn: ProviderTurn) {}
  public emit(event: ProviderEvent): void {
    this.pending = this.pending
      .then(() => this.turn.emit(event))
      .catch((error: unknown) => {
        this.failure = error;
      });
  }
  public async flush(): Promise<void> {
    await this.pending;
    if (this.failure !== undefined) {
      throw this.failure;
    }
  }
}

export function providerEnvironment(
  env: Readonly<Record<string, string>>,
): Readonly<Record<string, string>> {
  const result = { ...env };
  // 复用 CLI 自身配置，不继承调用者的 Git 仓库绑定、嵌套标记或 Topos 凭证。
  for (const key of Object.keys(result)) {
    if (
      /^(GIT_|TOPOS_|OPENAI_API_KEY$|ANTHROPIC_API_KEY$|ANTHROPIC_AUTH_TOKEN$|CLAUDECODE$|CLAUDE_CODE_ENTRYPOINT$)/iu.test(
        key,
      )
    ) {
      delete result[key];
    }
  }
  return result;
}
