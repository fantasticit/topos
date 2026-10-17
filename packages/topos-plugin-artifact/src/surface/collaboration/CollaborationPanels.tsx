import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Button, Form, Input, Select, Typography } from 'antd';
import { ArrowLeft } from '@phosphor-icons/react';

import styles from './collaboration-workspace.module.css';

export interface Client {
  callControl(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
  subscribe?: (
    topic: string,
    onMessage: (message: { readonly payload: unknown }) => void,
    onResync: () => void,
  ) => () => void;
}

export interface Page {
  readonly id: string;
  readonly title: string;
  readonly version: number;
  readonly files: Readonly<Record<string, string>>;
  readonly role: 'owner' | 'editor' | 'reader';
}

export interface Member {
  readonly userId: string;
  readonly email: string;
  readonly role: Page['role'];
}

interface Invitation {
  readonly id: string;
  readonly email: string;
  readonly role: 'editor' | 'reader';
}

export interface Comment {
  readonly id: string;
  readonly body: string;
  readonly nodeId: string;
  readonly resolved: boolean;
  readonly authorId?: string;
}

export function messageOf(error: unknown): string {
  if (error instanceof TypeError) {
    return '无法连接协作服务。请核对服务地址与运行状态后重试。';
  }
  return error instanceof Error ? error.message : '请求失败，请稍后重试。';
}

export function LoginPane(props: { client: Client; onConnected: () => void; onBack: () => void }) {
  const [url, setUrl] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <section className={styles.loginShell}>
      <Button
        type="text"
        icon={<ArrowLeft size={16} />}
        className={styles.loginBack ?? ''}
        onClick={props.onBack}
      >
        返回我的文件
      </Button>
      <form
        className={styles.login}
        onSubmit={(event) => {
          event.preventDefault();
          setError('');
          setBusy(true);
          void props.client
            .callControl('collab.login', { url, email, password })
            .then(() => {
              setPassword('');
              props.onConnected();
            })
            .catch((cause: unknown) => {
              setPassword('');
              setError(messageOf(cause));
            })
            .finally(() => setBusy(false));
        }}
      >
        <Typography.Title level={2}>连接协作服务</Typography.Title>
        <Typography.Paragraph type="secondary">
          使用管理员提供的服务地址和账号，访问受邀页面。
        </Typography.Paragraph>
        <Form layout="vertical" component={false}>
          <Form.Item label="服务地址" htmlFor="collab-service-url" required>
            <Input
              id="collab-service-url"
              type="url"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder="请输入管理员提供的服务地址"
              required
            />
          </Form.Item>
          <Form.Item label="邮箱" htmlFor="collab-email" required>
            <Input
              id="collab-email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          </Form.Item>
          <Form.Item label="口令" htmlFor="collab-password" required>
            <Input.Password
              id="collab-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
          </Form.Item>
        </Form>
        {error === '' ? null : <Alert role="alert" type="error" showIcon title={error} />}
        <Button type="primary" htmlType="submit" aria-label="登录" loading={busy} block>
          登录
        </Button>
        <Typography.Text type="secondary">
          无法连接时，请联系管理员核对服务地址与运行状态。
        </Typography.Text>
      </form>
    </section>
  );
}

export function PageList(props: {
  readonly pages: readonly Page[];
  readonly invitations: readonly { id: string; pageId: string; role: string }[];
  readonly onOpen: (id: string) => void;
  readonly onAccept: (id: string) => void;
}) {
  return (
    <div className={styles.list}>
      <h2>协作页面</h2>
      {props.pages.length === 0 ? <p>尚无可访问的页面。请联系页面所有者邀请您的账号。</p> : null}
      {props.pages.map((page) => (
        <Button
          key={page.id}
          htmlType="button"
          onClick={() => props.onOpen(page.id)}
          aria-label={`打开${page.title}`}
        >
          <span>{page.title}</span>
          <small>版本 {page.version}</small>
        </Button>
      ))}
      {props.invitations.length === 0 ? null : <h3>待接受的邀请</h3>}
      {props.invitations.map((invitation) => (
        <Button key={invitation.id} htmlType="button" onClick={() => props.onAccept(invitation.id)}>
          接受页面邀请
        </Button>
      ))}
    </div>
  );
}

export function SharingPane(props: {
  readonly client: Client;
  readonly page: Page;
  readonly members: readonly Member[];
  readonly onMembers: () => void;
  readonly onClose: () => void;
}) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'editor' | 'reader'>('editor');
  const [notice, setNotice] = useState('');
  const [invitations, setInvitations] = useState<readonly Invitation[]>([]);
  const refreshInvitations = useCallback(() => {
    if (props.page.role !== 'owner') {
      return;
    }
    void props.client
      .callControl('collab.page-invitations', { pageId: props.page.id })
      .then((value) => setInvitations(value as Invitation[]))
      .catch((cause: unknown) => setNotice(messageOf(cause)));
  }, [props.client, props.page.id, props.page.role]);
  useEffect(refreshInvitations, [refreshInvitations]);
  const roleLabels = { owner: '所有者', editor: '可编辑', reader: '只读' } as const;
  return (
    <aside className={styles.side}>
      <div className={styles.sideHead}>
        <h2>共享设置</h2>
        <Button onClick={props.onClose}>返回页面</Button>
      </div>
      <p>仅受邀账号可访问；页面链接本身不授予权限。</p>
      <ul>
        {props.members.map((member) => (
          <li key={member.userId}>
            {member.email} · {roleLabels[member.role]}
            {props.page.role === 'owner' && member.role !== 'owner' ? (
              <>
                <Select
                  aria-label={`${member.email} 的权限`}
                  value={member.role}
                  onChange={(value) => {
                    void props.client
                      .callControl('collab.member-role', {
                        pageId: props.page.id,
                        userId: member.userId,
                        role: value,
                      })
                      .then(props.onMembers)
                      .catch((cause: unknown) => setNotice(messageOf(cause)));
                  }}
                  options={[
                    { value: 'editor', label: '可编辑' },
                    { value: 'reader', label: '只读' },
                  ]}
                />
                <Button
                  htmlType="button"
                  onClick={() => {
                    void props.client
                      .callControl('collab.member-revoke', {
                        pageId: props.page.id,
                        userId: member.userId,
                      })
                      .then(props.onMembers)
                      .catch((cause: unknown) => setNotice(messageOf(cause)));
                  }}
                >
                  移除访问权限
                </Button>
              </>
            ) : null}
          </li>
        ))}
      </ul>
      {props.page.role === 'owner' && invitations.length > 0 ? (
        <>
          <h3>待接受的邀请</h3>
          <ul>
            {invitations.map((invitation) => (
              <li key={invitation.id}>
                {invitation.email} · {roleLabels[invitation.role]}
                <Button
                  htmlType="button"
                  onClick={() => {
                    void props.client
                      .callControl('collab.invitation-revoke', {
                        pageId: props.page.id,
                        invitationId: invitation.id,
                      })
                      .then(() => {
                        setNotice('邀请已撤销。');
                        refreshInvitations();
                      })
                      .catch((cause: unknown) => setNotice(messageOf(cause)));
                  }}
                >
                  撤销邀请
                </Button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {props.page.role === 'owner' ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void props.client
              .callControl('collab.invite', { pageId: props.page.id, email, role })
              .then(() => {
                setEmail('');
                setNotice('邀请已创建，受邀账号接受后即可访问。');
                refreshInvitations();
              })
              .catch((cause: unknown) => setNotice(messageOf(cause)));
          }}
        >
          <label>
            邀请邮箱
            <Input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          </label>
          <label>
            权限
            <Select
              value={role}
              onChange={(value) => setRole(value)}
              options={[
                { value: 'editor', label: '可编辑' },
                { value: 'reader', label: '只读' },
              ]}
            />
          </label>
          <Button htmlType="submit">发送邀请</Button>
        </form>
      ) : null}
      {notice === '' ? null : <Alert role="status" type="info" title={notice} />}
    </aside>
  );
}

export function CommentsPane(props: {
  readonly client: Client;
  readonly page: Page;
  readonly comments: readonly Comment[];
  readonly members: readonly Member[];
  readonly onUpdate: () => void;
  readonly onClose: () => void;
}) {
  const [body, setBody] = useState('');
  const [error, setError] = useState('');
  const [nodeId, setNodeId] = useState('document');
  const nodes = useMemo(() => {
    const html = props.page.files['index.html'] ?? '';
    const document = new DOMParser().parseFromString(html, 'text/html');
    return [...document.querySelectorAll('[data-topos-node-id]')].map((element) => ({
      id: element.getAttribute('data-topos-node-id') ?? '',
      label: (element.textContent ?? '').trim().slice(0, 80) || element.tagName.toLowerCase(),
    }));
  }, [props.page.files]);
  const nodeIds = new Set(nodes.map((node) => node.id));
  return (
    <aside className={styles.side}>
      <div className={styles.sideHead}>
        <h2>评论</h2>
        <Button onClick={props.onClose}>返回页面</Button>
      </div>
      {props.comments.length === 0 ? <p>还没有评论。</p> : null}
      <ul className={styles.commentList}>
        {props.comments.map((comment) => (
          <li key={comment.id} className={styles.commentItem}>
            <small>
              {props.members.find((member) => member.userId === comment.authorId)?.email ??
                '协作成员'}
              {' · '}
              {comment.nodeId === 'document'
                ? '整个页面'
                : (nodes.find((node) => node.id === comment.nodeId)?.label ?? '原位置')}
            </small>
            <p>{comment.body}</p>
            {comment.nodeId !== 'document' && !nodeIds.has(comment.nodeId) ? ' · 原位置已删除' : ''}
            {comment.resolved ? ' · 已解决' : ''}
            {!comment.resolved && props.page.role !== 'reader' ? (
              <Button
                htmlType="button"
                onClick={() => {
                  void props.client
                    .callControl('collab.resolve-comment', {
                      pageId: props.page.id,
                      commentId: comment.id,
                    })
                    .then(props.onUpdate)
                    .catch((cause: unknown) => setError(messageOf(cause)));
                }}
              >
                标记已解决
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void props.client
            .callControl('collab.comment', { pageId: props.page.id, nodeId, body })
            .then(() => {
              setBody('');
              props.onUpdate();
            })
            .catch((cause: unknown) => setError(messageOf(cause)));
        }}
      >
        <label>
          评论位置
          <Select
            value={nodeId}
            onChange={setNodeId}
            options={[
              { value: 'document', label: '整个页面' },
              ...nodes.map((node) => ({ value: node.id, label: node.label })),
            ]}
          />
        </label>
        <label>
          新评论
          <Input.TextArea value={body} onChange={(event) => setBody(event.target.value)} required />
        </label>
        <Button htmlType="submit">发表评论</Button>
      </form>
      {error === '' ? null : <Alert role="alert" type="error" showIcon title={error} />}
    </aside>
  );
}
