import { maskEmail } from "../_shared/auth.ts";
import { LITE_PLANS, selectLiteEntitlement } from "../_shared/billing-policy.ts";
import { BillingReconciliationRequired, listBillingSubscriptions, resolveBillingCustomer } from "../_shared/billing-customer.ts";
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import Stripe from "https://esm.sh/stripe@18.5.0";
import { createClient } from "npm:@supabase/supabase-js@2.57.2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const logStep = (step: string, details?: Record<string, unknown>) => {
  const detailsStr = details ? ` - ${JSON.stringify(details).replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, (m) => maskEmail(m))}` : '';
  console.log(`[CHECK-SUBSCRIPTION] ${step}${detailsStr}`);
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
    logStep("Function started");

    const stripeKey = Deno.env.get("STRIPE_SECRET_KEY");
    if (!stripeKey) throw new Error("STRIPE_SECRET_KEY is not set");

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) throw new Error("No authorization header provided");

    const token = authHeader.replace("Bearer ", "");
    const { data: userData, error: userError } = await supabaseClient.auth.getUser(token);
    if (userError) throw new Error(`Authentication error: ${userError.message}`);
    const user = userData.user;
    if (!user?.email) throw new Error("User not authenticated or email not available");
    logStep("User authenticated", { userId: user.id });

    // Check if user is admin — admins get full access
    const { data: roles, error: rolesError } = await supabaseClient
      .from("user_roles")
      .select("role")
      .eq("user_id", user.id)
      .eq("role", "admin");

    if (rolesError) throw new Error("Could not verify account role");
    if (roles && roles.length > 0) {
      logStep("User is admin, granting full access");
      // Clear any retention tracking for admins
      const { error: clearError } = await supabaseClient.from("profiles").update({
        subscription_ended_at: null,
        data_deletion_notified: false,
      }).eq("id", user.id);
      if (clearError) throw new Error("Could not clear retention marker");

      return new Response(JSON.stringify({
        subscribed: true,
        is_admin: true,
        trial_active: false,
        trial_days_left: 0,
        subscription_end: null,
        data_retention_days_left: null,
      }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
        status: 200,
      });
    }

    // Calculate trial status based on account creation
    const createdAt = new Date(user.created_at);
    const now = new Date();
    const diffMs = now.getTime() - createdAt.getTime();
    const diffDays = diffMs / (1000 * 60 * 60 * 24);
    const trialActive = diffDays <= 3;
    const trialDaysLeft = trialActive ? Math.max(0, Math.ceil(3 - diffDays)) : 0;
    logStep("Trial check", { diffDays, trialActive, trialDaysLeft });

    const stripe = new Stripe(stripeKey, { apiVersion: "2025-08-27.basil" });
    const customer = await resolveBillingCustomer(stripe, user);

    let hasActiveSub = false;
    let subscriptionEnd: string | null = null;
    let planInterval: string | null = null;
    let subTrialing = false;

    if (customer) {
      const subscriptions = await listBillingSubscriptions(stripe, customer.id);
      const entitlement = selectLiteEntitlement(subscriptions, customer.id, now.getTime());
      hasActiveSub = entitlement !== null;
      if (entitlement) {
        const subscription = subscriptions.find(s => s.id === entitlement.subscriptionId);
        if (!subscription) throw new Error("Subscription verification incomplete");
        subscriptionEnd = new Date(entitlement.periodEnd * 1000).toISOString();
        planInterval = LITE_PLANS[entitlement.plan].interval;
        subTrialing = entitlement.trialing;

        // Welcome email once per subscription (idempotent by subscription id)
        try {
          const { data: acc } = await supabaseClient.from("subscription_access").select("welcomed_subscription_id").eq("user_id", user.id).maybeSingle();
          if (acc?.welcomed_subscription_id !== subscription.id && Date.now() - subscription.created * 1000 < 2 * 86400000) {
          await supabaseClient.from("subscription_access").upsert({ user_id: user.id, welcomed_subscription_id: subscription.id });
          const annual = planInterval === "year";
          const { data: prof } = await supabaseClient.from("profiles").select("user_name").eq("id", user.id).maybeSingle();
          await supabaseClient.functions.invoke("send-transactional-email", {
            body: {
              templateName: "subscription-welcome",
              recipientEmail: user.email,
              idempotencyKey: `subscription-welcome-${subscription.id}`,
              templateData: {
                userName: prof?.user_name || undefined,
                planLabel: annual ? "Anual" : "Mensal",
                amount: annual ? "R$ 159,90/ano" : "R$ 14,90/mês",
                renewalDate: new Date(entitlement.periodEnd * 1000).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" }),
                trialing: subTrialing,
              },
            },
          });
          }
        } catch (e) {
          logStep("Welcome email error (non-blocking)", { error: (e as Error).message });
        }
        logStep("Active subscription found", { subscriptionId: subscription.id });

        // Existing referral terms: verify actual payment and the referrer's Lite contract before claiming.
        try {
          if (!subTrialing && subscription.latest_invoice) {
            const invoiceId = typeof subscription.latest_invoice === "string"
              ? subscription.latest_invoice : subscription.latest_invoice.id;
            const invoice = await stripe.invoices.retrieve(invoiceId);
            if (invoice.status === "paid" && invoice.currency === "brl" && invoice.amount_paid > 0) {
              const { data: pending, error: pendingError } = await supabaseClient.from("referrals")
                .select("id, referrer_id")
                .eq("referred_id", user.id).eq("status", "converted")
                .eq("reward_applied", false).limit(2);
              if (pendingError) throw new Error("Referral verification failed");
              if (pending?.length === 1) {
                const ref = pending[0];
                const { data: refUser, error: refUserError } = await supabaseClient.auth.admin.getUserById(ref.referrer_id);
                if (refUserError || !refUser?.user) throw new Error("Referrer verification failed");
                const refCustomer = await resolveBillingCustomer(stripe, refUser.user);
                if (refCustomer) {
                  const refSubscriptions = await listBillingSubscriptions(stripe, refCustomer.id);
                  const refEntitlement = selectLiteEntitlement(refSubscriptions, refCustomer.id, now.getTime());
                  if (refEntitlement && !refEntitlement.trialing) {
                    // Claim once. Do not automatically retry an uncertain provider mutation.
                    const { data: claimed, error: claimError } = await supabaseClient.from("referrals")
                      .update({ reward_applied: true }).eq("id", ref.id).eq("reward_applied", false)
                      .eq("referred_id", user.id).select("id").maybeSingle();
                    if (claimError) throw new Error("Referral claim failed");
                    if (claimed) {
                      await stripe.subscriptions.update(refEntitlement.subscriptionId, {
                        discounts: [{ coupon: "uJMk0Uma" }],
                      }, { idempotencyKey: `cc-lite-referral-v1-${ref.id}` });
                      const { data: prof } = await supabaseClient.from("profiles").select("user_name").eq("id", ref.referrer_id).maybeSingle();
                      if (refUser.user.email) {
                        await supabaseClient.functions.invoke("send-transactional-email", {
                          body: {
                            templateName: "referral-reward",
                            recipientEmail: refUser.user.email,
                            idempotencyKey: `referral-reward-${ref.id}`,
                            templateData: { referrerName: prof?.user_name || undefined },
                          },
                        });
                      }
                      logStep("Referrer rewarded", { referralId: ref.id });
                    }
                  }
                }
              }
            }
          }
        } catch {
          // A claim/provider failure requires operator reconciliation; never apply by email.
          logStep("Referral reward requires reconciliation");
        }
      } else {
        logStep("No active subscription found");
      }
    } else {
      logStep("No Stripe customer found");
    }

    const hasAccess = hasActiveSub || trialActive;

    // Server-side paywall: record paid period (+2 days grace) for RLS checks
    const { error: accessError } = await supabaseClient.from("subscription_access").upsert({
      user_id: user.id,
      paid_until: hasActiveSub && subscriptionEnd
        ? new Date(new Date(subscriptionEnd).getTime() + 2 * 86400000).toISOString()
        : null,
      updated_at: new Date().toISOString(),
    });

    if (accessError) throw new Error("Could not persist verified entitlement");

    // Track subscription_ended_at for data retention policy
    if (hasAccess) {
      // User has access — clear any retention tracking
      const { error: clearError } = await supabaseClient.from("profiles").update({
        subscription_ended_at: null,
        data_deletion_notified: false,
      }).eq("id", user.id);
      if (clearError) throw new Error("Could not clear retention marker");
    } else {
      // User lost access — set subscription_ended_at if not already set
      const { data: profile, error: profileError } = await supabaseClient
        .from("profiles")
        .select("subscription_ended_at")
        .eq("id", user.id)
        .single();
      if (profileError || !profile) throw new Error("Could not verify retention state");

      if (!profile?.subscription_ended_at) {
        const { error: markError } = await supabaseClient.from("profiles").update({
          subscription_ended_at: new Date().toISOString(),
        }).eq("id", user.id).is("subscription_ended_at", null);
        if (markError) throw new Error("Could not persist retention marker");
        logStep("Marked subscription_ended_at for data retention");
      }
    }

    // Calculate data retention days left
    let dataRetentionDaysLeft: number | null = null;
    if (!hasAccess) {
      const { data: profile, error: profileError } = await supabaseClient
        .from("profiles")
        .select("subscription_ended_at")
        .eq("id", user.id)
        .single();
      if (profileError || !profile) throw new Error("Could not verify retention state");

      if (profile?.subscription_ended_at) {
        const endedAt = new Date(profile.subscription_ended_at);
        const daysSinceEnd = (now.getTime() - endedAt.getTime()) / (1000 * 60 * 60 * 24);
        dataRetentionDaysLeft = Math.max(0, Math.ceil(15 - daysSinceEnd));
      }
    }

    return new Response(JSON.stringify({
      subscribed: hasActiveSub,
      subscription_end: subscriptionEnd,
      plan_interval: planInterval,
      subscription_trialing: subTrialing,
      trial_active: trialActive,
      trial_days_left: trialDaysLeft,
      data_retention_days_left: dataRetentionDaysLeft,
    }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 200,
    });
  } catch (error) {
    const reconciliation = error instanceof BillingReconciliationRequired;
    logStep("Verification failed", { reconciliation });
    return new Response(JSON.stringify({
      error: reconciliation ? "Vinculação de assinatura pendente. Contate o suporte." : "Verificação de assinatura indisponível.",
    }), {
      headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
      status: reconciliation ? 409 : 503,
    });
  }
});
