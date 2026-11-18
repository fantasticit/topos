import { WaitButton } from '@topos/ui/shared/ui/WaitButton.js';
import { Alert, Space } from 'antd';
import { Button, Checkbox, Input } from '@topos/ui/controls.js';
import { ArrowLeft, CheckCircle } from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';

import { type McpPort } from '@/surface/model/mcp-port.js';
import { type McpServerRow } from '@/surface/model/mcp-types.js';
import { isMcpServerId } from '../model/mcp-editor-validation.js';
import { messageOf } from '../model/mcp-view-helpers.js';
import styles from './mcp-center.module.css';

interface ImportReview {
  readonly document: unknown;
  readonly items: readonly { readonly id: string; readonly status: 'new' | 'conflict' }[];
}

export function McpImporter(props: {
  readonly port: McpPort;
  readonly existing: readonly McpServerRow[];
  readonly onClose: () => void;
  readonly onImported: (servers: readonly McpServerRow[]) => void;
}) {
  const [text, setText] = useState('');
  const [replace, setReplace] = useState(false);
  const [review, setReview] = useState<ImportReview | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const inFlightRef = useRef(false);
  const errorRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error !== '') {
      errorRef.current?.focus();
    }
  }, [error]);
  const inspect = () => {
    setError('');
    setReplace(false);
    try {
      setReview(reviewOf(JSON.parse(text) as unknown, props.existing));
    } catch (cause) {
      setError(messageOf(cause));
    }
  };
  const run = async () => {
    if (inFlightRef.current || review === null) {
      return;
    }
    inFlightRef.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await props.port.import(review.document, replace);
      if (result.errors.length > 0) {
        setError(result.errors.map((item) => `${item.id}: ${item.message}`).join('\n'));
        return;
      }
      props.onImported(result.config.servers);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      inFlightRef.current = false;
      setBusy(false);
    }
  };
  return (
    <section className={styles.page} data-mcp-importer="true">
      <header className={styles.pageHeader}>
        <div>
          <Button
            type="text"
            icon={<ArrowLeft size={16} />}
            disabled={busy}
            aria-label="返回 MCP 服务列表"
            onClick={props.onClose}
          >
            返回
          </Button>
          <h2>导入 MCP 配置</h2>
          <p>支持包含 mcpServers 的常见 JSON 格式。检查完成前不会写入配置。</p>
        </div>
      </header>
      <div className={styles.form}>
        {error === '' ? null : (
          <div ref={errorRef} tabIndex={-1} data-mcp-import-error>
            <Alert
              type="error"
              showIcon
              title="配置未导入"
              description={`${error} 请修正配置或冲突处理方式后重试。`}
            />
          </div>
        )}
        {review === null ? (
          <section className={styles.formSection}>
            <label>
              <span>JSON 配置</span>
              <Input.TextArea
                data-mcp-import-source
                rows={14}
                value={text}
                onChange={(event) => setText(event.target.value)}
                placeholder={'{\n  "mcpServers": {}\n}'}
              />
            </label>
            <div className={styles.formActions}>
              <Button
                type="primary"
                data-mcp-import-review="true"
                disabled={text.trim() === ''}
                onClick={inspect}
              >
                检查配置
              </Button>
            </div>
          </section>
        ) : (
          <section className={styles.formSection} data-mcp-import-review-result="true">
            <div className={styles.reviewHead}>
              <CheckCircle size={18} aria-hidden />
              <div>
                <h3>已识别 {review.items.length} 个服务</h3>
                <p>新导入或替换的服务均保持停用，连接测试通过后才能启用。</p>
              </div>
            </div>
            <ul className={styles.reviewList}>
              {review.items.map((item) => (
                <li key={item.id} data-mcp-import-item={item.status}>
                  <code>{item.id}</code>
                  <span>{item.status === 'conflict' ? '与现有服务冲突' : '新增'}</span>
                </li>
              ))}
            </ul>
            {review.items.some((item) => item.status === 'conflict') ? (
              <Checkbox
                data-mcp-import-replace="true"
                checked={replace}
                onChange={(event) => setReplace(event.target.checked)}
              >
                替换稳定 ID 相同的现有服务
              </Checkbox>
            ) : null}
            <div className={styles.formActions}>
              <Space wrap>
                <Button
                  disabled={busy}
                  data-mcp-import-back="true"
                  onClick={() => {
                    setReplace(false);
                    setReview(null);
                  }}
                >
                  返回修改
                </Button>
                <WaitButton
                  type="primary"
                  waiting={busy}
                  disabled={
                    busy || (review.items.some((item) => item.status === 'conflict') && !replace)
                  }
                  data-mcp-import-submit="true"
                  onClick={() => void run()}
                >
                  确认导入
                </WaitButton>
              </Space>
            </div>
          </section>
        )}
      </div>
    </section>
  );
}

function reviewOf(document: unknown, existing: readonly McpServerRow[]): ImportReview {
  if (typeof document !== 'object' || document === null || Array.isArray(document)) {
    throw new Error('JSON 顶层必须是对象。');
  }
  const servers = (document as Record<string, unknown>).mcpServers;
  if (typeof servers !== 'object' || servers === null || Array.isArray(servers)) {
    throw new Error('未找到有效的 mcpServers 对象。');
  }
  const names = Object.keys(servers);
  if (names.length === 0) {
    throw new Error('mcpServers 中没有可导入的服务。');
  }
  const candidates = names.map((name) => ({ name, id: importIdOf(name) }));
  const duplicates = duplicateIdsOf(candidates);
  if (duplicates.length > 0) {
    throw new Error(
      `以下服务名称会生成重复的稳定 ID：${duplicates
        .map((item) => `${item.names.join('、')} → ${item.id}`)
        .join('；')}。`,
    );
  }
  const existingIds = new Set(existing.map((server) => server.id));
  return {
    document,
    items: candidates.map(({ id }) => ({
      id,
      status: existingIds.has(id) ? 'conflict' : 'new',
    })),
  };
}

function importIdOf(name: string): string {
  const normalized = name
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const id = normalized.slice(0, 32).replace(/[-_]+$/g, '');
  if (!isMcpServerId(id)) {
    throw new Error(`服务名称「${name}」无法生成有效的稳定 ID。`);
  }
  return id;
}

function duplicateIdsOf(
  candidates: readonly { readonly id: string; readonly name: string }[],
): readonly { readonly id: string; readonly names: readonly string[] }[] {
  const namesById = new Map<string, string[]>();
  for (const { id, name } of candidates) {
    const names = namesById.get(id) ?? [];
    names.push(name);
    namesById.set(id, names);
  }
  return [...namesById]
    .filter(([, names]) => names.length > 1)
    .map(([id, names]) => ({ id, names }));
}
