import { describe, expect, it } from 'vitest';
import { emptySubscription, parseSubscription, subscriptionForAccount } from './subscriptionVerification';

const valid = { subscribed: true, trial_active: false, trial_days_left: 0,
  subscription_end: '2027-01-01T00:00:00.000Z', data_retention_days_left: null };

describe('subscription verification', () => {
  it.each(['checking', 'error'] as const)('never assumes access in %s state', status => {
    expect(emptySubscription('a', status)).toMatchObject({ status, subscribed: false, trialActive: false, trialDaysLeft: 0 });
  });
  it('retains only an account-matched snapshot', () => {
    const snapshot = parseSubscription(valid, 'a');
    expect(subscriptionForAccount(snapshot, 'a')).toBe(snapshot);
    for (const id of ['b', null]) expect(subscriptionForAccount(snapshot, id)).toMatchObject({ subscribed: false, trialActive: false, status: 'checking' });
  });
  it('accepts paid, trial and expired responses without inventing entitlement', () => {
    expect(parseSubscription(valid, 'a')).toMatchObject({ status: 'verified', subscribed: true, trialActive: false });
    expect(parseSubscription({ ...valid, subscribed: false, trial_active: true, trial_days_left: 2, subscription_end: null }, 'a')).toMatchObject({ status: 'verified', subscribed: false, trialActive: true });
    expect(parseSubscription({ ...valid, subscribed: false, subscription_end: null, data_retention_days_left: 15 }, 'a')).toMatchObject({ status: 'verified', subscribed: false, trialActive: false, dataRetentionDaysLeft: 15 });
  });
  it.each([null, {}, { ...valid, subscribed: 'true' }, { ...valid, trial_active: 1 }, { ...valid, trial_days_left: -1 }, { ...valid, subscription_end: 'invalid' }, { ...valid, data_retention_days_left: '15' }])('rejects malformed data %j', response => {
    expect(() => parseSubscription(response, 'a')).toThrow('Invalid subscription response');
  });
});
