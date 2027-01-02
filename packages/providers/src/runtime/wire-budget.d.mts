export type Channel = 'interactive' | 'scheduled' | 'publication';
export interface WireIdentity { channel: Channel; provider: string; host: string }
export interface Policy {
  limits: Record<'global' | 'provider' | 'host' | 'grant', number>;
  routes: { provider: string; grant: string; host: string; channels: Channel[] }[];
}
export function wireIdentity(channel: Channel, provider: string | undefined, url: string): WireIdentity;
export function checkedPolicy(policy: unknown): Policy;
export function grantFor(policy: Policy, identity: WireIdentity): string | undefined;
