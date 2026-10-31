/** 把任意抛出物说成一句话：`Error` 取 `message`，其余转字符串。 */
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
