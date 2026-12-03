import { useRef, useState } from "react";
import { supabase } from "../lib/supabase";

export function SourceRefresh({ ads, connections, reload, loading }) {
  const running = useRef(false);
  const [progress,setProgress] = useState(null);
  const [reports,setReports] = useState({});
  const area = ads ? "ads" : "finance";
  async function refresh() {
    if (running.current) return;
    running.current = true;
    setProgress({area,text:"Consultando fontes…"});
    const messages = [];
    try {
      const {data,error} = await supabase.auth.getSession();
      if (error || !data.session) throw new Error("Entre novamente para atualizar.");
      const sources = connections.filter(c => ["cakto","asaas"].includes(c.provider) || (!ads && c.provider === "pluggy"));
      for (const c of sources) {
        setProgress({area,text:"Consultando "+c.display_name+"…"});
        try {
          const bank = c.provider === "pluggy";
          const response = await fetch(bank ? "/api/pluggy/sync" : "/api/finance/"+c.provider+"/sync", {
            method:"POST",
            headers:{Authorization:"Bearer "+data.session.access_token,"Content-Type":"application/json"},
            ...(bank && {body:JSON.stringify({itemId:c.external_item_id,label:c.display_name})})
          });
          const result = await response.json().catch(()=>({}));
          if (!response.ok) {
            messages.push(c.display_name+" · "+(result.error || "Falha na consulta."));
          } else {
            const sourceDate = bank && result.sourceUpdatedAt ? new Date(result.sourceUpdatedAt) : null;
            const when = sourceDate && Number.isFinite(sourceDate.getTime()) ? " Atualização informada pela Pluggy em "+sourceDate.toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo"})+" (São Paulo)." : "";
            messages.push(c.display_name+" · importado."+when);
          }
        } catch { messages.push(c.display_name+" · falha de conexão."); }
      }
      if (!await reload()) messages.push("Falha ao reler os dados do painel.");
      if (ads) { window.dispatchEvent(new Event("ads:refresh")); messages.push("Consulta às contas de anúncio solicitada."); }
      if (!sources.length) messages.push(ads?"Nenhum gateway de vendas conectado.":"Nenhuma conexão financeira cadastrada.");
      else if (!ads && sources.some(c=>c.provider==="pluggy")) messages.push("O Meu Pluggy atualiza os dados de origem a cada 24 horas.");
    } catch (error) { messages.push(error.message || "Tente atualizar novamente."); }
    finally {
      setReports(previous => ({...previous,[area]:messages.join(" ")}));
      running.current = false;
      setProgress(null);
    }
  }
  return <div className="source-refresh">
    <span role="status">{progress?.area===area ? progress.text : reports[area]}</span>
    <button type="button" className="secondary" disabled={loading || !!progress} onClick={refresh}>
      {progress?.area===area ? "Atualizando…" : "Atualizar"}
    </button>
  </div>;
}
