import {useEffect,useMemo,useState} from "react";
import {supabase} from "../lib/supabase";
import {cashForecast,matchSuggestions,periodTotals} from "../lib/finance-ledger.mjs";

const currency=new Intl.NumberFormat("pt-BR",{style:"currency",currency:"BRL"});
const money=value=>currency.format(value);
const date=value=>value.slice(0,10).split("-").reverse().join("/");
const kinds={manual:"Lançamento manual",transfer:"Transferência entre contas próprias",invoice:"Pagamento de fatura"};

export function MatchReview({rows,accounts,entries,cards,matches,today,refresh}) {
  const suggestions=useMemo(()=>matchSuggestions({rows,accounts,entries,cards,matches,today}),[rows,accounts,entries,cards,matches,today]);
  const [limit,setLimit]=useState(15),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
  async function review(item,confirm) {
    setBusy(true);setMessage("");
    try {
      const {error}=await supabase.rpc("review_finance_match",{bank_row:item.row.id,match_kind:item.target.kind,match_target:item.target.id,confirm_match:confirm});
      if(error) throw error;
      const loaded=await refresh();
      setMessage(loaded ? (confirm?"Vínculo confirmado.":"Sugestão ignorada.") : "Escolha salva. Atualize a página para consultar os totais.");
    } catch {setMessage("Falha ao salvar. Atualize os dados antes de tentar novamente.");}
    finally {setBusy(false);}
  }
  return <section className="panel section-panel"><h2>Conferir lançamentos ({suggestions.length})</h2>
    <p>Compare as duas pontas de cada sugestão. Confirmar uma despesa manual em aberto também dá baixa nela.</p>
    {message && <p role="status">{message}</p>}
    {!suggestions.length && <p>Nenhum vínculo pendente no histórico importado.</p>}
    {suggestions.slice(0,limit).map(item=><div key={[item.row.id,item.target.kind,item.target.id].join("/")} className="bank-series">
      <strong>{kinds[item.target.kind]} · {money(Math.abs(item.row.amount))}</strong>
      <p>{date(item.row.occurred_at)} · {item.bank} · {item.row.description}</p>
      <p>{date(item.target.date)} · {[item.target.bank,item.target.name].filter(Boolean).join(" · ")}</p>
      <div className="review-tabs"><button className="primary" disabled={busy} onClick={()=>review(item,true)}>Confirmar vínculo</button>
      <button className="secondary" disabled={busy} onClick={()=>review(item,false)}>Ignorar</button></div>
    </div>)}
    {limit<suggestions.length && <button className="secondary" onClick={()=>setLimit(n=>n+15)}>Ver mais sugestões</button>}
  </section>;
}

export function Forecast({cash,planned,entries,recurring,cards,today}) {
  const max=new Date(today+"T12:00:00Z");max.setUTCFullYear(max.getUTCFullYear()+1);
  const last=max.toISOString().slice(0,10);
  const [until,setUntil]=useState(()=>new Date(Date.UTC(+today.slice(0,4),+today.slice(5,7),0)).toISOString().slice(0,10));
  const valid=until>=today && until<=last;
  const result=valid?cashForecast({cash,planned,entries,recurring,until}):null;
  const missing=cards.filter(c=>c.bill_due_on && c.bill_due_on<=until && c.bill_due_on>=today &&
    !(c.reported_bills||[]).some(b=>b.due===c.bill_due_on) && !entries.some(e=>e.invoice_account_id===c.account_id && e.due_date===c.bill_due_on));
  return <section className="panel section-panel"><div className="panel-head"><h2>Previsão de saldo</h2>
    <label>Projetar até <input type="date" min={today} max={last} value={until} onChange={e=>setUntil(e.target.value)}/></label></div>
    {result ? <><dl className="contract-facts">{[["Saldo disponível hoje",cash],["Entradas previstas",result.income],["Saídas previstas",result.expense],["Saldo projetado",result.balance]].map(([name,value])=><div key={name}><dt>{name}</dt><dd>{money(value)}</dd></div>)}</dl>
    <p>Inclui lançamentos manuais em aberto, faturas a vencer com valor informado e repetições cadastradas até {date(until)}.</p>
    {missing.length>0 && <p>Faturas ainda sem valor para a projeção: {missing.map(c=>c.name).join(", ")}.</p>}</> : <p>Escolha uma data entre hoje e {date(last)}.</p>}
  </section>;
}

export function MonthlyBudgets({userId,ledger,categories,connections,today}) {
  const [month,setMonth]=useState(today.slice(0,7)),[bank,setBank]=useState(""),[category,setCategory]=useState(""),[amount,setAmount]=useState("");
  const [budgets,setBudgets]=useState(null),[error,setError]=useState(false),[revision,setRevision]=useState(0),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
  const totals=useMemo(()=>periodTotals(ledger,month,bank),[ledger,month,bank]);
  const choices=useMemo(()=>[...new Set([...categories.filter(c=>c.kind==="expense").map(c=>c.name),...ledger.filter(e=>e.entry_type==="expense").map(e=>e.category),...(budgets || []).map(b=>b.category)])].sort((a,b)=>a.localeCompare(b,"pt-BR")),[ledger,budgets,categories]);
  useEffect(()=>{
    if(!month) return;
    const c=new AbortController();
    setBudgets(null);setError(false);
    async function read() {
      const {data,error}=await supabase.from("category_budgets").select("category,amount").eq("user_id",userId).eq("month_start",month+"-01").order("category").abortSignal(c.signal);
      if(c.signal.aborted) return;
      if(error) setError(true);else setBudgets(data);
    }
    read();return ()=>c.abort();
  },[userId,month,revision]);
  async function save(e) {
    e.preventDefault();setBusy(true);setMessage("");
    try {
      const {error}=await supabase.from("category_budgets").upsert({user_id:userId,month_start:month+"-01",category,amount:Number(amount)},{onConflict:"user_id,month_start,category"});
      if(error) throw error;
      setAmount("");setMessage("Limite salvo.");setRevision(n=>n+1);
    } catch {setMessage("Falha ao salvar o limite.");} finally {setBusy(false);}
  }
  return <section className="panel section-panel"><h2>Resumo e limites do mês</h2>
    <div className="review-tabs"><label>Mês <input type="month" required value={month} onChange={e=>{if(e.target.value) {setMonth(e.target.value);setMessage("");}}}/></label>
    <label>Banco <select value={bank} onChange={e=>setBank(e.target.value)}><option value="">Todos os bancos</option>{connections.map(c=><option key={c.id} value={c.id}>{c.display_name}</option>)}</select></label></div>
    <dl className="contract-facts">{[["Receitas",totals.income],["Despesas após estornos",totals.expense],["Resultado",totals.income-totals.expense]].map(([k,v])=><div key={k}><dt>{k}</dt><dd>{money(v)}</dd></div>)}</dl>
    <h3>Limites por categoria</h3><p>O limite vale para o mês inteiro. O filtro de banco seleciona quais gastos comparar com ele.</p>
    {error ? <p role="alert">Falha ao carregar limites. <button className="secondary" onClick={()=>setRevision(n=>n+1)}>Tentar novamente</button></p> : budgets===null ? <p>Consultando limites…</p> : <>
    {budgets.length===0 && <p>Nenhum limite cadastrado neste mês.</p>}
    {budgets.map(b=>{const spent=(totals.spending.get(b.category)||0)/100;const remaining=b.amount-spent;
      return <div className="due-row" key={b.category}><div><strong>{b.category}</strong><small>{money(spent)} de {money(b.amount)} · {remaining>=0?"Disponível":"Acima do limite"} {money(Math.abs(remaining))}</small></div>
        <button className="secondary" onClick={()=>{setCategory(b.category);setAmount(String(b.amount));}}>Editar</button></div>;})}
    {choices.length>0 ? <form className="review-tabs" onSubmit={save}><label>Categoria <select required value={category} onChange={e=>setCategory(e.target.value)}><option value="">Selecionar</option>{choices.map(c=><option key={c}>{c}</option>)}</select></label>
    <label>Limite mensal (R$) <input type="number" min="0.01" max="999999999999.99" step="0.01" required value={amount} onChange={e=>setAmount(e.target.value)}/></label><button className="primary" disabled={busy}>Salvar limite</button></form> : <p>Crie uma categoria em Despesas para definir o primeiro limite.</p>}
    </>}{message && <p role="status">{message}</p>}</section>;
}
