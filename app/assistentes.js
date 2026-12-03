"use client";
import { useEffect, useState } from "react";
import { panelRequest } from "../lib/panel-request";
const labels = {
  "finance:read": "Finanças · saldo total em reais e quantidade de contas",
  "ads:read":
    "ADS · plataformas conectadas e quantidade de contas selecionadas",
};
const call = (action, body) => panelRequest("assistentes/" + action, body);
export function Assistentes({ authorize }) {
  const [request] = useState(() =>
    Object.fromEntries(new URLSearchParams(location.search)),
  );
  const [pending, setPending] = useState(true),
    [grant, setGrant] = useState(null),
    [allowed, setAllowed] = useState([]),
    [items, setItems] = useState(null),
    [message, setMessage] = useState("");
  const address = location.origin + "/api/mcp";
  useEffect(() => {
    let active = true;
    (authorize ? call("inspect", request) : call("list"))
      .then((data) => {
        if (!active) return;
        if (authorize) {
          setGrant(data);
          setAllowed(data.scopes);
        } else setItems(data);
      })
      .catch((e) => active && setMessage(e.message))
      .finally(() => active && setPending(false));
    return () => {
      active = false;
    };
  }, [authorize, request]);
  async function act(fn) {
    setPending(true);
    setMessage("");
    try {
      await fn();
    } catch (e) {
      setMessage(e.message);
    } finally {
      setPending(false);
    }
  }
  function finish(action) {
    act(async () => {
      const data = await call(action, { ...request, allowed });
      location.assign(data.url);
    });
  }
  return (
    <main className="assistant-page">
      <a href="/">← Voltar ao painel</a>
      <section className="panel">
        <h1>
          {authorize ? "Autorizar assistente" : "Conexões com assistentes"}
        </h1>
        {authorize ? (
          <>
            {grant && (
              <>
                <h2>{grant.name}</h2>
                <p>
                  Escolha os resumos que esse assistente poderá consultar
                  enquanto a conexão estiver ativa.
                </p>
                {grant.scopes.map((s) => (
                  <label key={s}>
                    <input
                      type="checkbox"
                      checked={allowed.includes(s)}
                      onChange={(e) =>
                        setAllowed(
                          e.target.checked
                            ? [...allowed, s]
                            : allowed.filter((x) => x !== s),
                        )
                      }
                    />
                    {labels[s]}
                  </label>
                ))}
                <div>
                  <button
                    className="secondary"
                    disabled={pending}
                    onClick={() => finish("deny")}
                  >
                    Recusar
                  </button>{" "}
                  <button
                    className="primary"
                    disabled={pending || !allowed.length}
                    onClick={() => finish("approve")}
                  >
                    Autorizar consulta
                  </button>
                </div>
              </>
            )}
          </>
        ) : (
          <>
            <p>
              No Codex, abra <b>Plugins → Adicionar → Adicionar servidor MCP</b>{" "}
              e escolha HTTP. No ChatGPT ou Claude, adicione um conector
              personalizado com OAuth e registro automático.
            </p>
            <label>
              Endereço do servidor MCP
              <input
                value={address}
                readOnly
                onFocus={(e) => e.target.select()}
              />
            </label>
            <button
              className="secondary"
              onClick={() =>
                act(async () => {
                  await navigator.clipboard.writeText(address);
                  setMessage("Endereço copiado.");
                })
              }
            >
              Copiar endereço
            </button>
            <h2>Assistentes autorizados</h2>
            {items?.length === 0 && <p>Nenhum assistente autorizado.</p>}
            {items?.map((item) => (
              <article key={item.id}>
                <strong>{item.client_name}</strong>
                <p>{item.scopes.map((s) => labels[s]).join(" · ")}</p>
                <button
                  className="secondary"
                  disabled={pending}
                  onClick={() =>
                    act(async () => {
                      await call("revoke", { id: item.id });
                      setItems(items.filter((g) => g.id !== item.id));
                      setMessage("Acesso revogado.");
                    })
                  }
                >
                  Revogar acesso
                </button>
              </article>
            ))}
          </>
        )}
        <p role="status">{pending ? "Aguarde…" : message}</p>
      </section>
    </main>
  );
}
