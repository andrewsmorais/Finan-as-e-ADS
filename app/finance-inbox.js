import {useContext,useMemo,useState} from "react";
import {FinanceHistory,Movement,ReadStatus} from "./bank-history";
import {supabase} from "../lib/supabase";
import {spendingCategory,searchable} from "../lib/imported-expenses.mjs";
import {brazilDay,isAutomatic} from "../lib/finance-planning.mjs";

const money=new Intl.NumberFormat("pt-BR",{style:"currency",currency:"BRL"});
const localDate=d=>d.slice(0,10).split("-").reverse().join("/");
const unknown=row=>row.amount<0 && spendingCategory(row)==="Sem categoria";

export function ExpenseExplorer({accounts}) {
  const history=useContext(FinanceHistory);
  const [category,setCategory]=useState("");
  const [bank,setBank]=useState("");
  const [onlyAuto,setOnlyAuto]=useState(false);
  const [limit,setLimit]=useState(30);
  const today=brazilDay();
  const debits=useMemo(()=>history.rows.filter(r=>r.amount<0),[history.rows]);
  const choices=useMemo(()=>[...new Set(debits.map(spendingCategory))].sort((a,b)=>a.localeCompare(b,"pt-BR")),[debits]);
  const merchants=useMemo(()=>{
    const result=new Map();
    for (const r of debits) {
      if ((bank && bank!==r.account_id) || (category && category!==spendingCategory(r)) || (onlyAuto && !isAutomatic(r))) continue;
      const name=r.source_details?.merchant || r.description;
      const key=r.match_key || searchable(name);
      if (!result.has(key)) result.set(key,{key,name,rows:[]});
      result.get(key).rows.push(r);
    }
    return [...result.values()].map(g=>({...g,rows:g.rows.sort((a,b)=>b.occurred_at.localeCompare(a.occurred_at))})).sort((a,b)=>b.rows[0].occurred_at.localeCompare(a.rows[0].occurred_at));
  },[bank,category,debits,onlyAuto]);
  return <section className="panel section-panel"><h2>Gastos por estabelecimento</h2>
    <div className="statement-filters"><label>Categoria<select value={category} onChange={e=>{setCategory(e.target.value);setLimit(30);}}><option value="">Todas</option>{choices.map(c=><option key={c}>{c}</option>)}</select></label>
    <label>Conta ou cartão<select value={bank} onChange={e=>setBank(e.target.value)}><option value="">Todas</option>{accounts.map(a=><option key={a.id} value={a.id}>{a.institution} · {a.name}</option>)}</select></label>
    <label>Modalidade<select value={onlyAuto?"auto":"all"} onChange={e=>setOnlyAuto(e.target.value==="auto")}><option value="all">Todos os débitos</option><option value="auto">Débito automático</option></select></label></div>
    {history.status!=="ready" ? <ReadStatus history={history}/> : <>
      {!merchants.length && <p>Nenhum lançamento neste filtro.</p>}
      {merchants.slice(0,limit).map(g=><details key={g.key} className="bank-series"><summary>{g.name} · {g.rows.length} lançamento(s)</summary>
        {g.rows.map(r=><Movement key={r.id} row={r} today={today} accountLabel={accounts.find(a=>a.id===r.account_id)?.institution}/>)}</details>)}
      {merchants.length>limit && <button className="secondary" onClick={()=>setLimit(limit+30)}>Mostrar mais</button>}
    </>}</section>;
}
export function ReviewQueue({categories,onSaved,accounts}) {
  const history=useContext(FinanceHistory);
  const [editing,setEditing]=useState(null),[choice,setChoice]=useState(""),[name,setName]=useState(""),[remember,setRemember]=useState(false);
  const [limit,setLimit]=useState(30),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
  const [all,setAll]=useState(false),[query,setQuery]=useState("");
  const rows=useMemo(()=>history.rows.filter(r=>r.amount<0 && (all || unknown(r)) && searchable([r.description,r.source_details?.merchant].join(" ")).includes(searchable(query))).sort((a,b)=>b.occurred_at.localeCompare(a.occurred_at)),[history.rows,all,query]);
  async function save(e,row) {
    e.preventDefault();if(busy)return;
    setBusy(true);setMessage("");
    try {
      const {error}=await supabase.rpc("categorize_expense",{movement:row.id,chosen:choice==="new"?null:choice,new_name:choice==="new"?name.trim():null,remember:Boolean(remember && row.match_key)});
      if(error)throw error;
      setEditing(null);setMessage("Categoria salva.");history.retry();await onSaved();
    }catch{setMessage("Não foi possível salvar a categoria. Tente novamente.");}finally{setBusy(false);}
  }
  return <section className="panel section-panel"><div className="statement-filters">
    <label>Mostrar<select value={all?"all":"unknown"} onChange={e=>setAll(e.target.value==="all")}><option value="unknown">Sem categoria</option><option value="all">Todas as despesas</option></select></label>
    <label>Buscar estabelecimento<input type="search" value={query} onChange={e=>setQuery(e.target.value)}/></label></div>
    {message && <p role="status">{message}</p>}
    {history.status!=="ready"?<ReadStatus history={history}/>:<><h2>{rows.length} lançamento(s)</h2>{rows.slice(0,limit).map(r=><div key={r.id} className="review-row">
      <Movement row={r} today={brazilDay()} accountLabel={accounts.find(a=>a.id===r.account_id)?.institution}/>
      {editing!==r.id?<button className="secondary" onClick={()=>{setEditing(r.id);setChoice("");setName("");setRemember(false);}}>Categorizar</button>:
      <form className="expense-form" onSubmit={e=>save(e,r)}><label>Categoria<select required value={choice} onChange={e=>setChoice(e.target.value)}><option value="">Escolha</option>{categories.filter(c=>c.kind==="expense").map(c=><option value={c.id} key={c.id}>{c.name}</option>)}<option value="new">Criar categoria…</option></select></label>
        {choice==="new" && <label>Nome da categoria<input required maxLength={100} value={name} onChange={e=>setName(e.target.value)}/></label>}
        {r.match_key && <label className="check-line"><input type="checkbox" checked={remember} onChange={e=>setRemember(e.target.checked)}/>Usar também nos outros lançamentos deste estabelecimento, inclusive futuros</label>}
        <button className="primary" disabled={busy}>Salvar categoria</button></form>}</div>)}
        {rows.length>limit && <button className="secondary" onClick={()=>setLimit(limit+30)}>Ver mais</button>}</>}
  </section>;
}

export function Notices({items,onNavigate,onCard}) {
  const history=useContext(FinanceHistory);
  const count=history.rows.filter(unknown).length;
  const today=brazilDay();
  const end=new Date(Date.parse(today)+30*86400000).toISOString().slice(0,10);
  const near=items.filter(e=>e.due<=end);
  return <div className="panel-stack"><section className="panel"><h2>Revisão do extrato</h2>
    {history.status!=="ready"?<ReadStatus history={history}/>:<button className="text-button" onClick={()=>onNavigate("revisao")}>{count} lançamento(s) para categorizar</button>}</section>
    <section className="panel"><h2>Vencidas e próximos 30 dias</h2>{!near.length && <p>Nenhuma conta com vencimento informado neste período.</p>}
    {near.map(e=><div className="due-row" key={e.key}><div><strong>{e.name}</strong><small>{e.due<today?"Vencida":"Vence em"} {localDate(e.due)}{e.automatic?" · Débito automático":""}</small></div><b>{money.format(e.amount)}</b>
      <button className="secondary" onClick={()=>{if(e.cardId)onCard(e.cardId);onNavigate(e.section);}}>Ver</button></div>)}</section></div>;
}
