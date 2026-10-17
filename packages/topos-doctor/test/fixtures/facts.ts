import type { DoctorFacts } from '@/facts.js';

/**
 * 造一份完整的事实，只改要考察的那一处。
 *
 * 与 `topos-cli` 那份同形：判断与措辞的用例都只该动一个变量，
 * 逐条手写整份事实会让"这条到底在验什么"淹在噪音里。
 */
export function factsWith(overrides: {
  endpoint?: Partial<DoctorFacts['endpoint']>;
  sandbox?: Partial<DoctorFacts['sandbox']>;
  diagnostics?: DoctorFacts['diagnostics'];
}): DoctorFacts {
  return {
    endpoint: {
      configured: true,
      missing: [],
      reachable: true,
      detail: 'HTTP 200',
      sources: {
        userId: 'default',
        workspaceId: 'default',
        baseUrl: 'env',
        apiKey: 'env',
        model: 'env',
      },
      ...overrides.endpoint,
    },
    sandbox: {
      available: true,
      backend: 'some-backend',
      enforcement: 'full',
      required: 'full',
      detail: '所承诺的文件效果均由内核强制',
      ...overrides.sandbox,
    },
    diagnostics: overrides.diagnostics ?? [
      {
        title: '扩展能力',
        status: 'ok',
        detail: '工作区里没有扩展能力目录',
        metadata: { count: 0 },
      },
    ],
  };
}
