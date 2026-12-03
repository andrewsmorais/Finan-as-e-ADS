import { randomUUID } from "node:crypto";
import {
  db,
  owner,
  origin,
  future,
  random,
  hash,
  read,
  reply,
  problem,
  fail,
} from "../../../../../lib/private-backend.mjs";
import { adProviders } from "../../../../../lib/ads-platforms.mjs";
import {
  authorization,
  exchange,
  discover,
  inventory,
  states,
  setCampaignStatus,
  campaignSpend,
  renew,
} from "../../../../../lib/ads-api.mjs";
const env = process.env;
const callback = (req, p) => origin(req) + "/api/ads/" + p + "/callback";
const missing = (p) => adProviders[p].keys.filter((k) => !env[k]);
const grants = (c) => c.from("ads_provider_grants"),
  intents = (c) => c.from("ads_provider_intents");
const own = (q, uid, p) => q.eq("user_id", uid).eq("provider", p);
async function save(c, uid, p, credential, manage) {
  const access = p === "chatgpt" ? env.OPENAI_ADS_API_KEY : credential.access;
  const accounts = await discover(p, access, env);
  await read(
    grants(c).upsert({
      user_id: uid,
      provider: p,
      generation: randomUUID(),
      accounts,
      selected: [],
      credential,
      manage,
      refresh_until: future(-1),
    }),
  );
}
async function liveToken(c, uid, p, g) {
  if (p === "chatgpt") {
    if (
      !env.OPENAI_ADS_API_KEY ||
      hash(env.OPENAI_ADS_API_KEY) !== g.credential.fingerprint
    )
      fail("A chave mudou. Reconecte a plataforma.", 409);
    return env.OPENAI_ADS_API_KEY;
  }
  const token = g.credential;
  if (!token.expires || token.expires > Date.now() + 60000) return token.access;
  const lease = await read(
    own(grants(c).update({ refresh_until: future(30) }), uid, p)
      .eq("generation", g.generation)
      .eq("refresh_until", g.refresh_until)
      .lt("refresh_until", future(0))
      .select("generation")
      .maybeSingle(),
  );
  if (!lease) fail("Atualização em andamento. Tente novamente.", 409);
  const next = await renew(p, env, token);
  const saved = await read(
    own(
      grants(c).update({ credential: next, refresh_until: future(-1) }),
      uid,
      p,
    )
      .eq("generation", g.generation)
      .select("generation")
      .maybeSingle(),
  );
  if (!saved) fail("A conexão mudou.", 409);
  return next.access;
}
async function intent(c, uid, p, purpose, payload, seconds) {
  const key = random();
  await read(
    intents(c).upsert({
      user_id: uid,
      provider: p,
      purpose,
      digest: hash(key),
      payload,
      expires_at: future(seconds),
    }),
  );
  return key;
}
export async function GET(req, ctx) {
  const { provider: p, action } = await ctx.params;
  if (
    action !== "callback" ||
    !Object.hasOwn(adProviders, p) ||
    p === "chatgpt"
  )
    return reply({ error: "Rota desconhecida." }, 404);
  let result = "erro";
  try {
    const url = new URL(req.url),
      c = db(),
      binding = req.cookies.get("ads_" + p)?.value;
    const code =
        url.searchParams.get("code") || url.searchParams.get("auth_code"),
      state = url.searchParams.get("state");
    if (!binding || !code || !state) fail("Autorização incompleta.");
    const row = await read(
      intents(c)
        .delete()
        .eq("provider", p)
        .eq("purpose", "authorize")
        .eq("digest", hash(state))
        .eq("payload->>binding", hash(binding))
        .gt("expires_at", future(0))
        .select("user_id,payload")
        .maybeSingle(),
    );
    if (!row) fail("Autorização expirada.");
    const token = await exchange(p, env, callback(req, p), code);
    await save(c, row.user_id, p, token, row.payload.manage);
    result = "conectado";
  } catch {}
  return new Response(null, {
    status: 303,
    headers: {
      Location: origin(req) + "/?ads=connections&resultado=" + result,
      "Cache-Control": "no-store",
      "Set-Cookie":
        "ads_" +
        p +
        "=; Path=/api/ads/" +
        p +
        "/callback; Max-Age=0; HttpOnly; SameSite=Lax; Secure",
    },
  });
}
export async function POST(req, ctx) {
  try {
    const { provider: p, action } = await ctx.params,
      c = db(),
      uid = await owner(req, c);
    if (p === "all" && action === "status") {
      const rows = await read(
        grants(c)
          .select("provider,manage,accounts,selected,generation")
          .eq("user_id", uid),
      );
      return reply(
        Object.fromEntries(
          Object.keys(adProviders).map((id) => [
            id,
            {
              missing: missing(id),
              callback: callback(req, id),
              grant: rows.find((r) => r.provider === id) || null,
            },
          ]),
        ),
      );
    }
    if (!Object.hasOwn(adProviders, p)) fail("Plataforma desconhecida.", 404);
    const b = await req.json();
    if (action === "start") {
      if (missing(p).length)
        fail(
          "Configure " +
            missing(p).join(", ") +
            " na Vercel e publique novamente.",
          409,
        );
      const manage = b.manage === true;
      if (p === "chatgpt") {
        await save(
          c,
          uid,
          p,
          { fingerprint: hash(env.OPENAI_ADS_API_KEY) },
          manage,
        );
        return reply({ ok: true });
      }
      const binding = random(),
        key = await intent(
          c,
          uid,
          p,
          "authorize",
          { manage, binding: hash(binding) },
          600,
        );
      return reply(
        { url: authorization(p, env, callback(req, p), key, manage) },
        200,
        {
          "Set-Cookie":
            "ads_" +
            p +
            "=" +
            binding +
            "; Path=/api/ads/" +
            p +
            "/callback; Max-Age=600; HttpOnly; SameSite=Lax; Secure",
        },
      );
    }
    const g = await read(own(grants(c).select("*"), uid, p).maybeSingle());
    if (!g || g.generation !== b.generation)
      fail("Atualize as conexões antes de continuar.", 409);
    const update = (q) => own(q, uid, p).eq("generation", g.generation);
    if (action === "disconnect") {
      await read(update(grants(c).delete()));
      return reply({ ok: true });
    }
    if (action === "select") {
      if (
        !Array.isArray(b.ids) ||
        b.ids.some((id) => !g.accounts.some((a) => a.id === id))
      )
        fail("Conta inválida.");
      await read(update(grants(c).update({ selected: [...new Set(b.ids)] })));
      return reply({ ok: true });
    }
    const account = g.accounts.find(
      (a) => a.id === b.account && g.selected.includes(a.id),
    );
    if (!account) fail("Selecione a conta em Conectar.", 403);
    if (!["list", "preview", "apply"].includes(action))
      fail("Ação desconhecida.", 404);
    const token = await liveToken(c, uid, p, g);
    const campaigns = await inventory(p, token, account, env);
    if (action === "list") {
      const { start, end } = b;
      if (
        ![start, end].every(
          (d) =>
            typeof d === "string" &&
            /^\d{4}-\d{2}-\d{2}$/.test(d) &&
            Number.isFinite(Date.parse(d)) &&
            new Date(d).toISOString().startsWith(d),
        ) ||
        start > end ||
        Date.parse(end) - Date.parse(start) > 366 * 86400000
      )
        fail("Período inválido.");
      let spend = null;
      try {
        spend = await campaignSpend(
          p,
          token,
          account,
          env,
          { start, end },
          campaigns,
        );
      } catch {}
      return reply({ campaigns, spend });
    }
    if (!g.manage) fail("Reconecte com permissão de gestão.", 403);
    const campaign = campaigns.find((x) => x.id === b.campaign);
    if (!campaign || !states[p].includes(campaign.status))
      fail("O status atual impede a alteração.", 409);
    const desired = states[p].find((s) => s !== campaign.status);
    const payload = {
      generation: g.generation,
      account: account.id,
      campaign: campaign.id,
      before: campaign.status,
      desired,
    };
    if (action === "preview") {
      const confirmation = await intent(c, uid, p, "change", payload, 120);
      return reply({ ...payload, name: campaign.name, confirmation });
    }
    if (!b.confirmation) fail("Confirmação obrigatória.", 403);
    const row = await read(
      own(intents(c).delete(), uid, p)
        .eq("purpose", "change")
        .eq("digest", hash(b.confirmation))
        .contains("payload", payload)
        .gt("expires_at", future(0))
        .select("digest")
        .maybeSingle(),
    );
    if (!row)
      fail("A confirmação venceu ou a campanha mudou. Revise novamente.", 409);
    await setCampaignStatus(p, token, account, campaign.id, desired, env);
    return reply({ ok: true });
  } catch (e) {
    return problem(e);
  }
}
