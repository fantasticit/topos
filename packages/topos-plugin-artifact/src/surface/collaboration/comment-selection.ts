/** 页面预览只上报位置；是否允许评论由宿主的当前页面与账号状态决定。 */
export interface CommentSelection {
  readonly nodeId: string;
  readonly excerpt: string;
  readonly rect: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
}

export type CommentEventType = 'selection' | 'hover' | 'located';

function recordOf(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

function rectOf(value: unknown): CommentSelection['rect'] | null {
  const rect = recordOf(value);
  if (rect === null) {
    return null;
  }
  const { x, y, width, height } = rect;
  if (
    typeof x !== 'number' ||
    typeof y !== 'number' ||
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    ![x, y, width, height].every(Number.isFinite) ||
    width < 0 ||
    height < 0 ||
    x < -10000 ||
    y < -10000 ||
    width > 10000 ||
    height > 10000
  ) {
    return null;
  }
  return { x, y, width, height };
}

export function commentSelectionOf(
  event: MessageEvent,
  source: Window,
  nonce: string,
  html: string,
  type: CommentEventType = 'selection',
): CommentSelection | null {
  const data = recordOf(event.data);
  if (
    event.source !== source ||
    data?.channel !== 'topos-page-comment' ||
    data.nonce !== nonce ||
    data.type !== type ||
    typeof data.nodeId !== 'string' ||
    data.nodeId.length === 0 ||
    data.nodeId.length > 200
  ) {
    return null;
  }
  const document = new DOMParser().parseFromString(html, 'text/html');
  const found = [...document.querySelectorAll('[data-topos-node-id]')].some(
    (element) => element.getAttribute('data-topos-node-id') === data.nodeId,
  );
  const rect = rectOf(data.rect);
  if (!found || rect === null) {
    return null;
  }
  return {
    nodeId: data.nodeId,
    excerpt: typeof data.excerpt === 'string' ? data.excerpt.slice(0, 160) : '',
    rect,
  };
}

export function postCommentCommand(
  frame: HTMLIFrameElement | null,
  nonce: string,
  type: 'set-mode' | 'locate' | 'clear',
  nodeId?: string,
  enabled?: boolean,
): void {
  frame?.contentWindow?.postMessage(
    { channel: 'topos-page-comment', nonce, type, nodeId, enabled },
    '*',
  );
}
