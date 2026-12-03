import {useEffect,useState} from "react";
import {supabase} from "../lib/supabase";

const date = value => value ? value.slice(0,10).split("-").reverse().join("/") : "Não informado";
function money(value,currency="BRL") {
  return Number.isFinite(value) && /^[A-Z]{3}$/.test(currency)
    ? value.toLocaleString("pt-BR",{style:"currency",currency}) : "Não informado";
}
const reviewTabs = {pending:"Para revisar",confirmed:"Confirmadas",dismissed:"Ignoradas"};

function Contracts({banks,reports}) {
  return <section className="panel section-panel"><h2>Contratos de financiamento e empréstimo</h2>
    {banks.map(bank=>{
      const report = reports.find(r=>r.connection_id===bank.id);
      return <div key={bank.id} className="commitment-bank"><h3>{bank.display_name}</h3>
        {!report ? <p>Use Atualizar para consultar os contratos.</p> : <>
          {report.loan_status!=="ok" && <p>{report.loan_status==="unavailable" ? "Consulta indisponível nesta conexão." : "Falha ao consultar os contratos. Tente atualizar novamente."}
            {report.contracts_as_of && " Última consulta concluída em "+date(report.contracts_as_of)+"."}</p>}
          {report.loan_status==="ok" && !report.contracts.length && <p>O banco não enviou contratos nesta consulta.</p>}
          {report.contracts.map(c=><details key={c.id} className="bank-series"><summary><strong>{c.name}</strong><span>Saldo devedor · {money(c.outstanding,c.currency)}</span></summary>
            <dl className="contract-facts">{[
              ["Valor contratado",money(c.amount,c.currency)],["Início",date(c.start)],["Vencimento do contrato",date(c.due)],
              ["Parcelas pagas",c.paid],["Parcelas a vencer",c.remaining],["Parcelas em atraso",c.overdue],
              ["Custo efetivo total anual",Number.isFinite(c.cet) ? c.cet.toLocaleString("pt-BR",{style:"percent",maximumFractionDigits:2}):null]
            ].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value ?? "Não informado"}</dd></div>)}</dl>
            <h4>Pagamentos informados</h4>
            {c.payments.length===0 && <p>O banco ainda não detalhou as parcelas pagas.</p>}
            {c.payments.map((p,i)=><div key={i} className="due-row"><span>{date(p.date)}</span><strong>{money(p.amount,p.currency || c.currency)}</strong></div>)}
            {c.scheduled.length>0 && <><h4>Parcelas não regulares previstas no contrato</h4>{c.scheduled.map((p,i)=><div key={i} className="due-row"><span>{date(p.date)}</span><strong>{money(p.amount,p.currency || c.currency)}</strong></div>)}</>}
          </details>)}</>}
      </div>;
    })}
  </section>;
}

export function BankCommitments({connections,userId}) {
  const banks = connections.filter(c=>c.provider==="pluggy");
  const revision = banks.map(c=>c.id+":"+c.last_synced_at).join("|");
  const [attempt,setAttempt] = useState(0);
  const [data,setData] = useState(null);
  const [error,setError] = useState(false);
  const [tab,setTab] = useState("pending");
  const [saving,setSaving] = useState("");
  const [notice,setNotice] = useState("");
  useEffect(()=>{
    const controller = new AbortController();
    async function read(){
      setError(false);
      try {
        const reportRequest = supabase.from("bank_expense_reports").select("connection_id,contracts,contracts_as_of,loan_status,recurring_status,checked_at").eq("user_id",userId).abortSignal(controller.signal);
        async function readCandidates(){
          const rows=[];
          for(let offset=0;;offset+=200){
            const {data:page,error} = await supabase.from("subscription_candidates")
              .select("connection_id,candidate_key,evidence,decision,current_match,last_seen").eq("user_id",userId)
              .order("connection_id").order("candidate_key").range(offset,offset+199).abortSignal(controller.signal);
            if(error) throw error;
            rows.push(...page);
            if(page.length<200) return rows;
          }
        }
        const [reports,rows]=await Promise.all([reportRequest,readCandidates()]);
        if(reports.error) throw reports.error;
        if(!controller.signal.aborted) setData({reports:reports.data,rows});
      } catch { if(!controller.signal.aborted) setError(true); }
    }
    read();
    return ()=>controller.abort();
  },[userId,revision,attempt]);
  async function decide(row,decision){
    setSaving(row.candidate_key);setNotice("");
    try {
      const {error} = await supabase.from("subscription_candidates").update({decision}).eq("user_id",userId)
        .eq("connection_id",row.connection_id).eq("candidate_key",row.candidate_key).select("decision").single();
      if(error) throw error;
      setData(current=>({...current,rows:current.rows.map(r=>r.connection_id===row.connection_id && r.candidate_key===row.candidate_key ? {...r,decision} : r)}));
      setNotice(decision==="confirmed"?"Assinatura confirmada.":decision==="dismissed"?"Sugestão ignorada.":"A cobrança voltou para revisão.");
    } catch {setNotice("Não foi possível salvar sua escolha. Tente novamente.");}
    finally {setSaving("");}
  }
  if(!banks.length) return null;
  if(error) return <section className="panel" role="alert">Não foi possível ler contratos e assinaturas. <button className="secondary" onClick={()=>setAttempt(a=>a+1)}>Tentar novamente</button></section>;
  if(!data) return <p role="status">Consultando contratos e assinaturas…</p>;
  const names=new Map(banks.map(b=>[b.id,b.display_name]));
  const rows=data.rows.filter(r=>names.has(r.connection_id) && (r.current_match || r.decision!=="pending"));
  const visible=rows.filter(r=>r.decision===tab).sort((a,b)=>b.evidence.last.localeCompare(a.evidence.last));
  return <>
    <Contracts banks={banks} reports={data.reports}/>
    <section className="panel section-panel"><h2>Revisão de assinaturas</h2>
      <p>Confira as cobranças reconhecidas pela Pluggy ou pelo histórico do banco.</p>
      <div className="review-tabs" role="group" aria-label="Situação da assinatura">
        {Object.entries(reviewTabs).map(([id,label])=><button key={id} className={tab===id?"primary":"secondary"} aria-pressed={tab===id} onClick={()=>{setTab(id);setNotice("");}}>{label} ({rows.filter(r=>r.decision===id).length})</button>)}
      </div>
      {notice && <p role="status">{notice}</p>}
      {visible.length===0 && <p>{tab==="pending"?"Nenhuma cobrança aguardando revisão.":tab==="confirmed"?"Você ainda não confirmou assinaturas.":"Nenhuma sugestão ignorada."}</p>}
      {visible.map(row=>{
        const e=row.evidence;
        return <details key={row.connection_id+row.candidate_key} className="bank-series"><summary>
          <span><strong>{e.name}</strong><small>{names.get(row.connection_id)} · {e.count} cobrança(s) · última em {date(e.last)}</small></span>
          <span>{money(e.average)} em média</span></summary>
          <p>{e.source==="pluggy" ? "Identificada na análise de recorrências da Pluggy." : "Sugerida pelo histórico do extrato."}{e.cadence && " Frequência observada: "+e.cadence+"."}{!row.current_match && " Sem ocorrência identificada na consulta mais recente."}</p>
          <div className="review-tabs">{tab==="pending" ? <>
            <button disabled={!!saving} className="primary" onClick={()=>decide(row,"confirmed")}>Confirmar assinatura</button>
            <button disabled={!!saving} className="secondary" onClick={()=>decide(row,"dismissed")}>Ignorar sugestão</button></> :
            <button disabled={!!saving} className="secondary" onClick={()=>decide(row,"pending")}>Desfazer decisão</button>}</div>
          {e.charges.map((charge,i)=><div className="due-row" key={i}><span>{date(charge.date)}</span><strong>{money(charge.amount)}</strong></div>)}
        </details>;
      })}
      {banks.some(b=>!data.reports.some(r=>r.connection_id===b.id)) && <p>Use Atualizar para analisar as conexões novas.</p>}
      {data.reports.filter(r=>names.has(r.connection_id) && r.recurring_status!=="ok").map(r=><p key={r.connection_id}>{names.get(r.connection_id)} · análise da Pluggy indisponível nesta consulta. As sugestões do histórico continuam disponíveis.</p>)}
    </section>
  </>;
}
