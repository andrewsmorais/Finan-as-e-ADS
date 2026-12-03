import {
  db,
  hash,
  origin,
  read,
  reply,
  problem,
} from "../../../lib/private-backend.mjs";
const tools = [
  {
    name: "resumo_financeiro",
    scope: "finance:read",
    description:
      "Saldo atual das contas de caixa em reais e número de contas sincronizadas.",
  },
  {
    name: "resumo_ads",
    scope: "ads:read",
    description:
      "Plataformas de anúncios autorizadas e quantidade de contas selecionadas em cada uma.",
  },
];
const versions = ["2025-11-25", "2025-06-18", "2025-03-26"];
async function handle(req) {
  const base = origin(req);
  const challenge = () =>
    reply({ error: "invalid_token" }, 401, {
      "WWW-Authenticate":
        'Bearer resource_metadata="' +
        base +
        '/.well-known/oauth-protected-resource/api/mcp"',
    });
  if (req.headers.get("origin") && req.headers.get("origin") !== base)
    return reply({ error: "Origem inválida." }, 403);
  const bearer = req.headers
    .get("authorization")
    ?.match(/^Bearer ([\w-]{43})$/i)?.[1];
  if (!bearer) return challenge();
  const client = db(),
    grant = await read(
      client
        .from("assistant_connections")
        .select("user_id,scopes")
        .eq("access_hash", hash(bearer))
        .eq("resource", base + "/api/mcp")
        .gt("expires_at", new Date().toISOString())
        .maybeSingle(),
    );
  if (!grant) return challenge();
  if (req.method !== "POST")
    return new Response(null, { status: 405, headers: { Allow: "POST" } });
  let body;
  try {
    body = await req.json();
  } catch {
    return reply(
      {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Invalid JSON" },
      },
      400,
    );
  }
  const rpc = (result) => reply({ jsonrpc: "2.0", id: body.id, result });
  const error = (code, message) =>
    reply({ jsonrpc: "2.0", id: body?.id ?? null, error: { code, message } });
  if (body?.jsonrpc !== "2.0" || typeof body.method !== "string")
    return error(-32600, "Invalid Request");
  if (body.id == null && body.method.startsWith("notifications/"))
    return new Response(null, { status: 202 });
  if (body.method === "initialize")
    return rpc({
      protocolVersion: versions.includes(body.params?.protocolVersion)
        ? body.params.protocolVersion
        : versions[0],
      capabilities: { tools: {} },
      serverInfo: { name: "financas-ads", version: "1.0.0" },
    });
  if (body.method === "ping") return rpc({});
  const available = tools.filter((t) => grant.scopes.includes(t.scope));
  if (body.method === "tools/list")
    return rpc({
      tools: available.map(({ name, description }) => ({
        name,
        description,
        inputSchema: {
          type: "object",
          properties: {},
          additionalProperties: false,
        },
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          openWorldHint: false,
        },
      })),
    });
  if (body.method !== "tools/call") return error(-32601, "Method not found");
  const tool = available.find((t) => t.name === body.params?.name);
  if (!tool || Object.keys(body.params?.arguments || {}).length)
    return error(-32602, "Ferramenta ou parâmetros indisponíveis.");
  let result;
  if (tool.scope === "finance:read") {
    const rows = await read(
      client
        .from("financial_accounts")
        .select("available_balance,current_balance,currency")
        .eq("user_id", grant.user_id)
        .eq("balance_kind", "cash")
        .eq("currency", "BRL"),
    );
    result = {
      moeda: "BRL",
      contas: rows.length,
      saldo: rows.some(
        (r) => r.available_balance == null && r.current_balance == null,
      )
        ? null
        : Math.round(
            rows.reduce(
              (n, r) => n + Number(r.available_balance ?? r.current_balance),
              0,
            ) * 100,
          ) / 100,
    };
  } else {
    const rows = await read(
      client
        .from("ads_provider_grants")
        .select("provider,selected")
        .eq("user_id", grant.user_id),
    );
    result = {
      plataformas: rows.map((r) => ({
        plataforma: r.provider,
        contas_selecionadas: r.selected.length,
      })),
    };
  }
  return rpc({ content: [{ type: "text", text: JSON.stringify(result) }] });
}
export async function POST(req) {
  try {
    return await handle(req);
  } catch (e) {
    return problem(e);
  }
}
export const GET = POST;
