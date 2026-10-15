import { ImapFlow, type MessageStructureObject } from 'imapflow';
export interface QqCredential {
  email: string;
  authorizationCode: string;
}
export interface MailCursor {
  validity: string;
  uid: number;
}
export interface MailBatch {
  cursor: MailCursor;
  calendars: string[];
}
export type MailReader = (
  credential: QqCredential,
  cursor: MailCursor | undefined,
  signal: AbortSignal,
) => Promise<MailBatch>;
export function qqCredential(input: Record<string, unknown>): QqCredential {
  const email = String(input.email ?? '')
    .trim()
    .toLowerCase();
  const authorizationCode = String(input.authorizationCode ?? '').trim();
  if (
    !/^[^\s@]+@(qq\.com|foxmail\.com)$/i.test(email) ||
    !/^[a-zA-Z]{16}$/.test(authorizationCode)
  ) {
    throw new Error('请填写 QQ 邮箱地址和 16 位客户端授权码。');
  }
  return { email, authorizationCode };
}
/** 宿主选择此网络适配器，日历同步器仅依赖 MailReader 端口。 */
export function createQqReader(): MailReader {
  return async (credential, cursor, signal) => {
    signal.throwIfAborted();
    const imap = new ImapFlow({
      host: 'imap.qq.com',
      port: 993,
      secure: true,
      auth: { user: credential.email, pass: credential.authorizationCode },
      logger: false,
      connectionTimeout: 30000,
      greetingTimeout: 30000,
      socketTimeout: 60000,
    });
    const abort = () => imap.close();
    signal.addEventListener('abort', abort, { once: true });
    try {
      await imap.connect();
      const lock = await imap.getMailboxLock('INBOX', { readOnly: true });
      try {
        if (!imap.mailbox) {
          throw new Error('无法打开收件箱。');
        }
        const validity = String(imap.mailbox.uidValidity);
        const after = cursor?.validity === validity ? cursor.uid : 0;
        const since = new Date(Date.now() - 90 * 86400000);
        const matches = (
          (await imap.search(after ? { uid: `${after + 1}:*` } : { since }, { uid: true })) || []
        )
          .filter((uid) => uid > after)
          .sort((a, b) => a - b);
        if (matches.length > 5000) {
          throw new Error('待处理邮件超过 5000 封，请整理收件箱后重试。');
        }
        const calendars: string[] = [];
        for (const uid of matches) {
          signal.throwIfAborted();
          const message = await imap.fetchOne(uid, { bodyStructure: true }, { uid: true });
          if (!message || !message.bodyStructure) {
            continue;
          }
          for (const part of calendarParts(message.bodyStructure)) {
            const downloaded = await imap.download(String(uid), part.part ?? '1', {
              uid: true,
              maxBytes: 262145,
            });
            const chunks: Buffer[] = [];
            let size = 0;
            for await (const chunk of downloaded.content) {
              signal.throwIfAborted();
              size += chunk.length;
              if (size > 262144) {
                throw new Error('会议附件超过 256 KB，无法同步。');
              }
              chunks.push(Buffer.from(chunk));
            }
            const decoder = new TextDecoder(part.parameters?.charset ?? 'utf-8', { fatal: true });
            calendars.push(decoder.decode(Buffer.concat(chunks)));
          }
        }
        signal.throwIfAborted();
        return { cursor: { validity, uid: matches.at(-1) ?? after }, calendars };
      } finally {
        lock.release();
      }
    } finally {
      signal.removeEventListener('abort', abort);
      imap.close();
    }
  };
}

function calendarParts(node: MessageStructureObject): MessageStructureObject[] {
  const filename = node.dispositionParameters?.filename ?? node.parameters?.name ?? '';
  if (node.type.toLowerCase() === 'text/calendar' || filename.toLowerCase().endsWith('.ics')) {
    return [node];
  }
  return (node.childNodes ?? []).flatMap(calendarParts);
}
