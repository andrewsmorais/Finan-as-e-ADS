import {useState} from "react";
import {supabase} from "../lib/supabase";

const providers = [
  {id:"cakto",name:"Cakto",keys:"CAKTO_CLIENT_ID e CAKTO_CLIENT_SECRET",webhook:"CAKTO_WEBHOOK_SECRET",guide:"https://docs.cakto.com.br/authentication",scope:"Use a permissão de leitura de saldo (read payments)."},
  {id:"asaas",name:"Asaas",keys:"ASAAS_API_KEY",webhook:"ASAAS_WEBHOOK_TOKEN",guide:"https://docs.asaas.com/docs/chaves-de-api",scope:"Use uma chave de produção com leitura de saldo."}
];

function Gateway({provider,connected,refresh}) {
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState("");
  async function sync() {
    setBusy(true);
    setMessage("");
    try {
      const {data} = await supabase.auth.getSession();
      if (!data.session) throw new Error("Entre novamente no aplicativo.");
      const response = await fetch("/api/finance/"+provider.id+"/sync",{method:"POST",headers:{Authorization:"Bearer "+data.session.access_token}});
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      await refresh();
      setMessage("Saldo atualizado.");
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }
  const path = "/api/finance/"+provider.id+"/webhook";
  return <details className="bank-series"><summary><strong>{provider.name}</strong> · {connected ? "Conectada" : "Configurar"}</summary>
    <p>No ambiente Production da Vercel, cadastre {provider.keys}. {provider.scope} Publique novamente e clique no botão abaixo.</p>
    <p><a href={provider.guide} target="_blank" rel="noreferrer">Abrir instruções de {provider.name}</a></p>
    <button className="primary" onClick={sync} disabled={busy}>{busy ? "Consultando…" : connected ? "Atualizar saldo" : "Conectar "+provider.name}</button>
    <h3>Webhook de pagamentos</h3>
    <p>Cadastre {provider.webhook} na Vercel com o segredo do webhook de {provider.name}. Use este endereço na plataforma para atualizar o saldo quando chegar um evento.</p>
    <input aria-label={"URL do webhook "+provider.name} readOnly value={typeof window === "undefined" ? path : window.location.origin+path} onFocus={e => e.target.select()} />
    {message && <p role="status">{message}</p>}
  </details>;
}

export function GatewayConnections({connections,refresh}) {
  return <section className="panel section-panel"><h2>Conectar plataformas de pagamento</h2>
    {providers.map(p => <Gateway key={p.id} provider={p} connected={connections.some(c => c.provider===p.id)} refresh={refresh}/>)}
  </section>;
}
