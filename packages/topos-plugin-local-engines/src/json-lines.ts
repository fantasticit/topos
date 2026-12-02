/** 流式 UTF-8 解码后再按行分隔，避免进程输出分片截断多字节字符。 */
export class JsonLines {
  private readonly decoder = new TextDecoder();
  private pending = '';
  public constructor(
    private readonly receive: (value: unknown) => void,
    private readonly maxLineBytes = 16 * 1024 * 1024,
  ) {}

  public push(bytes: Uint8Array): void {
    this.pending += this.decoder.decode(bytes, { stream: true });
    this.drain();
    if (this.pending.length > this.maxLineBytes) {
      throw new Error('外部协议事件超过大小上限。');
    }
  }

  public end(): void {
    this.pending += this.decoder.decode();
    this.drain();
    this.parse(this.pending);
    this.pending = '';
  }

  private drain(): void {
    let end = this.pending.indexOf('\n');
    while (end >= 0) {
      this.parse(this.pending.slice(0, end));
      this.pending = this.pending.slice(end + 1);
      end = this.pending.indexOf('\n');
    }
  }

  private parse(line: string): void {
    if (line.trim() !== '') {
      this.receive(JSON.parse(line) as unknown);
    }
  }
}
