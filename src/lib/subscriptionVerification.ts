export type VerificationStatus = 'checking' | 'verified' | 'error';

export interface SubscriptionState {
  accountId: string | null;
  status: VerificationStatus;
  subscribed: boolean;
  trialActive: boolean;
  trialDaysLeft: number;
  subscriptionEnd: string | null;
  dataRetentionDaysLeft: number | null;
}

export function emptySubscription(accountId: string | null, status: 'checking' | 'error'): SubscriptionState {
  return { accountId, status, subscribed: false, trialActive: false, trialDaysLeft: 0,
    subscriptionEnd: null, dataRetentionDaysLeft: null };
}

export function subscriptionForAccount(snapshot: SubscriptionState, accountId: string | null): SubscriptionState {
  return accountId !== null && snapshot.accountId === accountId
    ? snapshot : emptySubscription(accountId, 'checking');
}

const nonnegativeInteger = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0;

export function parseSubscription(value: unknown, accountId: string): SubscriptionState {
  if (!value || typeof value !== 'object') throw new Error('Invalid subscription response');
  const data = value as Record<string, unknown>;
  const end = data.subscription_end;
  const retention = data.data_retention_days_left;
  if (typeof data.subscribed !== 'boolean' ||
      typeof data.trial_active !== 'boolean' ||
      !nonnegativeInteger(data.trial_days_left) ||
      !(end === null || (typeof end === 'string' && Number.isFinite(Date.parse(end)))) ||
      !(retention == null || nonnegativeInteger(retention))) {
    throw new Error('Invalid subscription response');
  }
  return { accountId, status: 'verified', subscribed: data.subscribed,
    trialActive: data.trial_active, trialDaysLeft: data.trial_days_left,
    subscriptionEnd: end as string | null, dataRetentionDaysLeft: (retention ?? null) as number | null };
}
