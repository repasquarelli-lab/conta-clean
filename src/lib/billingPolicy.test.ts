import { describe, expect, it } from 'vitest';
import {
  LITE_PRODUCT_ID, LITE_PLANS, OWNER_METADATA_KEY, isBoundCustomer,
  litePlanForPrice, parseLitePlan, selectLiteEntitlement,
} from '../../supabase/functions/_shared/billing-policy';

const now = Date.parse('2026-12-10T00:00:00Z');
const future = Math.floor(now / 1000) + 86400;
const customer = 'cus_fixture';
const user = 'fixture-user';
const price = (plan: 'monthly' | 'annual' = 'monthly') => ({
  id: LITE_PLANS[plan].id, product: LITE_PRODUCT_ID, currency: 'brl',
  unit_amount: LITE_PLANS[plan].amount, type: 'recurring', active: true,
  recurring: { interval: LITE_PLANS[plan].interval, interval_count: 1 },
});
const sub = (changes: Record<string, unknown> = {}) => ({
  id: 'sub_fixture', customer, status: 'active',
  items: { data: [{ price: price(), quantity: 1, current_period_end: future }], has_more: false },
  ...changes,
});

describe('Lite billing contract', () => {
  it('accepts only the two approved plans and defaults missing input to monthly', () => {
    expect(parseLitePlan(undefined)).toBe('monthly');
    expect(parseLitePlan('annual')).toBe('annual');
    for (const value of ['pro', 'constructor', '__proto__', null, {}, 1]) expect(() => parseLitePlan(value)).toThrow();
  });
  it('requires the exact product, amount, currency and cycle', () => {
    expect(litePlanForPrice(price(), true)).toBe('monthly');
    expect(litePlanForPrice(price('annual'), true)).toBe('annual');
    for (const changes of [{ product: 'prod_other' }, { currency: 'usd' }, { unit_amount: 1 }, { active: false }, { recurring: { interval: 'week', interval_count: 1 } }]) {
      expect(() => litePlanForPrice({ ...price(), ...changes }, true)).toThrow();
    }
    expect(litePlanForPrice({ ...price(), id: 'price_other' })).toBeNull();
  });
  it('never accepts matching email as customer ownership', () => {
    expect(isBoundCustomer({ id: customer, email: 'fixture@example.invalid', metadata: {} }, user)).toBe(false);
    expect(isBoundCustomer({ id: customer, metadata: { userId: user } }, user)).toBe(false);
    expect(isBoundCustomer({ id: customer, metadata: { [OWNER_METADATA_KEY]: user } }, user, customer)).toBe(true);
    expect(isBoundCustomer({ id: customer, metadata: { [OWNER_METADATA_KEY]: 'other' } }, user)).toBe(false);
    expect(isBoundCustomer({ id: customer, deleted: true, metadata: { [OWNER_METADATA_KEY]: user } }, user)).toBe(false);
    expect(isBoundCustomer({ id: customer, metadata: { [OWNER_METADATA_KEY]: user } }, user, 'cus_other')).toBe(false);
  });
  it('uses the billing period from the item, not the removed Basil subscription-level field', () => {
    expect(selectLiteEntitlement([sub({ current_period_end: 1 })], customer, now)).toMatchObject({
      customerId: customer, plan: 'monthly', periodEnd: future, trialing: false,
    });
    expect(selectLiteEntitlement([sub({ status: 'trialing' })], customer, now)?.trialing).toBe(true);
  });
  it('does not grant access for past_due, canceled or an unrelated product', () => {
    expect(selectLiteEntitlement([sub({ status: 'past_due' })], customer, now)).toBeNull();
    expect(selectLiteEntitlement([sub({ status: 'canceled' })], customer, now)).toBeNull();
    expect(selectLiteEntitlement([sub({ items: { data: [{ price: { id: 'price_other' } }] } })], customer, now)).toBeNull();
  });
  it('rejects a mismatched customer, duplicate contracts, and incomplete or expired period data', () => {
    expect(() => selectLiteEntitlement([sub({ customer: 'cus_other' })], customer, now)).toThrow();
    expect(() => selectLiteEntitlement([sub(), sub({ id: 'sub_other' })], customer, now)).toThrow();
    expect(() => selectLiteEntitlement([sub({ items: { data: [], has_more: true } })], customer, now)).toThrow();
    for (const end of [null, undefined, NaN, 1]) {
      expect(() => selectLiteEntitlement([sub({ items: { data: [{ price: price(), quantity: 1, current_period_end: end }] } })], customer, now)).toThrow();
    }
  });
});
