export type Channel = 'interactive' | 'scheduled' | 'publication';
export interface WireIdentity { channel: Channel; provider: string; host: string }
export interface Policy {
  limits: Record<'global' | 'provider' | 'host' | 'grant', number>;
  routes: { provider: string; grant: string; host: string; channels: Channel[] }[];
}
export function wireIdentity(channel: Channel, provider: string | undefined, url: string): WireIdentity;
export function checkedPolicy(policy: unknown): Policy;
export function grantFor(policy: Policy, identity: WireIdentity): string | undefined;
export function initializeBudget(path: string, policy: unknown): void;
export function budgetReport(path: string): { channel: Channel; scope: string; outcome: string; n: number }[];
export class BudgetDenied extends Error { until: number }
export function reserveWire(path: string, identity: WireIdentity, now?: () => number): {
  token?: string; until?: number;
};
export function budgetDispatch(path: string, identity: WireIdentity, signal: AbortSignal | null | undefined,
  send: () => Promise<Response>, now?: () => number): Promise<Response>;
export function publicationRequest(provider: string, url: Parameters<typeof fetch>[0], init: RequestInit | undefined,
  request: typeof fetch, now?: () => number): Promise<Response>;
