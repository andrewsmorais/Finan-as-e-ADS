import { createClient } from "@supabase/supabase-js";
import { collectItem, isUuid, SyncError } from "../../../../lib/pluggy-sync.mjs";

export const maxDuration = 120;

function fail(error, status) {
  return Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request) {
  const startedAt = new Date().toISOString();
  const token = request.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return fail("Entre novamente no aplicativo.", 401);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publicKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
  try {
    const auth = createClient(url, publicKey, options);
    const { data, error } = await auth.auth.getUser(token);
    if (error || !data.user) return fail("Sua sessão expirou. Entre novamente.", 401);
    if (data.user.app_metadata?.pluggy_owner !== true) return fail("Apenas o titular pode importar essas conexões.", 403);

    const body = await request.json().catch(() => null);
    if (!isUuid(body?.itemId)) return fail("Cole o Item ID da conexão selecionada na Pluggy.", 400);
    if (body.label != null && (typeof body.label !== "string" || body.label.length > 80)) return fail("Use até 80 caracteres no nome.", 400);
    const secret = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!secret) return fail("Configure SUPABASE_SECRET_KEY no servidor e faça um novo deploy.", 503);
    const clientId = process.env.PLUGGY_CLIENT_ID;
    const clientSecret = process.env.PLUGGY_CLIENT_SECRET;
    if (!clientId || !clientSecret) return fail("Confira as duas variáveis PLUGGY no servidor e faça um novo deploy.", 503);

    const itemId = body.itemId.toLowerCase();
    const snapshot = await collectItem({ itemId, clientId, clientSecret });
    const db = createClient(url, secret, options);
    const { error: saveError } = await db.rpc("sync_pluggy_expense_item", {
      owner_id: data.user.id, item_id: itemId, label: body.label?.trim() || snapshot.name,
      started_at: startedAt, accounts: snapshot.accounts, insights: snapshot.insights
    });
    if (saveError?.code === "P1002") return fail("O painel já tem cinco conexões cadastradas.", 409);
    if (saveError?.code === "P1001") return fail("Outra sincronização mais recente já foi salva. Atualize o painel.", 409);
    if (saveError) return fail("Não foi possível salvar a importação. Confira a chave de servidor e a migração do Supabase.", 503);
    return Response.json({
      sourceUpdatedAt: snapshot.sourceUpdatedAt,
      accounts: snapshot.accounts.length,
      transactions: snapshot.accounts.reduce((sum, account) => sum + account.transactions.length, 0)
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof SyncError) return fail(error.message, error.status);
    return fail("A sincronização não terminou. Confira a conexão e tente novamente.", 502);
  }
}
