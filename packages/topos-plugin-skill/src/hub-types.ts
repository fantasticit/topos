export interface HubSource {
  readonly id: string;
  readonly name: string;
  readonly kind: 'tencent-skillhub' | 'clawhub-compatible';
  readonly baseUrl: string;
  readonly enabled: boolean;
  readonly hasToken?: boolean;
}
export interface HubSkill {
  readonly sourceId: string;
  readonly slug: string;
  readonly owner?: string;
  readonly name: string;
  readonly summary: string;
  readonly version?: string;
  readonly createdAt?: number;
  readonly updatedAt?: number;
  readonly downloads?: number;
  readonly installs?: number;
  readonly categories: readonly string[];
}
export interface HubPage {
  readonly items: readonly HubSkill[];
  readonly next: string | null;
}
export interface HubQuery {
  readonly query?: string;
  readonly category?: string;
  readonly sort?: string;
  readonly page?: string;
}
export interface HubFailure {
  readonly code: string;
  readonly message: string;
  readonly retryAfter?: string;
  readonly host?: string;
}
export interface HubPreview {
  readonly item: HubSkill;
  readonly resource: import('./library-types.js').PublishedSkillRef;
  readonly body: string;
  readonly files: readonly { readonly path: string; readonly bytes: number }[];
}
