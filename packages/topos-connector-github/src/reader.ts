import { validRepository } from './repository.js';

export class RepositoryAccessError extends Error {}

export type ItemKind = 'issues' | 'pulls';
export type ItemQuery = Readonly<{
  repo: string;
  kind: ItemKind;
  number?: number;
  page?: number;
}>;
export interface RepositoryItem {
  readonly number: number;
  readonly title: string;
  readonly state: string;
  readonly url: string;
  readonly body?: string;
  readonly updatedAt?: string;
  readonly head?: string;
}
export interface RepositoryPage {
  readonly items: readonly RepositoryItem[];
  readonly more: boolean;
}
type TokenConfig = {
  readonly transport: string;
  readonly env?:
    Readonly<Record<string, { readonly source: string; readonly value?: string }>> | undefined;
};

export function itemQuery(input: Record<string, unknown>): ItemQuery {
  const { repo, kind, number, page } = input;
  if (
    typeof repo !== 'string' ||
    !validRepository(repo) ||
    (kind !== 'issues' && kind !== 'pulls')
  ) {
    throw new Error('请选择有效的 GitHub 仓库和条目类型。');
  }
  if (number !== undefined) {
    if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1) {
      throw new Error('条目编号无效。');
    }
    return { repo, kind, number };
  }
  if (
    page !== undefined &&
    (typeof page !== 'number' || !Number.isSafeInteger(page) || page < 1 || page > 10_000)
  ) {
    throw new Error('页码无效。');
  }
  return { repo, kind, page: page ?? 1 };
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function itemOf(value: unknown, query: ItemQuery): RepositoryItem | undefined {
  const row = record(value);
  if (
    !row ||
    typeof row.number !== 'number' ||
    !Number.isSafeInteger(row.number) ||
    row.number < 1 ||
    typeof row.title !== 'string' ||
    (query.kind === 'issues' && row.pull_request !== undefined)
  ) {
    return undefined;
  }
  const head = record(row.head)?.sha;
  const state = itemState(row);
  return {
    number: row.number,
    title: row.title.slice(0, 500),
    state,
    ...(typeof row.updated_at === 'string' ? { updatedAt: row.updated_at } : {}),
    url: `https://github.com/${query.repo}/${query.kind === 'pulls' ? 'pull' : 'issues'}/${row.number}`,
    ...(query.number !== undefined && typeof row.body === 'string'
      ? { body: row.body.slice(0, 30_000) }
      : {}),
    ...(query.kind === 'pulls' && typeof head === 'string' && /^[a-f0-9]{40}$/u.test(head)
      ? { head }
      : {}),
  };
}

function itemState(row: Record<string, unknown>): string {
  if (row.merged === true) {
    return 'merged';
  }
  if (row.draft === true) {
    return 'draft';
  }
  return row.state === 'closed' ? 'closed' : 'open';
}

function responseError(response: Response): Error {
  if (response.status === 429 || response.headers.get('x-ratelimit-remaining') === '0') {
    return new Error('GitHub 请求额度已用尽，请稍后重试。');
  }
  if (response.status === 401 || response.status === 403 || response.status === 404) {
    return new RepositoryAccessError(
      'GitHub 无法读取该仓库或条目。请确认仓库仍存在，且访问令牌有效并具有读取权限。',
    );
  }
  return new Error('GitHub 暂时无法返回仓库数据，请重试。');
}

export async function readRepositoryItems(
  config: TokenConfig,
  input: Record<string, unknown>,
  signal?: AbortSignal,
  send = fetch,
): Promise<RepositoryItem | RepositoryPage> {
  const query = itemQuery(input);
  const token = config.transport === 'stdio' ? config.env?.GITHUB_TOKEN : undefined;
  if (token?.source !== 'literal' || !token.value) {
    throw new RepositoryAccessError('请先在外部工具的 GitHub 连接中配置访问令牌。');
  }
  const suffix =
    query.number === undefined ? `?state=all&per_page=20&page=${query.page}` : `/${query.number}`;
  const deadline = AbortSignal.timeout(15_000);
  const requestSignal = signal === undefined ? deadline : AbortSignal.any([signal, deadline]);
  let response: Response;
  try {
    response = await send(`https://api.github.com/repos/${query.repo}/${query.kind}${suffix}`, {
      headers: {
        Authorization: `Bearer ${token.value}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      redirect: 'error',
      signal: requestSignal,
    });
  } catch {
    signal?.throwIfAborted();
    throw new Error('无法连接 GitHub，请检查网络后重试。');
  }
  if (!response.ok) {
    throw responseError(response);
  }
  const value: unknown = await response.json().catch(() => null);
  if (query.number === undefined && Array.isArray(value)) {
    return {
      items: value.map((row) => itemOf(row, query)).filter((row) => row !== undefined),
      more: /;\s*rel="next"/u.test(response.headers.get('link') ?? ''),
    };
  }
  const item = itemOf(value, query);
  if (query.number === undefined || item?.number !== query.number) {
    throw new Error('GitHub 返回的条目无法读取，请重试或打开原文。');
  }
  return item;
}
