/** Q5 原生端口的消费适配点；未装配时不请求权限、不录音、不注入其他应用。 */
export interface NativeInputPort {
  readonly available: boolean;
  captureAudio(signal: AbortSignal): Promise<{ bytes: Uint8Array; mediaType: string }>;
  insertText(
    target: { leaseId: string; identityDigest: string },
    text: string,
    signal: AbortSignal,
  ): Promise<void>;
}
export function requireNativeInput(port: NativeInputPort | undefined): NativeInputPort {
  if (port?.available !== true) {
    throw new Error('VOICE_NATIVE_INPUT_UNAVAILABLE');
  }
  return port;
}
