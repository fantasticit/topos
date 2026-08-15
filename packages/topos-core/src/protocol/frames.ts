/**
 * 传输无关的双向帧。
 *
 * stdio 行协议、SSE + POST、WebSocket、插件子进程 —— 全部复用这一套帧。
 * 传输只负责搬字节；帧结构不含任何传输概念。
 */
import type { AgentEvent } from './events.js';
import type { AgentRequest, ReplyPayload } from './requests.js';

/**
 * 所有帧共有的头部。
 *
 * 两个方向都带 `seq`/`ts`：客户端帧同样会在断线重连后被重发，
 * 服务端需要一个稳定的序号来做幂等去重，`ts` 则让两端日志可对齐。
 * 两个方向各有独立的计数器，互不干扰。
 */
export interface FrameBase {
  /** 协议**主**版本。解码时**先校验它再碰载荷**；不同即拒绝。 */
  readonly v: number;
  /**
   * 协议**次**版本，可选，缺省视为 0。
   * 不同不影响接收——它只是在说"我可能会多发些你不认识的东西"。
   */
  readonly vMinor?: number;
  readonly runId: string;
  /** 同一方向内严格递增，从 1 开始。 */
  readonly seq: number;
  /** 发送端的 Unix 毫秒时间戳。 */
  readonly ts: number;
}

export interface EventFrame extends FrameBase {
  readonly kind: 'event';
  readonly event: AgentEvent;
}

export interface RequestFrame extends FrameBase {
  readonly kind: 'request';
  /** 应答帧靠它回指本请求。 */
  readonly id: string;
  readonly request: AgentRequest;
}

/** 服务端 → 客户端。 */
export type ServerFrame = EventFrame | RequestFrame;

export interface ReplyFrame extends FrameBase {
  readonly kind: 'reply';
  readonly id: string;
  readonly payload: ReplyPayload;
}

export interface InterruptFrame extends FrameBase {
  readonly kind: 'interrupt';
  readonly reason?: string;
}

export interface ResumeFrame extends FrameBase {
  readonly kind: 'resume';
  /** 已收到的最后一个服务端 seq；服务端只补发大于它的帧。 */
  readonly fromSeq: number;
}

/** 客户端 → 服务端。 */
export type ClientFrame = ReplyFrame | InterruptFrame | ResumeFrame;

export type Frame = ServerFrame | ClientFrame;

export const SERVER_FRAME_KINDS = ['event', 'request'] as const;
export const CLIENT_FRAME_KINDS = ['reply', 'interrupt', 'resume'] as const;
export type ServerFrameKind = (typeof SERVER_FRAME_KINDS)[number];
export type ClientFrameKind = (typeof CLIENT_FRAME_KINDS)[number];
export type FrameKind = ServerFrameKind | ClientFrameKind;

export type FrameDirection = 'server' | 'client';

export function isServerFrameKind(value: unknown): value is ServerFrameKind {
  return (SERVER_FRAME_KINDS as readonly unknown[]).includes(value);
}

export function isClientFrameKind(value: unknown): value is ClientFrameKind {
  return (CLIENT_FRAME_KINDS as readonly unknown[]).includes(value);
}

export function isServerFrame(frame: Frame): frame is ServerFrame {
  return isServerFrameKind(frame.kind);
}

export function isClientFrame(frame: Frame): frame is ClientFrame {
  return isClientFrameKind(frame.kind);
}

export function isEventFrame(frame: Frame): frame is EventFrame {
  return frame.kind === 'event';
}

export function isRequestFrame(frame: Frame): frame is RequestFrame {
  return frame.kind === 'request';
}

export function isReplyFrame(frame: Frame): frame is ReplyFrame {
  return frame.kind === 'reply';
}

export function isInterruptFrame(frame: Frame): frame is InterruptFrame {
  return frame.kind === 'interrupt';
}

export function isResumeFrame(frame: Frame): frame is ResumeFrame {
  return frame.kind === 'resume';
}
