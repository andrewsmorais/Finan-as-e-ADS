"use client";
import { useEffect, useState } from "react";
import { adProviders, trackingLink } from "../lib/ads-platforms.mjs";
import { panelRequest } from "../lib/panel-request";
const api = (p, a, b) => panelRequest("ads/" + p + "/" + a, b);
export function useAdsConnections(userId) {
  const [status, setStatus] = useState(null),
    [error, setError] = useState(""),
    [version, setVersion] = useState(0);
  const refresh = () => setVersion((n) => n + 1);
  useEffect(() => {
    window.addEventListener("ads:refresh", refresh);
    return () => window.removeEventListener("ads:refresh", refresh);
  }, []);
  useEffect(() => {
    let active = true;
    api("all", "status")
      .then((v) => {
        if (active) {
          setStatus(v);
          setError("");
        }
      })
      .catch((e) => {
        if (active) {
          setStatus(null);
          setError(e.message);
        }
      });
    return () => {
      active = false;
    };
  }, [version, userId]);
  return { status, error, refresh };
}
export function useReports(status, period, filter, invalid) {
  const [reports, setReports] = useState([]),
    [loadedKey, setLoadedKey] = useState(null);
  const accounts = Object.entries(status || {}).flatMap(([p, { grant: g }]) =>
    (g?.accounts || [])
      .filter((a) => g.selected.includes(a.id))
      .map((a) => ({ p, a, g, key: p + ":" + a.id })),
  );
  const requested = accounts.filter((a) => !filter || a.key === filter);
  const key = JSON.stringify([
    period.start,
    period.end,
    filter,
    requested.map((x) => [x.key, x.g.generation]),
  ]);
  useEffect(() => {
    let active = true;
    setLoadedKey(null);
    if (!invalid && status)
      Promise.all(
        requested.map(async (x) => {
          try {
            return {
              ...x,
              ...(await api(x.p, "list", {
                generation: x.g.generation,
                account: x.a.id,
                ...period,
              })),
            };
          } catch (e) {
            return { ...x, error: e.message, campaigns: [], spend: null };
          }
        }),
      ).then((v) => {
        if (active) {
          setReports(v);
          setLoadedKey(key);
        }
      });
    return () => {
      active = false;
    };
  }, [status, key, invalid]);
  const ready = loadedKey === key && !!status && !invalid;
  return { accounts, reports: ready ? reports : [], ready };
}
function Tracking() {
  const [p, setP] = useState("meta"),
    [dest, setDest] = useState(""),
    [message, setMessage] = useState("");
  let link = "";
  try {
    link = trackingLink(p, dest);
  } catch {}
  async function copy(v) {
    try {
      await navigator.clipboard.writeText(v);
      setMessage("Copiado.");
    } catch {
      setMessage("Selecione o texto e copie.");
    }
  }
  return (
    <section className="panel connection-form">
      <h2>Link de rastreamento</h2>
      <label>
        Plataforma
        <select
          value={p}
          onChange={(e) => {
            setP(e.target.value);
            setMessage("");
          }}
        >
          {Object.entries(adProviders).map(([k, v]) => (
            <option key={k} value={k}>
              {v.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Página de destino
        <input
          type="url"
          placeholder="https://seusite.com/oferta"
          value={dest}
          onChange={(e) => {
            setDest(e.target.value);
            setMessage("");
          }}
        />
      </label>
      <p>{adProviders[p].placement}</p>
      <label>
        Parâmetros de URL
        <textarea
          aria-label="Parâmetros de URL"
          readOnly
          value={adProviders[p].params}
        />
      </label>
      <button className="secondary" onClick={() => copy(adProviders[p].params)}>
        Copiar parâmetros
      </button>
      {link && (
        <>
          <label>
            Link completo
            <textarea aria-label="Link completo" readOnly value={link} />
          </label>
          <button className="secondary" onClick={() => copy(link)}>
            Copiar link
          </button>
        </>
      )}
      {dest && !link && <p>Informe uma URL completa com https://.</p>}
      <small role="status">{message}</small>
    </section>
  );
}
function Provider({ p, item, refresh }) {
  const [open, setOpen] = useState(false),
    [manage, setManage] = useState(false),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const provider = adProviders[p],
    g = item?.grant;
  async function run(action, b = {}) {
    setBusy(true);
    setMessage("");
    try {
      const result = await api(p, action, { generation: g?.generation, ...b });
      if (result.url) {
        location.assign(result.url);
        return;
      }
      refresh();
      setMessage("Alteração salva.");
    } catch (e) {
      setMessage(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <article className="provider-row">
      <div className="provider-line">
        <div>
          <h3>{provider.name}</h3>
          <small>
            {!item
              ? "Verificando…"
              : g
                ? "Conectado · " + (g.manage ? "gestão autorizada" : "consulta")
                : "Não conectado"}
          </small>
        </div>
        <button
          className="secondary"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open
            ? "Fechar"
            : g
              ? "Gerenciar contas"
              : "Conectar " + provider.name}
        </button>
      </div>
      {open && (
        <div className="connection-form">
          {!item ? (
            <p>Aguardando configuração do servidor.</p>
          ) : (
            <>
              {item.missing.length > 0 && (
                <>
                  <p>{provider.setup}</p>
                  <a href={provider.portal} target="_blank" rel="noreferrer">
                    Abrir console de {provider.name} ↗
                  </a>
                  <p>Configure na Vercel e faça um novo deploy.</p>
                  {item.missing.map((s) => (
                    <code key={s}>{s}</code>
                  ))}
                </>
              )}
              {p !== "chatgpt" && (
                <label>
                  URL de retorno para cadastrar na plataforma
                  <input
                    readOnly
                    value={item.callback}
                    onFocus={(e) => e.target.select()}
                  />
                </label>
              )}
              <label>
                <input
                  type="checkbox"
                  checked={manage}
                  onChange={(e) => setManage(e.target.checked)}
                />{" "}
                Permitir pausar e reativar campanhas após confirmação
              </label>
              <button
                className="primary"
                disabled={busy || !!item.missing.length}
                onClick={() => run("start", { manage })}
              >
                {p === "chatgpt"
                  ? "Verificar chave de anúncios"
                  : "Autorizar em " + provider.name}
              </button>
              {g && (
                <>
                  <h4>Contas acompanhadas</h4>
                  {g.accounts.length === 0 && (
                    <p>Nenhuma conta disponível para esta autorização.</p>
                  )}
                  {g.accounts.map((a) => (
                    <label key={a.id}>
                      <input
                        type="checkbox"
                        disabled={busy}
                        checked={g.selected.includes(a.id)}
                        onChange={(e) =>
                          run("select", {
                            ids: e.target.checked
                              ? [...g.selected, a.id]
                              : g.selected.filter((id) => id !== a.id),
                          })
                        }
                      />{" "}
                      {a.name} · {a.id}
                    </label>
                  ))}
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() => run("disconnect")}
                  >
                    Desconectar do painel
                  </button>
                </>
              )}
            </>
          )}
        </div>
      )}
      <small role="status">{message}</small>
    </article>
  );
}
export function AdConnections({ connections }) {
  const result = new URLSearchParams(location.search).get("resultado");
  return (
    <div className="ads-overview-stack">
      <section className="panel">
        <h2>Plataformas de anúncio</h2>
        {result && (
          <p role="status">
            {result === "conectado"
              ? "Autorização concluída. Selecione as contas em Gerenciar contas."
              : "A autorização não foi concluída. Tente conectar novamente."}
          </p>
        )}
        {Object.keys(adProviders).map((p) => (
          <Provider
            key={p}
            p={p}
            item={connections.status?.[p]}
            refresh={connections.refresh}
          />
        ))}
      </section>
      <Tracking />
    </div>
  );
}
const off = {
  meta: "PAUSED",
  google: "PAUSED",
  pinterest: "PAUSED",
  tiktok: "DISABLE",
  chatgpt: "paused",
};
const on = {
  meta: "ACTIVE",
  google: "ENABLED",
  pinterest: "ACTIVE",
  tiktok: "ENABLE",
  chatgpt: "active",
};
function CampaignAccount({ r, refresh }) {
  const [preview, setPreview] = useState(null),
    [busy, setBusy] = useState(false),
    [msg, setMsg] = useState("");
  async function run(action, id) {
    setBusy(true);
    setMsg("");
    try {
      const v = await api(r.p, action, {
        generation: r.g.generation,
        account: r.a.id,
        campaign: id,
        confirmation: preview?.confirmation,
      });
      if (action === "preview") setPreview(v);
      else {
        setPreview(null);
        setMsg("Alteração enviada.");
        refresh();
      }
    } catch (e) {
      setPreview(null);
      setMsg(e.message);
    } finally {
      setBusy(false);
    }
  }
  const amounts = new Map();
  for (const line of r.spend || [])
    amounts.set(line.id, (amounts.get(line.id) || 0) + line.amount);
  return (
    <section className="panel">
      <h2>
        {adProviders[r.p].name} · {r.a.name}
      </h2>
      <small>
        {r.a.zone} · {r.a.currency}
      </small>
      {r.error ? (
        <p role="alert">{r.error}</p>
      ) : !r.campaigns.length ? (
        <p>Nenhuma campanha encontrada.</p>
      ) : (
        r.campaigns.map((c) => (
          <div className="provider-line" key={c.id}>
            <div>
              <strong>{c.name}</strong>
              <small>
                {c.status} ·{" "}
                {r.spend && r.a.currency
                  ? new Intl.NumberFormat("pt-BR", {
                      style: "currency",
                      currency: r.a.currency,
                    }).format(amounts.get(c.id) || 0)
                  : "Gasto indisponível"}
              </small>
            </div>
            {r.g.manage && [on[r.p], off[r.p]].includes(c.status) && (
              <button
                className="secondary"
                disabled={busy}
                onClick={() => run("preview", c.id)}
              >
                {c.status === off[r.p] ? "Reativar" : "Pausar"}
              </button>
            )}
          </div>
        ))
      )}
      {preview && (
        <div
          className="connection-form"
          role="group"
          aria-label="Confirmar alteração"
        >
          <strong>
            {preview.desired === off[r.p] ? "Pausar" : "Reativar"} a campanha{" "}
            {preview.name} na conta {r.a.name}?
          </strong>
          {preview.desired !== off[r.p] && (
            <p>A veiculação poderá voltar a gerar gastos.</p>
          )}
          <button
            className="primary"
            disabled={busy}
            onClick={() => run("apply", preview.campaign)}
          >
            Confirmar alteração
          </button>
          <button className="secondary" onClick={() => setPreview(null)}>
            Cancelar
          </button>
        </div>
      )}
      <small role="status">{msg}</small>
    </section>
  );
}
export function LiveCampaigns({ reports, ready, refresh, onConnect }) {
  return (
    <div className="ads-overview-stack">
      {!ready ? (
        <p>Consultando as contas…</p>
      ) : reports.length ? (
        reports.map((r) => (
          <CampaignAccount
            key={r.key + r.g.generation}
            r={r}
            refresh={refresh}
          />
        ))
      ) : (
        <section className="panel">
          <h2>Campanhas da sua conta</h2>
          <p>
            Conecte uma plataforma e selecione a conta de anúncios para
            consultar as campanhas existentes.
          </p>
          <button className="primary" onClick={onConnect}>
            Conectar plataforma
          </button>
        </section>
      )}
    </div>
  );
}
