/** 控制单消息上限为 32 MiB；Base64 主体之外仍须容纳 6 MiB 封面与协议字段。 */
export const MAX_INLINE_MEDIA_BYTES = 16 * 1024 * 1024;
