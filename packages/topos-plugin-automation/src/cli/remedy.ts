export interface Remedy {
  readonly what: string;
  readonly why: string;
  readonly next: string;
}

export function remedyText(remedy: Remedy): string {
  return [remedy.what, remedy.why, remedy.next].join('\n');
}
