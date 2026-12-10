import Stripe from "https://esm.sh/stripe@18.5.0";
import {
  CUSTOMER_LINK_KEY, OWNER_METADATA_KEY, isBoundCustomer, validCustomerId,
  subscriptionContainsLitePrice,
} from "./billing-policy.ts";

export type BillingUser = { id: string; email?: string | null; app_metadata?: Record<string, unknown> };
export class BillingReconciliationRequired extends Error {
  constructor() {
    super("Billing ownership requires reconciliation");
    this.name = "BillingReconciliationRequired";
  }
}

/** Lists all current and historical subscriptions in a bounded, complete page. */
export async function listBillingSubscriptions(stripe: Stripe, customerId: string): Promise<Stripe.Subscription[]> {
  const result = await stripe.subscriptions.list({ customer: customerId, status: "all", limit: 100 });
  if (result.has_more) throw new BillingReconciliationRequired();
  return result.data;
}

/**
 * The signed-in user's server-controlled app_metadata is the durable link.
 * Provider metadata must independently agree. Email never establishes ownership.
 * Search/list are recovery/discovery only, not authoritative proof of absence.
 */
export async function resolveBillingCustomer(stripe: Stripe, user: BillingUser): Promise<Stripe.Customer | null> {
  const linkedId = user.app_metadata?.[CUSTOMER_LINK_KEY];
  if (linkedId != null) {
    if (!validCustomerId(linkedId)) throw new BillingReconciliationRequired();
    const customer = await stripe.customers.retrieve(linkedId);
    if (!isBoundCustomer(customer, user.id, linkedId)) throw new BillingReconciliationRequired();
    return customer as Stripe.Customer;
  }

  // UUID restriction prevents an interpolated Stripe query from accepting arbitrary input.
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(user.id) || !user.email) {
    throw new BillingReconciliationRequired();
  }
  const found = await stripe.customers.search({
    query: `metadata['${OWNER_METADATA_KEY}']:'${user.id}'`, limit: 2,
  });
  if (found.has_more || found.data.length > 1) throw new BillingReconciliationRequired();
  const sameEmail = await stripe.customers.list({ email: user.email, limit: 100 });
  if (sameEmail.has_more) throw new BillingReconciliationRequired();

  const candidates = new Map<string, Stripe.Customer>();
  for (const customer of [...found.data, ...sameEmail.data]) {
    if (isBoundCustomer(customer, user.id)) candidates.set(customer.id, customer);
  }
  if (candidates.size > 1) throw new BillingReconciliationRequired();
  if (found.data.length && !isBoundCustomer(found.data[0], user.id)) throw new BillingReconciliationRequired();

  // Existing legacy subscriptions must be reconciled by an operator, never reassigned by email.
  for (const customer of sameEmail.data) {
    if (candidates.has(customer.id)) continue;
    const subscriptions = await listBillingSubscriptions(stripe, customer.id);
    if (subscriptions.some(subscriptionContainsLitePrice)) throw new BillingReconciliationRequired();
  }
  const candidateId = candidates.keys().next().value;
  if (!candidateId) return null;
  const fresh = await stripe.customers.retrieve(candidateId);
  if (!isBoundCustomer(fresh, user.id, candidateId)) throw new BillingReconciliationRequired();
  return fresh as Stripe.Customer;
}
