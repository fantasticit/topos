/**
 * `src/transport/` —— 帧的收发。
 *
 * 本目录**不认识渲染**，也不认识 agent 的语义；它只知道帧长什么样、以及怎么把帧
 * 变成字节再变回来。两种实现（同进程、stdio）共用 `codec-pipe.ts`，
 * 这是「同进程也走完整编解码」这条承诺的落地方式。
 */
export type {
  ClientTransport,
  DecodeFailure,
  ServerTransport,
  TransportPair,
  Unsubscribe,
  WireCloseReason,
  WireLine,
  WirePort,
} from './types.js';
export { createClientTransport, createServerTransport } from './codec-pipe.js';
export type { DeliverySchedule, InProcessOptions } from './inproc.js';
export { createInProcessTransportPair } from './inproc.js';
export type { LineSplitter, LineSplitterOptions } from './line-stream.js';
export { MAX_LINE_BYTES, createLineSplitter } from './line-stream.js';
export type {
  SpawnFn,
  StdioClientOptions,
  StdioClientTransport,
  StdioServerOptions,
} from './stdio.js';
export { createStdioClientTransport, createStdioServerTransport } from './stdio.js';
