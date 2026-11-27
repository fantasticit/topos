export type ChannelSocketFactory = (url: string) => WebSocket;
/** 仅接入经提供方校验的 WSS 地址；监听在握手前装好，失败和取消均关连接。 */
export async function openChannelSocket(
  url: string,
  receive: (raw: string, socket: WebSocket) => Promise<void>,
  signal: AbortSignal,
  factory: ChannelSocketFactory = (address) => new WebSocket(address),
) {
  signal.throwIfAborted();
  if (new URL(url).protocol !== 'wss:') {
    throw new Error('CONNECTOR_SOCKET_URL_INVALID');
  }
  const socket = factory(url);
  let work = Promise.resolve();
  socket.addEventListener('message', (event) => {
    if (typeof event.data !== 'string' || event.data.length > 1_048_576) {
      socket.close();
      return;
    }
    work = work
      .then(() => {
        signal.throwIfAborted();
        return receive(event.data, socket);
      })
      .catch(() => {
        socket.close();
      });
  });
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      cleanup();
      socket.close();
      reject(new Error('CONNECTOR_SOCKET_TIMEOUT'));
    }, 15_000);
    const cleanup = () => {
      clearTimeout(timeout);
      signal.removeEventListener('abort', abort);
      socket.removeEventListener('open', ready);
      socket.removeEventListener('error', fail);
      socket.removeEventListener('close', fail);
    };
    const ready = () => {
      cleanup();
      resolve();
    };
    const fail = () => {
      cleanup();
      reject(new Error('CONNECTOR_SOCKET_UNAVAILABLE'));
    };
    const abort = () => {
      cleanup();
      socket.close();
      reject(new Error('CONNECTOR_CANCELLED'));
    };
    socket.addEventListener('open', ready, { once: true });
    socket.addEventListener('error', fail, { once: true });
    socket.addEventListener('close', fail, { once: true });
    signal.addEventListener('abort', abort, { once: true });
  });
  return socket;
}
