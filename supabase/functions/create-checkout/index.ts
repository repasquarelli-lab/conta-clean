import { maskEmail, safeOrigin } from "../_shared/auth.ts";
import { CUSTOMER_LINK_KEY, OWNER_METADATA_KEY, LITE_PLANS, isBoundCustomer, parseLitePlan, litePlanForPrice, subscriptionContainsLitePrice } from "../_shared/billing-policy.ts";
import { BillingReconciliationRequired, listBillingSubscriptions, resolveBillingCustomer } from "../_shared/billing-customer.ts";
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import Stripe from "https://esm.sh/stripe@18.5.0";
import { createClient } from "npm:@supabase/supabase-js@2.57.2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const REFERRAL_COUPON_ID = "uJMk0Uma";

const logStep = (step: string, details?: Record<string, unknown>) => {
  const detailsStr = details ? ` - ${JSON.stringify(details).replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, (m) => maskEmail(m))}` : '';
  console.log(`[CREATE-CHECKOUT] ${step}${detailsStr}`);
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const supabaseClient = createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    { auth: { persistSession: false } }
  );

  try {
    const authHeader = req.headers.get("Authorization");
    if (req.method !== "POST") return respond({ error: "Method not allowed" }, 405);
    if (!authHeader?.startsWith("Bearer ")) return respond({ error: "Unauthorized" }, 401);
    const { data, error: authError } = await supabaseClient.auth.getUser(authHeader.slice(7));
    const user = data.user;
    if (authError || !user?.email) return respond({ error: "Unauthorized" }, 401);
    logStep("User authenticated", { userId: user.id });

    let plan: ReturnType<typeof parseLitePlan>;
    try {
      const body = await req.json();
      if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Invalid request");
      plan = parseLitePlan(body.plan);
    } catch {
      return respond({ error: "Plano inválido" }, 400);
    }
    const priceId = LITE_PLANS[plan].id;

    const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY") || "", {
      apiVersion: "2025-08-27.basil",
    });

    // Validate the actual active provider catalog before any customer or checkout write.
    const price = await stripe.prices.retrieve(priceId);
    if (litePlanForPrice(price, true) !== plan) throw new Error("Billing catalog mismatch");

    let customer = await resolveBillingCustomer(stripe, user);
    if (!customer) {
      // A dedicated customer, never an existing customer chosen by email.
      customer = await stripe.customers.create({
        email: user.email,
        metadata: { [OWNER_METADATA_KEY]: user.id },
      }, { idempotencyKey: `cc-lite-customer-v1-${user.id}` });
    }
    if (!customer || !isBoundCustomer(customer, user.id)) throw new BillingReconciliationRequired();
    const customerId = customer.id;
    if (user.app_metadata?.[CUSTOMER_LINK_KEY] !== customerId) {
      const { data: linked, error: linkError } = await supabaseClient.auth.admin.updateUserById(user.id, {
        app_metadata: { [CUSTOMER_LINK_KEY]: customerId },
      });
      if (linkError || linked.user?.app_metadata?.[CUSTOMER_LINK_KEY] !== customerId) {
        throw new Error("Could not persist billing ownership");
      }
    }

    // Existing live, unpaid or incomplete contracts must be managed, not duplicated.
    const previous = await listBillingSubscriptions(stripe, customerId);
    if (previous.some(sub => subscriptionContainsLitePrice(sub) &&
      sub.status !== "canceled" && sub.status !== "incomplete_expired")) {
      return respond({ error: "Gerencie a assinatura existente pelo portal do Stripe." }, 409);
    }
    const open = await stripe.checkout.sessions.list({ customer: customerId, status: "open", limit: 100 });
    if (open.has_more || open.data.length > 1) throw new BillingReconciliationRequired();
    if (open.data.length) {
      const existing = open.data[0];
      if (existing.metadata?.[OWNER_METADATA_KEY] === user.id &&
          existing.metadata?.lite_plan === plan && existing.mode === "subscription" && existing.url) {
        return respond({ url: existing.url });
      }
      return respond({ error: "Finalize ou aguarde a expiração do checkout existente." }, 409);
    }

    // Check if user was referred (has a converted referral where they are the referred_id)
    const { data: referral, error: referralError } = await supabaseClient
      .from("referrals")
      .select("id, reward_applied, referrer_id")
      .eq("referred_id", user.id)
      .eq("status", "converted")
      .eq("reward_applied", false)
      .limit(1);

    if (referralError) throw new Error("Could not verify referral");
    const hasReferralDiscount = referral && referral.length > 0;
    logStep("Referral check", { hasReferralDiscount, referralId: referral?.[0]?.id });

    const sessionParams: Stripe.Checkout.SessionCreateParams = {
      customer: customerId,
      client_reference_id: user.id,
      metadata: { [OWNER_METADATA_KEY]: user.id, lite_plan: plan },
      subscription_data: { metadata: { [OWNER_METADATA_KEY]: user.id, lite_plan: plan } },
      line_items: [{ price: priceId, quantity: 1 }],
      mode: "subscription",
      success_url: `${safeOrigin(req)}/bem-vindo`,
      cancel_url: `${safeOrigin(req)}/?subscription=canceled`,
    };

    // Keep the remaining in-app trial days: card is collected now, first charge happens when the trial ends
    const trialMsLeft = new Date(user.created_at).getTime() + 3 * 86400000 - Date.now();
    if (trialMsLeft > 0) {
      sessionParams.payment_method_collection = "always";
      sessionParams.subscription_data = {
        ...sessionParams.subscription_data,
        trial_period_days: Math.max(1, Math.ceil(trialMsLeft / 86400000)),
        trial_settings: { end_behavior: { missing_payment_method: "cancel" } },
      };
      logStep("Trial carried into subscription", { days: sessionParams.subscription_data.trial_period_days });
    }

    // Apply referral coupon to the referred user if eligible
    if (hasReferralDiscount) {
      sessionParams.discounts = [{ coupon: REFERRAL_COUPON_ID }];
      logStep("Applying referral coupon to referred user", { couponId: REFERRAL_COUPON_ID });

      // Referrer reward is granted only after this user's subscription is active (see check-subscription).
    }

    // Conflicting simultaneous plans share a single attempt key within the window.
    const session = await stripe.checkout.sessions.create(sessionParams, {
      idempotencyKey: `cc-lite-checkout-v1-${customerId}-${Math.floor(Date.now() / 300000)}`,
    });
    logStep("Checkout session created", { sessionId: session.id });

    if (!session.url) throw new Error("Checkout URL unavailable");
    return respond({ url: session.url });
  } catch (error) {
    if (error instanceof BillingReconciliationRequired) {
      return respond({ error: "Vinculação de assinatura pendente. Contate o suporte." }, 409);
    }
    logStep("Checkout failed", { category: error instanceof Error ? error.name : "UnknownError" });
    return respond({ error: "Não foi possível verificar o pagamento. Tente novamente." }, 503);
  }
});

function respond(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
    status,
  });
}
