// Edge function: permite ao usuário autenticado solicitar a exclusão completa
// da própria conta (LGPD - direito ao esquecimento).
// Apaga dados do app + identidade no Auth.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { mfaSatisfied } from "../_shared/auth.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
    const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
    const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "Não autenticado" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Validar JWT do usuário
    const userClient = createClient(SUPABASE_URL, ANON_KEY, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData.user) {
      return new Response(JSON.stringify({ error: "Sessão inválida" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const userId = userData.user.id;
    if (!(await mfaSatisfied(req))) {
      return new Response(JSON.stringify({ error: "Confirme a verificação em duas etapas" }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Cliente admin para deletar dados e usuário
    const admin = createClient(SUPABASE_URL, SERVICE_ROLE);

    // Apagar dados do app (ordem segura)
    await admin.from("entries").delete().eq("user_id", userId);
    await admin.from("fixed_bills").delete().eq("user_id", userId);
    await admin.from("budget_goals").delete().eq("user_id", userId);
    await admin.from("user_roles").delete().eq("user_id", userId);
    // Only the user's own referral code is removed. A referral where this user was the
    // invited person belongs to the referrer and is kept so their reward is not lost.
    await admin.from("referrals").delete().eq("referrer_id", userId);
    await admin.from("mfa_trusted_devices").delete().eq("user_id", userId);
    await admin.from("profiles").delete().eq("id", userId);

    // Apagar usuário do Auth (cascade)
    const { error: delErr } = await admin.auth.admin.deleteUser(userId);
    if (delErr) {
      return new Response(JSON.stringify({ error: delErr.message }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ success: true }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    return new Response(JSON.stringify({ error: (e as Error).message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
