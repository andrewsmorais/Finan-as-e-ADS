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

export async function readGatewayBalance(provider, env, fetchImpl = fetch, includeSales = false) {
  async function request(url, options) {
    const result = await fetchImpl(url,{...options,cache:"no-store",redirect:"error",signal:AbortSignal.timeout(12000)});
    if (!result.ok) throw new Error("A API de " + gatewayNames[provider] + " retornou HTTP " + result.status + ". Confira as credenciais e a permissão de leitura de saldo.");
    return result.json();
  }
  let value, headers;
  if (provider === "asaas") {
    if (!env.ASAAS_API_KEY) throw new Error("Cadastre ASAAS_API_KEY na Vercel e publique novamente.");
    headers={access_token:env.ASAAS_API_KEY,"User-Agent":"Financas-ADS/1.0"};
    const result = await request("https://api.asaas.com/v3/finance/balance",{headers});
    value = result.balance;
  } else {
    if (!env.CAKTO_CLIENT_ID || !env.CAKTO_CLIENT_SECRET) throw new Error("Cadastre CAKTO_CLIENT_ID e CAKTO_CLIENT_SECRET na Vercel e publique novamente.");
    const token = await request("https://api.cakto.com.br/public_api/token/",{method:"POST",
      body:new URLSearchParams({client_id:env.CAKTO_CLIENT_ID,client_secret:env.CAKTO_CLIENT_SECRET})});
    if (!token.access_token) throw new Error("A Cakto não autorizou a conexão.");
    headers={Authorization:"Bearer "+token.access_token};
    const result = await request("https://api.cakto.com.br/public_api/balance/",{headers});
    if (result.currency !== "BRL") throw new Error("A conta Cakto precisa informar o saldo em reais.");
    value = result.available;
  }
  if ((typeof value !== "number" && typeof value !== "string") || !/^-?\d+(\.\d+)?$/.test(String(value)) || !Number.isFinite(Number(value))) throw new Error("Saldo indisponível na resposta do provedor.");
  if (!includeSales) return value;
  const end = new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Sao_Paulo"}).format(new Date());
  const start = end.slice(0,8)+"01";
  if (provider==="cakto") {
    const result=await request("https://api.cakto.com.br/public_api/analytics/campaigns/?"+new URLSearchParams({startDate:start,endDate:end}),{headers});
    const {grossAmount:gross,netAmount:net,refundAmount:refunds}=result.financial || {};
    if (![gross,net,refunds].every(Number.isFinite)) throw new Error("Resumo financeiro indisponível. Confira a permissão read analytics.");
    return {balance:value,summary:{gross,net,refunds,start,end}};
  }
  const seen=new Set();
  let gross=0,net=0,refunds=0;
  for(let offset=0;;offset+=100) {
    const result=await request("https://api.asaas.com/v3/financialTransactions?"+new URLSearchParams({startDate:start,finishDate:end,limit:"100",offset:String(offset),order:"asc"}),{headers});
    if (!Array.isArray(result.data) || typeof result.hasMore!=="boolean") throw new Error("Extrato Asaas indisponível.");
    const previous=seen.size;
    for (const line of result.data) {
      if (!line.id || !Number.isFinite(line.value)) throw new Error("Movimentação do Asaas incompleta.");
      if (seen.has(line.id)) continue;
      seen.add(line.id);
      const cents=Math.round(line.value*100);
      if (line.type==="PAYMENT_RECEIVED") gross+=cents;
      if (["PAYMENT_REVERSAL","PAYMENT_REFUND_CANCELLED","REFUND_REQUEST_CANCELLED"].includes(line.type)) refunds-=cents;
      if (["PAYMENT_RECEIVED","PAYMENT_REVERSAL","PAYMENT_REFUND_CANCELLED","REFUND_REQUEST_CANCELLED","PAYMENT_FEE","PAYMENT_FEE_REVERSAL","REFUND_REQUEST_FEE","REFUND_REQUEST_FEE_REVERSAL"].includes(line.type)) net+=cents;
    }
    if (!result.hasMore) break;
    if(previous===seen.size) throw new Error("O Asaas devolveu uma página repetida.");
  }
  return {balance:value,summary:{start,end,gross:gross/100,net:net/100,refunds:refunds/100}};
}
