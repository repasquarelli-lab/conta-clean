import { isServiceRole } from "../_shared/auth.ts";
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function respond(body: Record<string, unknown>, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

// Release-candidate safety gate: no automatic deletion or warning emails until
// the owner/entitlement recheck, transactional deletion, restore and notification
// workflow are verified in the target database. Keep the existing 15-day policy
// unchanged; this candidate must not be promoted with the gate unresolved.
serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (!isServiceRole(req)) return respond({ error: "Forbidden" }, 403);
  if (req.method !== "POST") return respond({ error: "Method not allowed" }, 405);

  try {
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
      { auth: { persistSession: false } },
    );
    const cutoff = new Date(Date.now() - 15 * 86400000).toISOString();
    const { count, error } = await supabase.from("profiles")
      .select("id", { count: "exact", head: true })
      .not("subscription_ended_at", "is", null)
      .lte("subscription_ended_at", cutoff);
    if (error) throw new Error("Retention review unavailable");
    // A marker is not evidence of eligibility. Do not retrieve customer records.
    console.warn("Retention release gate pending", { pendingReview: count ?? 0 });
    return respond({
      success: false,
      status: "retention_review_required",
      pendingReview: count ?? 0,
      cleaned: 0,
      notified: 0,
    }, 503);
  } catch {
    return respond({ success: false, status: "retention_review_unavailable", cleaned: 0, notified: 0 }, 503);
  }
});
