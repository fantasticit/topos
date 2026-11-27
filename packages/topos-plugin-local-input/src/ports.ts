/** Q5 所有的原生能力在本片的最小消费适配点；不猜测平台 capability 标识。 */
export interface LocalInputPort {
  capture(
    signal: AbortSignal,
  ): Promise<{ bytes: Uint8Array; mediaType: string; width: number; height: number }>;
  insert(
    target: { leaseId: string; identityDigest: string },
    text: string,
    signal: AbortSignal,
  ): Promise<void>;
}
/** Q1 所有的附件入口；实现后按其正式导入路径装配。 */
export interface CaptureAttachmentPort {
  attach(
    input: { ticketId: string; bytes: Uint8Array; mediaType: string },
    signal: AbortSignal,
  ): Promise<{ reference: string }>;
}
