import type { Server } from 'node:http';
import WebSocket, { WebSocketServer } from 'ws';

import { CollaborationError, type createCollaborationStore } from '../store/collaboration-store.js';

type Store = ReturnType<typeof createCollaborationStore>;

interface Peer {
  readonly socket: WebSocket;
  readonly userId: string;
  readonly token: string;
  readonly pageId: string;
  lastCursorAt: number;
  alive: boolean;
}

function reject(socket: import('node:stream').Duplex, code: number): void {
  socket.write(`HTTP/1.1 ${code} Unauthorized\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}

function send(socket: WebSocket, value: unknown): void {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(value));
  }
}

function registerUpgrades(
  server: Server,
  store: Store,
  sockets: WebSocketServer,
  rooms: Map<string, Set<Peer>>,
  broadcast: (pageId: string, value: unknown, except?: Peer) => void,
  leave: (peer: Peer) => void,
): void {
  server.on('upgrade', (request, socket, head) => {
    let url: URL;
    try {
      url = new URL(request.url ?? '/', 'http://127.0.0.1');
    } catch {
      return reject(socket, 400);
    }
    const match = /^\/v1\/pages\/([^/]+)\/live$/u.exec(url.pathname);
    if (match?.[1] === undefined) {
      return reject(socket, 404);
    }
    const protocols = (request.headers['sec-websocket-protocol'] ?? '')
      .split(',')
      .map((part) => part.trim());
    const token = protocols.find((protocol) => protocol.startsWith('token.'))?.slice(6);
    if (token === undefined || !protocols.includes('topos-v1')) {
      return reject(socket, 401);
    }
    let userId: string;
    try {
      userId = store.authenticate(token);
      store.assertPageAccess(userId, match[1]);
    } catch {
      return reject(socket, 403);
    }
    const pageId = match[1];
    sockets.handleUpgrade(request, socket, head, (client) => {
      const peer: Peer = { socket: client, userId, token, pageId, lastCursorAt: 0, alive: true };
      const room = rooms.get(pageId) ?? new Set<Peer>();
      room.add(peer);
      rooms.set(pageId, room);
      send(client, {
        type: 'ready',
        members: [...new Set([...room].map((member) => member.userId))],
      });
      broadcast(pageId, { type: 'joined', userId }, peer);
      client.on('pong', () => {
        peer.alive = true;
      });
      client.on('close', () => leave(peer));
      client.on('message', (raw) => {
        try {
          store.authenticate(token);
          store.assertPageAccess(userId, pageId);
          const message = JSON.parse(raw.toString()) as Record<string, unknown>;
          if (message.type !== 'cursor') {
            return;
          }
          const nodeId = message.nodeId;
          const offset = message.offset;
          const endOffset = message.endOffset;
          if (
            typeof nodeId !== 'string' ||
            nodeId.length === 0 ||
            nodeId.length > 200 ||
            typeof offset !== 'number' ||
            !Number.isInteger(offset) ||
            offset < 0 ||
            offset > 1_000_000 ||
            (endOffset !== undefined &&
              (typeof endOffset !== 'number' ||
                !Number.isInteger(endOffset) ||
                endOffset < offset ||
                endOffset > 1_000_000))
          ) {
            return;
          }
          const now = Date.now();
          if (now - peer.lastCursorAt < 50) {
            return;
          }
          peer.lastCursorAt = now;
          broadcast(
            pageId,
            { type: 'cursor', userId, nodeId, offset, endOffset: endOffset ?? offset },
            peer,
          );
        } catch (error) {
          if (error instanceof CollaborationError) {
            client.close(4003, 'access revoked');
          } else {
            client.close(1007, 'invalid message');
          }
        }
      });
    });
  });
}

export function attachRealtime(server: Server, store: Store) {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 2048 });
  const rooms = new Map<string, Set<Peer>>();

  const validPeer = (peer: Peer): boolean => {
    try {
      if (store.authenticate(peer.token) !== peer.userId) {
        peer.socket.close(4003, 'session ended');
        return false;
      }
      store.assertPageAccess(peer.userId, peer.pageId);
      return true;
    } catch {
      peer.socket.close(4003, 'access revoked');
      return false;
    }
  };
  const broadcast = (pageId: string, value: unknown, except?: Peer): void => {
    for (const peer of rooms.get(pageId) ?? []) {
      if (peer !== except && validPeer(peer)) {
        send(peer.socket, value);
      }
    }
  };

  const leave = (peer: Peer): void => {
    const room = rooms.get(peer.pageId);
    if (!room?.delete(peer)) {
      return;
    }
    if (room.size === 0) {
      rooms.delete(peer.pageId);
    }
    if (![...room].some((member) => member.userId === peer.userId)) {
      broadcast(peer.pageId, { type: 'left', userId: peer.userId });
    }
  };

  registerUpgrades(server, store, sockets, rooms, broadcast, leave);

  const heartbeat = setInterval(() => {
    for (const room of rooms.values()) {
      for (const peer of room) {
        if (!validPeer(peer)) {
          continue;
        }
        if (!peer.alive) {
          peer.socket.terminate();
        } else {
          peer.alive = false;
          peer.socket.ping();
        }
      }
    }
  }, 30_000);
  heartbeat.unref();

  return Object.freeze({
    version: (pageId: string, version: number) => broadcast(pageId, { type: 'version', version }),
    publication: (pageId: string, version: number) =>
      broadcast(pageId, { type: 'publication', version }),
    comment: (pageId: string, commentId: string) =>
      broadcast(pageId, { type: 'comment', commentId }),
    table: (pageId: string, tableId: string) =>
      broadcast(pageId, { type: 'tables-updated', tableIds: [tableId] }),
    membership: (pageId: string) => broadcast(pageId, { type: 'membership' }),
    revoke(pageId: string, userId: string): void {
      for (const peer of rooms.get(pageId) ?? []) {
        if (peer.userId === userId) {
          peer.socket.close(4003, 'access revoked');
        }
      }
    },
    logout(token: string): void {
      for (const room of rooms.values()) {
        for (const peer of room) {
          if (peer.token === token) {
            peer.socket.close(4003, 'session ended');
          }
        }
      }
    },
    close(): void {
      clearInterval(heartbeat);
      for (const room of rooms.values()) {
        for (const peer of room) {
          peer.socket.terminate();
        }
      }
      sockets.close();
    },
  });
}
