import { createHmac, timingSafeEqual } from "node:crypto";

export const gatewayNames = {cakto:"Cakto",asaas:"Asaas"};
export function isGateway(value) { return Object.hasOwn(gatewayNames,value); }

function sameSecret(a,b) {
  const left = Buffer.from(a || "");
  const right = Buffer.from(b || "");
  return right.length > 0 && left.length === right.length && timingSafeEqual(left,right);
}

export function webhookAllowed(provider, headers, raw, event, env) {
  if (provider === "asaas") return sameSecret(headers.get("asaas-access-token"),env.ASAAS_WEBHOOK_TOKEN);
  const secret = env.CAKTO_WEBHOOK_SECRET;
  if (!secret) return false;
  const signature = headers.get("x-cakto-signature");
  const stamp = headers.get("x-cakto-timestamp");
  if (!signature && !stamp) return typeof event?.secret === "string" && sameSecret(event.secret,secret);
  if (!/^\d{10}$/.test(stamp || "") || Math.abs(Date.now()/1000 - Number(stamp)) > 300) return false;
  const expected = "v1=" + createHmac("sha256",secret).update(stamp + ".").update(raw).digest("hex");
  return (signature || "").split(",").some(s => sameSecret(s.trim(),expected));
}

export async function readGatewayBalance(provider, env, fetchImpl = fetch) {
  async function request(url, options) {
    const result = await fetchImpl(url,{...options,cache:"no-store",redirect:"error",signal:AbortSignal.timeout(12000)});
    if (!result.ok) throw new Error("A API de " + gatewayNames[provider] + " retornou HTTP " + result.status + ". Confira as credenciais e a permissão de leitura de saldo.");
    return result.json();
  }
  let value;
  if (provider === "asaas") {
    if (!env.ASAAS_API_KEY) throw new Error("Cadastre ASAAS_API_KEY na Vercel e publique novamente.");
    const result = await request("https://api.asaas.com/v3/finance/balance", {headers:{access_token:env.ASAAS_API_KEY,"User-Agent":"Financas-ADS/1.0"}});
    value = result.balance;
  } else {
    if (!env.CAKTO_CLIENT_ID || !env.CAKTO_CLIENT_SECRET) throw new Error("Cadastre CAKTO_CLIENT_ID e CAKTO_CLIENT_SECRET na Vercel e publique novamente.");
    const token = await request("https://api.cakto.com.br/public_api/token/",{method:"POST",
      body:new URLSearchParams({client_id:env.CAKTO_CLIENT_ID,client_secret:env.CAKTO_CLIENT_SECRET})});
    if (!token.access_token) throw new Error("A Cakto não autorizou a conexão.");
    const result = await request("https://api.cakto.com.br/public_api/balance/",{headers:{Authorization:"Bearer "+token.access_token}});
    if (result.currency !== "BRL") throw new Error("A conta Cakto precisa informar o saldo em reais.");
    value = result.available;
  }
  if ((typeof value !== "number" && typeof value !== "string") || !/^-?\d+(\.\d+)?$/.test(String(value)) || !Number.isFinite(Number(value))) throw new Error("Saldo indisponível na resposta do provedor.");
  return value;
}
