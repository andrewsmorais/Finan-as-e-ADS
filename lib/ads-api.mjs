const graph = "https://graph.facebook.com/v27.0";
const google = "https://googleads.googleapis.com/v26";
const tiktok = "https://business-api.tiktok.com/open_api/v1.3";
const pinterest = "https://api.pinterest.com/v5";
const openai = "https://api.ads.openai.com/v1";
const bearer = (t) => ({ Authorization: "Bearer " + t });
const json = (body) => ({
  method: "POST",
  body: JSON.stringify(body),
  headers: { "Content-Type": "application/json" },
});
const form = (values) => ({
  method: "POST",
  body: new URLSearchParams(values),
});
const id = (value) => encodeURIComponent(String(value));

export class AdsError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
async function request(url, options = {}, query) {
  const address = new URL(url);
  if (query)
    for (const [k, v] of new URLSearchParams(query))
      address.searchParams.append(k, v);
  const response = await fetch(address, {
    ...options,
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(14000),
  });
  const data = await response.json().catch(() => null);
  if (
    !response.ok ||
    !data ||
    data.error ||
    (typeof data.code === "number" && data.code !== 0)
  ) {
    const code = data?.error?.code;
    const auth =
      [401, 403].includes(response.status) || [190, 10, 200].includes(code);
    throw new AdsError(
      auth
        ? "A plataforma recusou o acesso. Confira as permissões e reconecte a conta."
        : response.status === 429
          ? "Limite de consultas atingido. Tente novamente mais tarde."
          : "A plataforma recusou a solicitação. Confira as credenciais, o acesso à API e as permissões da conta.",
      auth ? 403 : 502,
    );
  }
  return data;
}

export function authorization(provider, env, redirect, state, manage) {
  let target, params;
  if (provider === "meta") {
    target = "https://www.facebook.com/v27.0/dialog/oauth";
    params = {
      client_id: env.META_ADS_APP_ID,
      scope: manage ? "ads_read,ads_management" : "ads_read",
      response_type: "code",
    };
  } else if (provider === "google") {
    target = "https://accounts.google.com/o/oauth2/v2/auth";
    params = {
      client_id: env.GOOGLE_ADS_CLIENT_ID,
      scope: "https://www.googleapis.com/auth/adwords",
      response_type: "code",
      access_type: "offline",
      prompt: "consent",
    };
  } else if (provider === "pinterest") {
    target = "https://www.pinterest.com/oauth/";
    params = {
      client_id: env.PINTEREST_ADS_APP_ID,
      scope: manage ? "ads:read,ads:write" : "ads:read",
      response_type: "code",
    };
  } else {
    target = "https://business-api.tiktok.com/portal/auth";
    params = { app_id: env.TIKTOK_ADS_APP_ID };
  }
  return (
    target +
    "?" +
    new URLSearchParams({ ...params, redirect_uri: redirect, state })
  );
}

function tokenRecord(data) {
  if (typeof data.access_token !== "string" || !data.access_token)
    throw new AdsError(
      "A plataforma não retornou uma autorização válida.",
      502,
    );
  return {
    access: data.access_token,
    refresh: data.refresh_token || null,
    expires: data.expires_in > 0 ? Date.now() + data.expires_in * 1000 : null,
  };
}
function pinterestAuth(env, fields) {
  const options = form(fields);
  options.headers = {
    Authorization:
      "Basic " +
      Buffer.from(
        env.PINTEREST_ADS_APP_ID + ":" + env.PINTEREST_ADS_APP_SECRET,
      ).toString("base64"),
  };
  return request(pinterest + "/oauth/token", options);
}
export async function exchange(provider, env, redirect, code) {
  if (provider === "google")
    return tokenRecord(
      await request(
        "https://oauth2.googleapis.com/token",
        form({
          client_id: env.GOOGLE_ADS_CLIENT_ID,
          client_secret: env.GOOGLE_ADS_CLIENT_SECRET,
          redirect_uri: redirect,
          grant_type: "authorization_code",
          code,
        }),
      ),
    );
  if (provider === "pinterest")
    return tokenRecord(
      await pinterestAuth(env, {
        grant_type: "authorization_code",
        code,
        redirect_uri: redirect,
      }),
    );
  if (provider === "tiktok")
    return tokenRecord(
      (
        await request(
          tiktok + "/oauth2/access_token/",
          json({
            app_id: env.TIKTOK_ADS_APP_ID,
            secret: env.TIKTOK_ADS_APP_SECRET,
            auth_code: code,
          }),
        )
      ).data,
    );
  const common = {
    client_id: env.META_ADS_APP_ID,
    client_secret: env.META_ADS_APP_SECRET,
  };
  const short = await request(
    graph + "/oauth/access_token",
    {},
    { ...common, redirect_uri: redirect, code },
  );
  return tokenRecord(
    await request(
      graph + "/oauth/access_token",
      {},
      {
        ...common,
        grant_type: "fb_exchange_token",
        fb_exchange_token: short.access_token,
      },
    ),
  );
}
export async function renew(provider, env, token) {
  if (!token.refresh || !["google", "pinterest"].includes(provider))
    throw new AdsError("A autorização expirou. Reconecte a plataforma.", 409);
  const fields = { grant_type: "refresh_token", refresh_token: token.refresh };
  const result =
    provider === "pinterest"
      ? await pinterestAuth(env, fields)
      : await request(
          "https://oauth2.googleapis.com/token",
          form({
            ...fields,
            client_id: env.GOOGLE_ADS_CLIENT_ID,
            client_secret: env.GOOGLE_ADS_CLIENT_SECRET,
          }),
        );
  return {
    ...tokenRecord(result),
    refresh: result.refresh_token || token.refresh,
  };
}

async function pages(read) {
  const all = [],
    seen = new Set();
  let cursor;
  do {
    const page = await read(cursor);
    if (!Array.isArray(page.items))
      throw new AdsError("A plataforma retornou uma lista inválida.", 502);
    all.push(...page.items);
    cursor = page.next;
    if (cursor && seen.has(cursor))
      throw new AdsError("Falha na paginação da plataforma.", 502);
    seen.add(cursor);
  } while (cursor);
  return all;
}
function metaList(path, token, params) {
  return pages(async (after) => {
    const r = await request(
      graph + path,
      { headers: bearer(token) },
      { ...params, limit: "100", ...(after && { after }) },
    );
    return {
      items: r.data,
      next: r.paging?.next ? r.paging.cursors?.after : null,
    };
  });
}
function pinList(path, token) {
  return pages(async (bookmark) => {
    const r = await request(
      pinterest + path,
      { headers: bearer(token) },
      { page_size: "100", ...(bookmark && { bookmark }) },
    );
    return { items: r.items, next: r.bookmark };
  });
}
function tikList(path, token, params) {
  return pages(async (page = 1) => {
    const { data } = await request(
      tiktok + path,
      { headers: { "Access-Token": token } },
      { ...params, page, page_size: "100" },
    );
    return {
      items: data.list,
      next: page < data.page_info?.total_page ? page + 1 : null,
    };
  });
}
function googleHeaders(token, env, manager) {
  return {
    ...bearer(token),
    "developer-token": env.GOOGLE_ADS_DEVELOPER_TOKEN,
    ...(manager && { "login-customer-id": manager }),
  };
}
function gaql(customer, manager, token, env, query) {
  return pages(async (pageToken) => {
    const options = json({ query, ...(pageToken && { pageToken }) });
    Object.assign(options.headers, googleHeaders(token, env, manager));
    const r = await request(
      google + "/customers/" + id(customer) + "/googleAds:search",
      options,
    );
    return { items: r.results || [], next: r.nextPageToken };
  });
}
const account = (id, name, currency, zone, manager) => ({
  id: String(id),
  name: name || String(id),
  currency: currency || null,
  zone: zone || null,
  ...(manager && { manager }),
});

export async function discover(provider, token, env) {
  if (provider === "meta")
    return (
      await metaList("/me/adaccounts", token, {
        fields: "id,name,currency,timezone_name",
      })
    ).map((a) => account(a.id, a.name, a.currency, a.timezone_name));
  if (provider === "pinterest")
    return (await pinList("/ad_accounts", token)).map((a) =>
      account(a.id, a.name, a.currency, a.reporting_timezone),
    );
  if (provider === "chatgpt") {
    const a = await request(openai + "/ad_account", { headers: bearer(token) });
    if (!a.id) throw new AdsError("Chave de anunciante inválida.", 403);
    return [
      account(a.id, a.account_name || a.name, a.currency_code, a.timezone),
    ];
  }
  if (provider === "tiktok") {
    const r = await request(
      tiktok + "/oauth2/advertiser/get/",
      { headers: { "Access-Token": token } },
      { app_id: env.TIKTOK_ADS_APP_ID, secret: env.TIKTOK_ADS_APP_SECRET },
    );
    const ids = r.data.list.map((a) => String(a.advertiser_id)),
      out = [];
    for (let i = 0; i < ids.length; i += 50) {
      const info = await request(
        tiktok + "/advertiser/info/",
        { headers: { "Access-Token": token } },
        {
          advertiser_ids: JSON.stringify(ids.slice(i, i + 50)),
          fields: JSON.stringify([
            "advertiser_id",
            "name",
            "currency",
            "timezone",
          ]),
        },
      );
      out.push(
        ...info.data.list.map((a) =>
          account(a.advertiser_id, a.name, a.currency, a.timezone),
        ),
      );
    }
    return out;
  }
  const r = await request(google + "/customers:listAccessibleCustomers", {
    headers: googleHeaders(token, env),
  });
  const result = new Map();
  for (const resource of r.resourceNames || []) {
    const root = resource.split("/").pop();
    const children = await gaql(
      root,
      root,
      token,
      env,
      "SELECT customer_client.id, customer_client.descriptive_name, customer_client.manager, customer_client.currency_code, customer_client.time_zone, customer_client.status FROM customer_client WHERE customer_client.status = 'ENABLED'",
    );
    for (const { customerClient: c } of children)
      if (!c.manager && (!result.has(c.id) || c.id === root))
        result.set(
          c.id,
          account(
            c.id,
            c.descriptiveName,
            c.currencyCode,
            c.timeZone,
            c.id === root ? null : root,
          ),
        );
  }
  return [...result.values()];
}

const campaign = (id, name, status) => ({
  id: String(id),
  name: name || String(id),
  status,
});
export async function inventory(p, token, a, env) {
  if (p === "meta")
    return (
      await metaList("/" + id(a.id) + "/campaigns", token, {
        fields: "id,name,status",
      })
    ).map((c) => campaign(c.id, c.name, c.status));
  if (p === "google")
    return (
      await gaql(
        a.id,
        a.manager,
        token,
        env,
        "SELECT campaign.id, campaign.name, campaign.status FROM campaign WHERE campaign.status != 'REMOVED'",
      )
    ).map(({ campaign: c }) => campaign(c.id, c.name, c.status));
  if (p === "tiktok")
    return (
      await tikList("/campaign/get/", token, { advertiser_id: a.id })
    ).map((c) => campaign(c.campaign_id, c.campaign_name, c.operation_status));
  if (p === "pinterest")
    return (
      await pinList("/ad_accounts/" + id(a.id) + "/campaigns", token)
    ).map((c) => campaign(c.id, c.name, c.status));
  const rows = await pages(async (after) => {
    const r = await request(
      openai + "/campaigns",
      { headers: bearer(token) },
      { limit: "100", ...(after && { after }) },
    );
    return { items: r.data, next: r.has_more ? r.last_id : null };
  });
  return rows.map((c) => campaign(c.id, c.name, c.status));
}

export const states = {
  meta: ["PAUSED", "ACTIVE"],
  google: ["PAUSED", "ENABLED"],
  tiktok: ["DISABLE", "ENABLE"],
  pinterest: ["PAUSED", "ACTIVE"],
  chatgpt: ["paused", "active"],
};
export async function setCampaignStatus(p, token, a, cid, status, env) {
  if (!states[p]?.includes(status)) throw new AdsError("Status inválido.");
  let url, options;
  if (p === "meta") {
    url = graph + "/" + id(cid);
    options = form({ status });
    options.headers = bearer(token);
  }
  if (p === "google") {
    url = google + "/customers/" + id(a.id) + "/campaigns:mutate";
    options = json({
      operations: [
        {
          updateMask: "status",
          update: {
            resourceName: "customers/" + a.id + "/campaigns/" + cid,
            status,
          },
        },
      ],
    });
    Object.assign(options.headers, googleHeaders(token, env, a.manager));
  }
  if (p === "tiktok") {
    url = tiktok + "/campaign/status/update/";
    options = json({
      advertiser_id: a.id,
      campaign_ids: [cid],
      operation_status: status,
    });
    options.headers["Access-Token"] = token;
  }
  if (p === "pinterest") {
    url = pinterest + "/ad_accounts/" + id(a.id) + "/campaigns";
    options = json([{ id: cid, ad_account_id: a.id, status }]);
    options.method = "PATCH";
    Object.assign(options.headers, bearer(token));
  }
  if (p === "chatgpt") {
    url =
      openai +
      "/campaigns/" +
      id(cid) +
      "/" +
      (status === "active" ? "activate" : "pause");
    options = { method: "POST", headers: bearer(token) };
  }
  const result = await request(url, options);
  if (p === "pinterest" && result.items?.some((i) => i.exceptions?.length))
    throw new AdsError("O Pinterest recusou a alteração.", 409);
}

function amountRow(cid, value, divisor = 1) {
  if (cid == null || value == null || !Number.isFinite(Number(value)))
    throw new AdsError("Relatório de gastos incompleto.", 502);
  return { id: String(cid), amount: Number(value) / divisor };
}
export async function campaignSpend(p, token, a, env, period, campaigns) {
  const { start, end } = period;
  if (p === "meta")
    return (
      await metaList("/" + id(a.id) + "/insights", token, {
        fields: "campaign_id,spend",
        level: "campaign",
        time_range: JSON.stringify({ since: start, until: end }),
      })
    ).map((r) => amountRow(r.campaign_id, r.spend));
  if (p === "google")
    return (
      await gaql(
        a.id,
        a.manager,
        token,
        env,
        "SELECT campaign.id, metrics.cost_micros FROM campaign WHERE segments.date BETWEEN '" +
          start +
          "' AND '" +
          end +
          "'",
      )
    ).map((r) => amountRow(r.campaign.id, r.metrics?.costMicros ?? 0, 1e6));
  if (p === "chatgpt") {
    const reports = await pages(async (after) => {
      const q = new URLSearchParams({
        aggregation_level: "campaign",
        time_granularity: "none",
        "time_ranges[]": JSON.stringify({
          type: "date_range",
          since: start,
          until: end,
          timezone: a.zone || "UTC",
        }),
        ...(after && { after }),
      });
      for (const name of ["campaign_id", "spend"]) q.append("fields[]", name);
      const r = await request(
        openai + "/ad_account/insights",
        { headers: bearer(token) },
        q,
      );
      return { items: r.data, next: r.has_more ? r.last_id : null };
    });
    return reports.map((r) => amountRow(r.campaign_id, r.spend));
  }
  const out = [];
  if (p === "pinterest") {
    if (
      Date.parse(start) <
      Date.parse(new Date().toISOString().slice(0, 10)) - 89 * 86400000
    )
      throw new AdsError(
        "O Pinterest disponibiliza até 90 dias neste relatório.",
      );
    for (let i = 0; i < campaigns.length; i += 100) {
      const r = await request(
        pinterest + "/ad_accounts/" + id(a.id) + "/campaigns/analytics",
        { headers: bearer(token) },
        {
          start_date: start,
          end_date: end,
          campaign_ids: campaigns
            .slice(i, i + 100)
            .map((c) => c.id)
            .join(","),
          columns: "CAMPAIGN_ID,SPEND_IN_MICRO_DOLLAR",
          granularity: "TOTAL",
        },
      );
      for (const line of r)
        out.push(amountRow(line.CAMPAIGN_ID, line.SPEND_IN_MICRO_DOLLAR, 1e6));
    }
    return out;
  }
  const iso = (t) => new Date(t).toISOString().slice(0, 10);
  for (let t = Date.parse(start); t <= Date.parse(end); t += 30 * 86400000) {
    const r = await tikList("/report/integrated/get/", token, {
      advertiser_id: a.id,
      report_type: "BASIC",
      data_level: "AUCTION_CAMPAIGN",
      dimensions: '["campaign_id"]',
      metrics: '["spend"]',
      start_date: iso(t),
      end_date: iso(Math.min(t + 29 * 86400000, Date.parse(end))),
    });
    for (const line of r)
      out.push(amountRow(line.dimensions.campaign_id, line.metrics.spend));
  }
  return out;
}
