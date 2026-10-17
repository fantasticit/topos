import { useEffect, useMemo, useState } from 'react';
import { Alert, Button, Card, Empty, Form, Input, Select, Typography } from 'antd';

import type { CommentSelection } from './comment-selection.js';
import type { Client, Comment, Member, Page } from './CollaborationPanels.js';
import { messageOf } from './CollaborationPanels.js';
import styles from './collaboration-workspace.module.css';

function nodeLabelOf(element: Element): string {
  const title = [element.getAttribute('aria-label'), element.getAttribute('title')]
    .map((value) => value?.trim())
    .find(Boolean);
  const heading = element.querySelector('h1, h2, h3, h4, h5, h6')?.textContent;
  const direct = [...element.childNodes]
    .filter((node) => node.nodeType === Node.TEXT_NODE)
    .map((node) => node.textContent ?? '')
    .join(' ');
  return (title || heading || direct || '').trim().replace(/\s+/gu, ' ').slice(0, 48) || '页面区域';
}

export function CommentsPane(props: {
  readonly client: Client;
  readonly page: Page;
  readonly comments: readonly Comment[];
  readonly members: readonly Member[];
  readonly selection?: CommentSelection | null;
  readonly focusKey?: number;
  readonly onUpdate: () => void;
  readonly onClose: () => void;
  readonly onLocate: (nodeId: string) => void;
}) {
  const [body, setBody] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [nodeId, setNodeId] = useState(props.selection?.nodeId ?? 'document');
  const selectedNodeId = props.selection?.nodeId;
  const nodes = useMemo(() => {
    const html = props.page.files['index.html'] ?? '';
    const document = new DOMParser().parseFromString(html, 'text/html');
    return [...document.querySelectorAll('[data-topos-node-id]')].map((element) => ({
      id: element.getAttribute('data-topos-node-id') ?? '',
      label: nodeLabelOf(element),
    }));
  }, [props.page.files]);
  const nodeIds = new Set(nodes.map((node) => node.id));
  useEffect(() => {
    setNodeId(selectedNodeId ?? 'document');
  }, [selectedNodeId, props.page.id, props.page.version]);
  useEffect(() => {
    if (props.focusKey !== undefined && props.focusKey > 0) {
      document.getElementById('collab-new-comment')?.focus();
    }
  }, [props.focusKey]);
  const submit = () => {
    if (busy) {
      return;
    }
    setError('');
    setBusy(true);
    void props.client
      .callControl('collab.comment', { pageId: props.page.id, nodeId, body })
      .then(() => {
        setBody('');
        props.onUpdate();
      })
      .catch((cause: unknown) => setError(messageOf(cause)))
      .finally(() => setBusy(false));
  };
  return (
    <aside className={styles.side} aria-label="页面评论">
      <div className={styles.sideHead}>
        <Typography.Title level={2}>评论</Typography.Title>
        <Button onClick={props.onClose}>返回页面</Button>
      </div>
      {props.selection === null || props.selection === undefined ? null : (
        <Typography.Paragraph className={styles.selectedContext ?? ''}>
          已选：
          {props.selection.excerpt || nodes.find((node) => node.id === nodeId)?.label || '页面区域'}
        </Typography.Paragraph>
      )}
      {props.comments.length === 0 ? <Empty description="还没有评论" /> : null}
      <ul className={styles.commentList}>
        {props.comments.map((comment) => {
          const exists = comment.nodeId === 'document' || nodeIds.has(comment.nodeId);
          return (
            <li key={comment.id}>
              <Card className={styles.commentItem ?? ''} size="small">
                <Typography.Text type="secondary">
                  {props.members.find((member) => member.userId === comment.authorId)?.email ??
                    '协作成员'}
                  {' · '}
                  {comment.nodeId === 'document'
                    ? '整个页面'
                    : (nodes.find((node) => node.id === comment.nodeId)?.label ?? '原位置')}
                </Typography.Text>
                <p>{comment.body}</p>
                {!exists ? <Typography.Text type="secondary">原位置已删除</Typography.Text> : null}
                {comment.resolved ? (
                  <Typography.Text type="secondary">已解决</Typography.Text>
                ) : null}
                <div className={styles.commentActions}>
                  {exists && comment.nodeId !== 'document' ? (
                    <Button type="link" onClick={() => props.onLocate(comment.nodeId)}>
                      查看位置
                    </Button>
                  ) : null}
                  {!comment.resolved && props.page.role !== 'reader' ? (
                    <Button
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
                </div>
              </Card>
            </li>
          );
        })}
      </ul>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Form layout="vertical" component={false}>
          <Form.Item label="评论位置">
            <Select
              aria-label="评论位置"
              value={nodeId}
              onChange={setNodeId}
              options={[
                { value: 'document', label: '整个页面' },
                ...nodes.map((node) => ({ value: node.id, label: node.label })),
              ]}
            />
          </Form.Item>
          <Form.Item label="新评论" htmlFor="collab-new-comment">
            <Input.TextArea
              id="collab-new-comment"
              aria-label="新评论"
              value={body}
              onChange={(event) => setBody(event.target.value)}
              required
            />
          </Form.Item>
        </Form>
        <Button type="primary" htmlType="submit" loading={busy} disabled={body.trim().length === 0}>
          发表评论
        </Button>
      </form>
      {error === '' ? null : <Alert role="alert" type="error" showIcon title={error} />}
    </aside>
  );
}
