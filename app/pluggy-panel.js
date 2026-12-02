import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";

export function PluggyPanel({ connections, refresh }) {
  const [itemId, setItemId] = useState("");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [access, setAccess] = useState("loading");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    async function checkAccess() {
      try {
        const { data, error } = await supabase.auth.getUser();
        if (error || !data.user) throw new Error();
        if (active) setAccess(data.user.app_metadata?.pluggy_owner === true ? "owner" : "restricted");
      } catch {
        if (active) setAccess("error");
      }
    }
    checkAccess();
    return () => { active = false; };
  }, [attempt]);

  async function sync(id, name, isNew) {
    setBusy(true);
    setMessage("Consultando contas e lançamentos…");
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session) throw new Error("Entre novamente no aplicativo.");
      const response = await fetch("/api/pluggy/sync", {
        method: "POST",
        headers: { Authorization: "Bearer " + data.session.access_token, "Content-Type": "application/json" },
        body: JSON.stringify({ itemId: id.trim(), label: name.trim() })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      if (isNew) { setItemId(""); setLabel(""); }
      await refresh();
      setMessage("Sincronização concluída. Contas: " + result.accounts + ". Lançamentos consultados: " + result.transactions + ".");
    } catch (error) {
      setMessage(error instanceof SyntaxError ? "A consulta foi interrompida. Tente novamente." : error.message);
    } finally {
      setBusy(false);
    }
  }

  if (access !== "owner") return <section className="panel section-panel">
    <h2>Conexões Pluggy</h2>
    <p role="status">{access === "loading" ? "Verificando acesso…" : access === "restricted"
      ? "A importação está disponível na conta do titular. Confira o e-mail em Minha conta."
      : "Não foi possível verificar seu acesso."}</p>
    {access !== "loading" && <button className="secondary" onClick={() => {
      setAccess("loading");
      setAttempt(current => current + 1);
    }}>Verificar novamente</button>}
  </section>;

  return <section className="panel section-panel">
    <h2>Conexões Pluggy</h2>
    {connections.map(connection => <div className="account-row" key={connection.id}>
      <div><strong>{connection.display_name}</strong><small>{connection.last_synced_at ? "Importada em " + new Date(connection.last_synced_at).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }) : "Aguardando importação"}</small></div>
      <button className="secondary" disabled={busy} onClick={() => sync(connection.external_item_id, connection.display_name, false)}>Sincronizar</button>
    </div>)}
    <p>Na demo da Pluggy, selecione um banco e copie o Item ID acima de MeuPluggy.</p>
    <form className="expense-form" onSubmit={event => { event.preventDefault(); sync(itemId, label, true); }}>
      <label>Item ID<input required autoComplete="off" maxLength={36} value={itemId} onChange={event => setItemId(event.target.value)} /></label>
      <label>Nome da conexão (opcional)<input maxLength={80} placeholder="Ex.: Nubank" value={label} onChange={event => setLabel(event.target.value)} /></label>
      <button className="primary" disabled={busy}>Importar conexão</button>
    </form>
    {message && <p role="status">{message}</p>}
  </section>;
}
