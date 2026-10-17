import { Alert, Button, Spin } from 'antd';
import { useCallback, useEffect, useRef, useState } from 'react';

import styles from './collaboration-workspace.module.css';
import {
  LoginPane,
  PageList,
  messageOf,
  type Client,
  type Comment,
  type Member,
  type Page,
} from './CollaborationPanels.js';
import { PageEditor } from './PageEditor.js';

export function CollaborationWorkspace(props: {
  readonly client: Client;
  readonly onBack: () => void;
  readonly initialPageId?: string;
  readonly initialArtifact?: { readonly id: string; readonly workspaceId: string | undefined };
  readonly onCreated?: () => void;
}) {
  const { client, initialArtifact, initialPageId, onCreated } = props;
  const creationStarted = useRef(false);
  const epoch = useRef(0);
  const [connected, setConnected] = useState<boolean | null>(null);
  const [pages, setPages] = useState<readonly Page[]>([]);
  const [invitations, setInvitations] = useState<
    readonly { id: string; pageId: string; role: string }[]
  >([]);
  const [page, setPage] = useState<Page | null>(null);
  const [members, setMembers] = useState<readonly Member[]>([]);
  const [comments, setComments] = useState<readonly Comment[]>([]);
  const [publishedVersion, setPublishedVersion] = useState<number | null>(null);
  const [error, setError] = useState('');
  const refresh = useCallback(() => {
    const requestedAt = epoch.current;
    void Promise.all([
      props.client.callControl('collab.pages'),
      props.client.callControl('collab.invitations'),
    ])
      .then(([list, pending]) => {
        if (requestedAt !== epoch.current) {
          return;
        }
        setPages(list as Page[]);
        setInvitations(pending as typeof invitations);
      })
      .catch((cause: unknown) => {
        if (requestedAt === epoch.current) {
          setError(messageOf(cause));
        }
      });
  }, [props.client]);
  const open = useCallback(
    (pageId: string) => {
      const requestedAt = ++epoch.current;
      void Promise.all([
        props.client.callControl('collab.page', { pageId }),
        props.client.callControl('collab.members', { pageId }),
        props.client.callControl('collab.comments', { pageId }),
        props.client.callControl('collab.publications', { pageId }),
      ])
        .then(([next, people, discussion, publications]) => {
          if (requestedAt !== epoch.current) {
            return;
          }
          setPage(next as Page);
          setMembers(people as Member[]);
          setComments(discussion as Comment[]);
          setPublishedVersion((publications as Array<{ version: number }>)[0]?.version ?? null);
        })
        .catch((cause: unknown) => {
          if (requestedAt === epoch.current) {
            setError(messageOf(cause));
          }
        });
    },
    [props.client],
  );
  useEffect(() => {
    void props.client
      .callControl('collab.status')
      .then((status) => setConnected((status as { connected: boolean }).connected))
      .catch(() => setConnected(false));
  }, [props.client]);
  useEffect(() => {
    if (connected) {
      refresh();
      if (initialPageId !== undefined) {
        open(initialPageId);
      }
    }
  }, [connected, initialPageId, refresh, open]);
  useEffect(() => {
    if (!connected || initialArtifact === undefined || creationStarted.current) {
      return;
    }
    creationStarted.current = true;
    const requestedAt = epoch.current;
    void client
      .callControl('collab.create-from-artifact', initialArtifact)
      .then((created) => {
        if (requestedAt !== epoch.current) {
          return;
        }
        const id = (created as { id: string }).id;
        onCreated?.();
        open(id);
      })
      .catch((cause: unknown) => {
        if (requestedAt !== epoch.current) {
          return;
        }
        creationStarted.current = false;
        setError(messageOf(cause));
      });
  }, [connected, client, initialArtifact, onCreated, open]);
  const refreshComments = useCallback(() => {
    if (page !== null) {
      const requestedAt = epoch.current;
      void props.client.callControl('collab.comments', { pageId: page.id }).then((value) => {
        if (requestedAt === epoch.current) {
          setComments(value as Comment[]);
        }
      });
    }
  }, [page, props.client]);
  const refreshMembers = useCallback(() => {
    if (page !== null) {
      const requestedAt = epoch.current;
      void props.client
        .callControl('collab.members', { pageId: page.id })
        .then((value) => {
          if (requestedAt === epoch.current) {
            setMembers(value as Member[]);
          }
        })
        .catch((cause: unknown) => {
          if (requestedAt === epoch.current) {
            setError(messageOf(cause));
          }
        });
    }
  }, [page, props.client]);
  if (connected === null) {
    return <Spin description="正在连接协作服务" size="large" />;
  }
  if (!connected) {
    return (
      <LoginPane
        client={props.client}
        onBack={props.onBack}
        onConnected={() => {
          epoch.current += 1;
          setConnected(true);
        }}
      />
    );
  }
  const editorEpoch = epoch.current;
  return (
    <section className={styles.workspace}>
      {error === '' ? null : <Alert role="alert" type="error" showIcon title={error} />}
      {page === null ? (
        <>
          <div className={styles.workspaceActions}>
            <Button onClick={props.onBack}>返回我的文件</Button>
            <Button
              onClick={() => {
                epoch.current += 1;
                setPages([]);
                setInvitations([]);
                setError('');
                void props.client
                  .callControl('collab.disconnect')
                  .then(() => {
                    setPage(null);
                    setConnected(false);
                  })
                  .catch((cause: unknown) => setError(messageOf(cause)));
              }}
            >
              退出协作账号
            </Button>
          </div>
          <PageList
            pages={pages}
            invitations={invitations}
            onOpen={open}
            onAccept={(id) => {
              void props.client
                .callControl('collab.accept', { invitationId: id })
                .then(refresh)
                .catch((cause: unknown) => setError(messageOf(cause)));
            }}
          />
        </>
      ) : (
        <PageEditor
          key={page.id}
          client={props.client}
          page={page}
          comments={comments}
          members={members}
          publishedVersion={publishedVersion}
          onPublished={(version) => {
            if (editorEpoch === epoch.current) {
              setPublishedVersion(version);
            }
          }}
          onPage={(updated) => {
            if (editorEpoch === epoch.current) {
              setPage(updated);
            }
          }}
          onComments={refreshComments}
          onMembers={refreshMembers}
          onBack={() => {
            epoch.current += 1;
            setPage(null);
            refresh();
          }}
        />
      )}
    </section>
  );
}
