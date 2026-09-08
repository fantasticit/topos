import MailComposer from 'nodemailer/lib/mail-composer';
import SMTPConnection from 'nodemailer/lib/smtp-connection';

export interface NeteaseSmtpClient {
  connect(): Promise<void>;
  sendMail(message: MailMessage): Promise<MailReceipt>;
  close(): void;
}

interface MailMessage {
  readonly from: string;
  readonly to: readonly string[];
  readonly cc?: readonly string[];
  readonly subject: string;
  readonly text: string;
}

interface MailReceipt {
  readonly messageId: string;
  readonly accepted: unknown[];
  readonly rejected: unknown[];
}

interface SmtpClientConfig {
  readonly host: string;
  readonly email: string;
  readonly authorizationCode: string;
  readonly connectTimeoutMs: number;
  readonly callTimeoutMs: number;
}

export function createNeteaseSmtpClient(config: SmtpClientConfig): NeteaseSmtpClient {
  let closed = false;
  const active = new Set<SMTPConnection>();
  const createConnection = () => {
    if (closed) {
      throw new Error('网易邮箱连接已关闭，请重新测试。');
    }
    const connection = new SMTPConnection({
      host: config.host,
      port: 465,
      secure: true,
      connectionTimeout: config.connectTimeoutMs,
      greetingTimeout: config.connectTimeoutMs,
      socketTimeout: config.callTimeoutMs,
    });
    connection.on('error', () => undefined);
    active.add(connection);
    return connection;
  };
  const release = (connection: SMTPConnection) => {
    if (active.delete(connection)) {
      connection.close();
    }
  };
  const authenticate = async (connection: SMTPConnection) => {
    await callback<void>((done) => connection.connect((error) => done(error)));
    await callback<void>((done) =>
      connection.login({ user: config.email, pass: config.authorizationCode }, (error) =>
        done(error),
      ),
    );
  };
  return {
    connect: async () => {
      const connection = createConnection();
      try {
        await authenticate(connection);
      } finally {
        release(connection);
      }
    },
    sendMail: async (message) => {
      const compiled = new MailComposer({
        from: message.from,
        to: [...message.to],
        ...(message.cc ? { cc: [...message.cc] } : {}),
        subject: message.subject,
        text: message.text,
        disableFileAccess: true,
        disableUrlAccess: true,
      }).compile();
      const connection = createConnection();
      try {
        await authenticate(connection);
        const receipt = await callback<SMTPConnection.SentMessageInfo>((done) =>
          connection.send(
            { from: message.from, to: [...message.to, ...(message.cc ?? [])] },
            compiled.createReadStream(),
            done,
          ),
        );
        return {
          messageId: compiled.messageId(),
          accepted: receipt.accepted,
          rejected: receipt.rejected,
        };
      } finally {
        release(connection);
      }
    },
    close: () => {
      if (!closed) {
        closed = true;
        for (const connection of active) {
          release(connection);
        }
      }
    },
  };
}

function callback<T>(start: (done: (error: Error | null | undefined, value?: T) => void) => void) {
  return new Promise<T>((resolve, reject) => {
    start((error, value) => {
      if (error) {
        reject(error);
      } else {
        resolve(value as T);
      }
    });
  });
}
