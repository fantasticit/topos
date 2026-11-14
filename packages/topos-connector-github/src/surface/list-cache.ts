const FRESH_MS = 60_000;
const MAX_PAGES = 24;

export class ListCache<T> {
  private readonly entries = new Map<string, { data: T; time: number }>();
  private readonly pending = new Map<string, Promise<T>>();

  constructor(private readonly now = Date.now) {}

  get(key: string): { data: T; fresh: boolean } | undefined {
    const entry = this.entries.get(key);
    if (entry !== undefined) {
      this.entries.delete(key);
      this.entries.set(key, entry);
      return { data: entry.data, fresh: this.now() - entry.time < FRESH_MS };
    }
    return undefined;
  }

  load(key: string, read: () => Promise<T>): Promise<T> {
    const existing = this.pending.get(key);
    if (existing !== undefined) {
      return existing;
    }
    const request = Promise.resolve()
      .then(read)
      .then((data) => {
        if (this.pending.get(key) === request) {
          this.entries.delete(key);
          this.entries.set(key, { data, time: this.now() });
          const oldest = this.entries.keys().next().value;
          if (this.entries.size > MAX_PAGES && oldest !== undefined) {
            this.entries.delete(oldest);
          }
        }
        return data;
      })
      .finally(() => {
        if (this.pending.get(key) === request) {
          this.pending.delete(key);
        }
      });
    this.pending.set(key, request);
    return request;
  }

  clear(): void {
    this.entries.clear();
    this.pending.clear();
  }
}
