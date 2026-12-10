/** Conta Clara Lite billing contract. Server-side authority; no price is accepted from clients. */
export const LITE_PRODUCT_ID = "prod_U9vn4bq1CFhqOZ";
export const LITE_PLANS = {
  monthly: { id: "price_1TBbvgHqwRqk6Qz3rGgh6fJx", amount: 1490, interval: "month" },
  annual: { id: "price_1TCPLiHqwRqk6Qz3Pdgk1dPZ", amount: 15990, interval: "year" },
} as const;
export type LitePlan = keyof typeof LITE_PLANS;
export const OWNER_METADATA_KEY = "conta_clara_lite_user_id";
export const CUSTOMER_LINK_KEY = "conta_clara_lite_stripe_customer_id";

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}

export function parseLitePlan(value: unknown): LitePlan {
  if (value === undefined) return "monthly";
  if (value === "monthly" || value === "annual") return value;
  throw new Error("Invalid billing plan");
}

export function validCustomerId(value: unknown): value is string {
  return typeof value === "string" && /^cus_[A-Za-z0-9]+$/.test(value);
}

export function isBoundCustomer(value: unknown, userId: string, expectedCustomerId?: string): boolean {
  const customer = object(value);
  const metadata = object(customer?.metadata);
  return !!customer && customer.deleted !== true && validCustomerId(customer.id) &&
    (!expectedCustomerId || customer.id === expectedCustomerId) &&
    !!userId && metadata?.[OWNER_METADATA_KEY] === userId;
}

export function matchingPriceId(value: unknown): boolean {
  return value === LITE_PLANS.monthly.id || value === LITE_PLANS.annual.id;
}

export function litePlanForPrice(value: unknown, requireActive = false): LitePlan | null {
  const price = object(value);
  if (!price) return null;
  const plan = matchingPriceId(price.id)
    ? price.id === LITE_PLANS.monthly.id ? "monthly" : "annual" : null;
  if (!plan) return null;
  const expected = LITE_PLANS[plan];
  const productId = typeof price.product === "string" ? price.product : object(price.product)?.id;
  const recurring = object(price.recurring);
  if (productId !== LITE_PRODUCT_ID || price.currency !== "brl" ||
      price.unit_amount !== expected.amount || price.type !== "recurring" ||
      recurring?.interval !== expected.interval || recurring?.interval_count !== 1 ||
      (requireActive && price.active !== true)) {
    throw new Error("Unexpected Lite price configuration");
  }
  return plan;
}

export function subscriptionContainsLitePrice(value: unknown): boolean {
  const sub = object(value);
  const items = object(sub?.items);
  if (!items || !Array.isArray(items.data) || items.has_more === true) {
    throw new Error("Incomplete subscription item listing");
  }
  return items.data.some(item => matchingPriceId(object(object(item)?.price)?.id));
}

export type LiteEntitlement = {
  subscriptionId: string;
  customerId: string;
  plan: LitePlan;
  periodEnd: number;
  trialing: boolean;
};

export function selectLiteEntitlement(
  subscriptions: readonly unknown[], customerId: string, nowMs: number,
): LiteEntitlement | null {
  const eligible: LiteEntitlement[] = [];
  for (const raw of subscriptions) {
    const sub = object(raw);
    if (!sub || !subscriptionContainsLitePrice(raw)) continue;
    const owner = typeof sub.customer === "string" ? sub.customer : object(sub.customer)?.id;
    if (owner !== customerId) throw new Error("Subscription/customer mismatch");
    if (sub.status !== "active" && sub.status !== "trialing") continue;
    const items = object(sub.items)!;
    const matched = (items.data as unknown[]).filter(item => matchingPriceId(object(object(item)?.price)?.id));
    if (matched.length !== 1 || (items.data as unknown[]).length !== 1) {
      throw new Error("Ambiguous Lite subscription items");
    }
    const item = object(matched[0])!;
    const plan = litePlanForPrice(item.price);
    const periodEnd = item.current_period_end;
    if (!plan || item.quantity !== 1 || typeof sub.id !== "string" ||
        typeof periodEnd !== "number" || !Number.isSafeInteger(periodEnd) ||
        periodEnd * 1000 <= nowMs || !Number.isFinite(new Date(periodEnd * 1000).getTime())) {
      throw new Error("Invalid Lite subscription period or quantity");
    }
    eligible.push({ subscriptionId: sub.id, customerId, plan, periodEnd, trialing: sub.status === "trialing" });
  }
  if (eligible.length > 1) throw new Error("Multiple active Lite subscriptions require reconciliation");
  return eligible[0] ?? null;
}
