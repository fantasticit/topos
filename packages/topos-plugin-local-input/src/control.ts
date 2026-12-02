import { randomUUID } from 'node:crypto';
import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';
import type { LocalInputPort } from './ports.js';
export const LOCAL_INPUT_METHODS = [
  'local-input.readiness',
  'local-input.capture.start',
  'local-input.capture.read',
  'local-input.capture.cancel',
  'local-input.handoff.insert',
] as const;
interface Capture {
  id: string;
  workspaceId: string;
  state: 'capturing' | 'review' | 'cancelled' | 'failed';
  abort: AbortController;
  image?: { bytes: Uint8Array; mediaType: string; width: number; height: number };
}
export function createLocalInputControl(port?: LocalInputPort) {
  const captures = new Map<string, Map<string, Capture>>();
  const closeUser = (userId: string) => {
    for (const capture of captures.get(userId)?.values() ?? []) {
      capture.abort.abort();
    }
    captures.delete(userId);
  };
  const handle = async (
    context: PluginControlContext,
    method: string,
    params: Record<string, unknown>,
  ) => {
    if (method === 'local-input.readiness') {
      return {
        ready: port !== undefined,
        ...(port === undefined
          ? { needsConfig: '本机设备端口尚未连接。您仍可选择文件或在原应用中处理。' }
          : {}),
      };
    }
    if (!context.userId || !context.workspaceId) {
      throw new Error('LOCAL_INPUT_SCOPE_REQUIRED');
    }
    if (context.peerCaller !== undefined) {
      throw new Error('LOCAL_INPUT_LOCAL_CONFIRMATION_REQUIRED');
    }
    let user = captures.get(context.userId);
    if (user === undefined) {
      user = new Map();
      captures.set(context.userId, user);
    }
    if (method === 'local-input.capture.start') {
      if (!port) {
        throw new Error('LOCAL_INPUT_NATIVE_UNAVAILABLE');
      }
      if (user.size >= 10) {
        throw new Error('LOCAL_INPUT_RESOURCE_LIMIT');
      }
      const capture: Capture = {
        id: captureId(params, user),
        workspaceId: context.workspaceId,
        state: 'capturing',
        abort: new AbortController(),
      };
      user.set(capture.id, capture);
      const signal =
        context.signal === undefined
          ? capture.abort.signal
          : AbortSignal.any([context.signal, capture.abort.signal]);
      await performCapture(port, capture, context, signal);
      return view(capture);
    }
    if (method === 'local-input.handoff.insert') {
      if (!port) {
        throw new Error('LOCAL_INPUT_NATIVE_UNAVAILABLE');
      }
      const signal = context.signal ?? new AbortController().signal;
      await port.insert(
        { leaseId: textOf(params.leaseId), identityDigest: textOf(params.identityDigest) },
        textOf(params.text),
        signal,
      );
      signal.throwIfAborted();
      return { inserted: true };
    }
    const capture = user.get(textOf(params.id));
    if (!capture || capture.workspaceId !== context.workspaceId) {
      throw new Error('LOCAL_INPUT_CAPTURE_NOT_FOUND');
    }
    if (method === 'local-input.capture.cancel') {
      capture.abort.abort();
      delete capture.image;
      capture.state = 'cancelled';
      user.delete(capture.id);
      return { id: capture.id, state: 'cancelled' };
    }
    if (method !== 'local-input.capture.read') {
      throw new Error('LOCAL_INPUT_METHOD_INVALID');
    }
    return {
      ...view(capture),
      ...(capture.image === undefined
        ? {}
        : { imageBase64: Buffer.from(capture.image.bytes).toString('base64') }),
    };
  };
  return {
    control: controlContribution(LOCAL_INPUT_METHODS, handle, { dataScope: 'user' }),
    closeUser,
  };
}
function textOf(value: unknown): string {
  if (typeof value !== 'string' || !value || value.length > 32_768) {
    throw new Error('LOCAL_INPUT_INVALID');
  }
  return value;
}
function view(capture: Capture) {
  return {
    id: capture.id,
    state: capture.state,
    ...(capture.image === undefined
      ? {}
      : {
          mediaType: capture.image.mediaType,
          width: capture.image.width,
          height: capture.image.height,
        }),
  };
}

async function performCapture(
  port: LocalInputPort,
  capture: Capture,
  context: PluginControlContext,
  signal: AbortSignal,
) {
  try {
    const image = await port.capture(signal);
    signal.throwIfAborted();
    context.userScope?.assertActive();
    if (
      image.bytes.byteLength > 16_777_216 ||
      image.bytes.byteLength === 0 ||
      image.width <= 0 ||
      image.height <= 0
    ) {
      throw new Error('LOCAL_INPUT_CAPTURE_INVALID');
    }
    capture.image = image;
    capture.state = 'review';
  } catch {
    capture.state = signal.aborted ? 'cancelled' : 'failed';
  }
}

function captureId(params: Record<string, unknown>, user: Map<string, Capture>): string {
  const id = params.id === undefined ? randomUUID() : textOf(params.id);
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id) || user.has(id)) {
    throw new Error('LOCAL_INPUT_CAPTURE_ID_INVALID');
  }
  return id;
}
