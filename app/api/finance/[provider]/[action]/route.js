import { createClient } from "@supabase/supabase-js";
import { isGateway, readGatewayBalance, webhookAllowed } from "../../../../../lib/gateway-balances.mjs";

const reply = (status,error) => Response.json(error ? {error} : {ok:true},{status,headers:{"Cache-Control":"no-store"}});

export async function POST(request, context) {
  const {provider,action} = await context.params;
  if (!isGateway(provider) || !["sync","webhook"].includes(action)) return reply(404,"Rota desconhecida.");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const options = {auth:{persistSession:false,autoRefreshToken:false}};
  try {
    let owner;
    if (action === "sync") {
      const token = request.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
      if (!token) return reply(401,"Entre novamente no aplicativo.");
      const auth = createClient(url,process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,options);
      const {data,error} = await auth.auth.getUser(token);
      if (error || !data.user) return reply(401,"Sua sessão expirou.");
      if (data.user.app_metadata?.pluggy_owner !== true) return reply(403,"Apenas o titular pode conectar a conta.");
      owner = data.user.id;
    } else {
      const raw = await request.text();
      if (raw.length > 256000) return reply(413,"Evento muito grande.");
      let event;
      try { event=JSON.parse(raw); } catch { return reply(400,"Evento inválido."); }
      if (!webhookAllowed(provider,request.headers,raw,event,process.env)) return reply(401,"Evento não autorizado.");
      if (typeof event?.event !== "string" || (provider === "asaas" && !event.event.startsWith("PAYMENT_"))) return reply(400,"Use eventos de cobrança.");
    }
    const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!key) return reply(503,"Configure a chave de servidor do Supabase.");
    const db = createClient(url,key,options);
    if (!owner) {
      const {data,error} = await db.from("financial_connections").select("user_id").eq("provider",provider).eq("external_item_id","primary").eq("status","active").maybeSingle();
      if (error) return reply(503,"Falha ao consultar a conexão.");
      if (!data) return reply(409,"Conecte primeiro a conta pelo aplicativo.");
      owner=data.user_id;
    }
    const observed = new Date().toISOString();
    let report;
    try { report = await readGatewayBalance(provider,process.env,fetch,true); }
    catch (error) { return reply(502,action === "sync" ? error.message : "Falha ao consultar o saldo."); }
    const {error} = await db.rpc("save_gateway_report",{owner_id:owner,gateway:provider,balance:report.balance,summary:report.summary,observed});
    return error ? reply(503,"Falha ao salvar o saldo.") : reply(200);
  } catch {
    return reply(503,"Não foi possível concluir a sincronização.");
  }
}
