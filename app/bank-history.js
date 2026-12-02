import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { statementChannels, statementTypes, summarizeCard } from "../lib/statement-types.mjs";
import { supabase } from "../lib/supabase";
import { groups, installmentInfo, identifyExpenses, spendingCategory, searchable } from "../lib/imported-expenses.mjs";

const money = new Intl.NumberFormat("pt-BR",{style:"currency",currency:"BRL"});
const todayInBrazil = () => new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Sao_Paulo"}).format(new Date());
const date = value => value.slice(0,10).split("-").reverse().join("/");

export const FinanceHistory = createContext(null);
function useHistory(_userId,accountId,debitsOnly=false) {
  const history=useContext(FinanceHistory);
  const rows=useMemo(()=>history.rows.filter(r=>(!accountId || r.account_id===accountId) && (!debitsOnly || r.amount<0)),[history.rows,accountId,debitsOnly]);
  return {...history,rows};
}
export function useFinanceHistory(userId, connections) {
  const [state, setState] = useState({rows:[],status:"loading"});
  const [attempt, setAttempt] = useState(0);
  const snapshot = connections.map(c=>c.last_synced_at || c.id).join("|");
  useEffect(() => {
    if (!userId) return;
    const controller = new AbortController();
    async function read() {
      setState({rows:[],status:"loading"});
      const rows = [];
      let cursor;
      try {
        while (!controller.signal.aborted) {
          let query = supabase.from("finance_statement").select("id,account_id,description,amount,occurred_at,is_pending,source_details,assigned_category,match_key")
            .eq("user_id",userId).order("id").limit(500);
          if (cursor) query = query.gt("id",cursor);
          const {data,error} = await query.abortSignal(controller.signal);
          if (error) throw error;
          rows.push(...data);
          if (data.length < 500) break;
          cursor = data.at(-1).id;
        }
        if (!controller.signal.aborted) setState({rows,status:"ready"});
      } catch {
        if (!controller.signal.aborted) setState({rows:[],status:"error"});
      }
    }
    read();
    return () => controller.abort();
  },[userId,attempt,snapshot]);
  return {...state,retry:() => setAttempt(n => n+1)};
}

export function ReadStatus({history}) {
  if (history.status === "loading") return <p role="status">Consultando o histórico importado…</p>;
  return <p role="alert">Não foi possível carregar o histórico. <button className="secondary" onClick={history.retry}>Tentar novamente</button></p>;
}

export function Movement({row, today, accountLabel}) {
  const meta = row.source_details || {};
  return <div className="due-row"><div><strong>{row.description}</strong>
    <small>{[date(row.occurred_at), row.occurred_at.slice(0,10) > today ? "Futuro" : row.is_pending ? "Pendente" : "Lançado",
      accountLabel, meta.cardLast4 && "Final "+meta.cardLast4, spendingCategory(row), meta.merchant, meta.installment && meta.installments > 1 ? "Parcela " + meta.installment + "/" + meta.installments : ""].filter(Boolean).join(" · ")}</small></div>
    <b>{money.format(row.amount)}</b></div>;
}

export function BankExpenses({userId,accounts,cards}) {
  const history = useHistory(userId, null, true);
  const today = todayInBrazil();
  const found = useMemo(() => identifyExpenses(history.rows,accounts,today),[history.rows,accounts,today]);
  const [type,setType] = useState("");
  const selected = found.filter(group => !type || group.type === type);
  return <section className="panel section-panel">
    <div className="panel-head"><h2>Despesas identificadas no extrato</h2>
      <select aria-label="Filtrar despesas identificadas" value={type} onChange={e => setType(e.target.value)}>
        <option value="">Todos os tipos</option>{Object.entries(groups).map(([id,name]) => <option key={id} value={id}>{name}</option>)}
      </select></div>
    {history.status !== "ready" ? <ReadStatus history={history}/> : <>
      {selected.length === 0 && <p>Nenhuma cobrança identificada para este filtro no histórico importado.</p>}
      {selected.map(group => {
        const account = accounts.find(a => a.id === group.accountId);
        return <details className="bank-series" key={group.key}><summary>
          <span><strong>{group.latest.description}</strong><small>{groups[group.type]} · {account?.institution || account?.name} · {group.rows.length} lançamento(s)</small>
          <small>Lançamento de {date(group.latest.occurred_at)}</small></span><b>{money.format(Math.abs(group.latest.amount))}</b>
        </summary>
        {group.type === "possible" && <p>Três cobranças com valores próximos e intervalos de 25 a 35 dias sugerem uma recorrência mensal.</p>}
        {installmentInfo(group.latest).installments>1 && <InstallmentStatus group={group} today={today} card={cards.find(c=>c.account_id===group.accountId)}/>}
        {group.rows.map(row => <Movement key={row.id} row={row} today={today}/>)}</details>;
      })}
    </>}
  </section>;
}

export function CardHistory({userId, card}) {
  const history = useHistory(userId,card.account_id);
  const [limit,setLimit] = useState(15);
  const [period,setPeriod] = useState("past");
  const [ending,setEnding] = useState("");
  const today = todayInBrazil();
  const endings = useMemo(() => summarizeCard(card,history.rows,today).ends,[card,history.rows,today]);
  const rows = useMemo(() => history.rows.filter(r => (!ending || (r.source_details?.cardLast4 || "unknown") === ending) && (r.occurred_at.slice(0,10) > today) === (period === "future"))
    .sort((a,b) => period === "future" ? a.occurred_at.localeCompare(b.occurred_at) : b.occurred_at.localeCompare(a.occurred_at)),[history.rows,period,today,ending]);
  return <section className="panel section-panel"><div className="panel-head"><h2>Extrato do cartão</h2>
    <label>Cartão utilizado<select value={ending} onChange={e=>{setEnding(e.target.value);setLimit(15);}}><option value="">Todos os finais</option>{endings.map(c=><option key={c.end} value={c.end}>Final {c.end}</option>)}<option value="unknown">Sem final informado</option></select></label>
    <select aria-label="Período do extrato" value={period} onChange={e => {setLimit(15);setPeriod(e.target.value);}}>
      <option value="past">Até hoje</option><option value="future">Lançamentos futuros</option></select></div>
    {history.status !== "ready" ? <ReadStatus history={history}/> : <>
      {!rows.length && <p>Nenhum lançamento importado deste cartão no período.</p>}
      {rows.slice(0,limit).map(row => <Movement key={row.id} row={row} today={today}/>)}
      {rows.length > limit && <button className="secondary" onClick={() => setLimit(n => n+30)}>Ver mais lançamentos</button>}
    </>}</section>;
}

const emptyFilters = {bank:"",channel:"",category:"",direction:"",merchant:"",from:"",to:"",status:"posted"};

export function BankStatement({userId,accounts,connections}) {
  const history = useHistory(userId);
  const [filters, setFilters] = useState(emptyFilters);
  const [limit,setLimit] = useState(30);
  const today = todayInBrazil();
  const all = useMemo(() => {
    const byId = new Map(accounts.map(a => [a.id,a]));
    return history.rows.map(row => ({
      row, account:byId.get(row.account_id), channels:statementChannels(row,byId.get(row.account_id)), category:spendingCategory(row),
      search:searchable([row.description,row.source_details?.merchant].join(" ")),
      day:row.occurred_at.slice(0,10)
    })).sort((a,b) => b.row.occurred_at.localeCompare(a.row.occurred_at));
  },[history.rows,accounts]);
  const choices = useMemo(() => [...new Set(all.map(item => item.category))].sort((a,b) => a.localeCompare(b,"pt-BR")),[all]);
  const query = searchable(filters.merchant.trim());
  const filtered = all.filter(({row,account,category,channels,search,day}) =>
    (!filters.bank || account?.connection_id === filters.bank) &&
    (!filters.channel || channels.includes(filters.channel)) &&
    (!filters.category || category === filters.category) &&
    (!filters.direction || (filters.direction === "out" ? row.amount < 0 : row.amount > 0)) &&
    (!filters.from || day >= filters.from) && (!filters.to || day <= filters.to) &&
    (!query || search.includes(query)) &&
    (filters.status === "all" || (filters.status === "posted" ? !row.is_pending && day <= today : row.is_pending || day > today))
  );
  function field(name,value) {
    setLimit(30);
    setFilters(f => ({...f,[name]:value}));
  }
  return <section className="panel section-panel">
    <div className="statement-filters">
      <label>Banco<select value={filters.bank} onChange={e => field("bank",e.target.value)}><option value="">Todos os bancos</option>{connections.map(c => <option key={c.id} value={c.id}>{c.display_name}</option>)}</select></label>
      <label>Tipo de operação<select value={filters.channel} onChange={e => field("channel",e.target.value)}><option value="">Todas as operações</option>{Object.entries(statementTypes).map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      <label>Categoria do extrato<select value={filters.category} onChange={e => field("category",e.target.value)}><option value="">Todas as categorias</option>{choices.map(c => <option key={c}>{c}</option>)}</select></label>
      <label>Movimento<select value={filters.direction} onChange={e => field("direction",e.target.value)}><option value="">Entradas e saídas</option><option value="out">Saídas / débitos</option><option value="in">Entradas / créditos</option></select></label>
      <label>De<input type="date" max={filters.to} value={filters.from} onChange={e => field("from",e.target.value)} /></label>
      <label>Até<input type="date" min={filters.from} value={filters.to} onChange={e => field("to",e.target.value)} /></label>
      <label>Estabelecimento ou descrição<input type="search" placeholder="Ex.: nome do posto" value={filters.merchant} onChange={e => field("merchant",e.target.value)} /></label>
      <label>Situação<select value={filters.status} onChange={e => field("status",e.target.value)}><option value="posted">Efetivados até hoje</option><option value="pending">Pendentes ou futuros</option><option value="all">Todos os lançamentos</option></select></label>
    </div>
    {history.status !== "ready" ? <ReadStatus history={history}/> : <>
      <div className="panel-head"><h2 aria-live="polite">{filtered.length} {filtered.length === 1 ? "lançamento" : "lançamentos"}</h2>
        <button className="secondary" onClick={() => {setFilters(emptyFilters);setLimit(30);}}>Limpar filtros</button></div>
      {!filtered.length && <p>Nenhuma movimentação encontrada com esses filtros.</p>}
      {filtered.slice(0,limit).map(({row,account}) => <Movement key={row.id} row={row} today={today} accountLabel={[account?.institution,account?.name].filter(Boolean).join(" · ")} />)}
      {filtered.length > limit && <button className="secondary" onClick={() => setLimit(n => n+50)}>Ver mais lançamentos</button>}
    </>}
  </section>;
}


function InstallmentStatus({group,today,card}) {
  const total=installmentInfo(group.latest).installments;
  if (!Number.isInteger(total) || total<2 || total>600) return null;
  const byPart=new Map(group.rows.map(r=>[installmentInfo(r).installment,r]));
  return <ol className="installments">{Array.from({length:total},(_,i)=>{
    const row=byPart.get(i+1);
    const settled=card?.reported_bills?.some(b=>b.id===row?.source_details?.billId && b.amount>0 && b.remaining===0);
    const label=!row ? "Sem lançamento do banco" : row.occurred_at.slice(0,10)>today ? "Agendada" : row.is_pending ? "Pendente" : settled ? "Fatura paga" : card ? "Lançada no cartão" : "Debitada";
    return <li key={i}>Parcela {i+1}/{total} · {label}{row && " · "+date(row.occurred_at)}</li>;
  })}</ol>;
}
