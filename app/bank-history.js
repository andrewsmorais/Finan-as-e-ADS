import { useEffect, useMemo, useState } from "react";
import { supabase } from "../lib/supabase";
import { groups, identifyExpenses, spendingCategory, searchable } from "../lib/imported-expenses.mjs";

const money = new Intl.NumberFormat("pt-BR",{style:"currency",currency:"BRL"});
const todayInBrazil = () => new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Sao_Paulo"}).format(new Date());
const date = value => value.slice(0,10).split("-").reverse().join("/");

function useHistory(userId, accountId, debitsOnly = false) {
  const [state, setState] = useState({rows:[],status:"loading"});
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      setState({rows:[],status:"loading"});
      const rows = [];
      let cursor;
      try {
        while (!controller.signal.aborted) {
          let query = supabase.from("transactions").select("id,account_id,description,amount,occurred_at,is_pending,source_details")
            .eq("user_id",userId).order("id").limit(500);
          if (accountId) query = query.eq("account_id",accountId);
          if (debitsOnly) query = query.lt("amount",0);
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
  },[userId,accountId,debitsOnly,attempt]);
  return {...state,retry:() => setAttempt(n => n+1)};
}

function ReadStatus({history}) {
  if (history.status === "loading") return <p role="status">Consultando o histórico importado…</p>;
  return <p role="alert">Não foi possível carregar o histórico. <button className="secondary" onClick={history.retry}>Tentar novamente</button></p>;
}

function Movement({row, today, accountLabel}) {
  const meta = row.source_details || {};
  return <div className="due-row"><div><strong>{row.description}</strong>
    <small>{[date(row.occurred_at), row.occurred_at.slice(0,10) > today ? "Futuro" : row.is_pending ? "Pendente" : "Lançado",
      accountLabel, spendingCategory(row), meta.merchant, meta.installment && meta.installments > 1 ? "Parcela " + meta.installment + "/" + meta.installments : ""].filter(Boolean).join(" · ")}</small></div>
    <b>{money.format(row.amount)}</b></div>;
}

export function BankExpenses({userId,accounts}) {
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
          <small>Último débito em {date(group.latest.occurred_at)}</small></span><b>{money.format(Math.abs(group.latest.amount))}</b>
        </summary>
        {group.type === "possible" && <p>Três cobranças com valores próximos e intervalos de 25 a 35 dias sugerem uma recorrência mensal.</p>}
        {group.rows.map(row => <Movement key={row.id} row={row} today={today}/>)}</details>;
      })}
    </>}
  </section>;
}

export function CardHistory({userId, card}) {
  const history = useHistory(userId,card.account_id);
  const [limit,setLimit] = useState(15);
  const [period,setPeriod] = useState("past");
  const today = todayInBrazil();
  const rows = useMemo(() => history.rows.filter(r => (r.occurred_at.slice(0,10) > today) === (period === "future"))
    .sort((a,b) => period === "future" ? a.occurred_at.localeCompare(b.occurred_at) : b.occurred_at.localeCompare(a.occurred_at)),[history.rows,period,today]);
  return <section className="panel section-panel"><div className="panel-head"><h2>Extrato do cartão</h2>
    <select aria-label="Período do extrato" value={period} onChange={e => {setLimit(15);setPeriod(e.target.value);}}>
      <option value="past">Até hoje</option><option value="future">Lançamentos futuros</option></select></div>
    {history.status !== "ready" ? <ReadStatus history={history}/> : <>
      {!rows.length && <p>Nenhum lançamento importado deste cartão no período.</p>}
      {rows.slice(0,limit).map(row => <Movement key={row.id} row={row} today={today}/>)}
      {rows.length > limit && <button className="secondary" onClick={() => setLimit(n => n+30)}>Ver mais lançamentos</button>}
    </>}</section>;
}

const emptyFilters = {bank:"",account:"",category:"",direction:"",merchant:"",from:"",to:"",status:"posted"};

export function BankStatement({userId,accounts,connections}) {
  const history = useHistory(userId);
  const [filters, setFilters] = useState(emptyFilters);
  const [limit,setLimit] = useState(30);
  const today = todayInBrazil();
  const all = useMemo(() => {
    const byId = new Map(accounts.map(a => [a.id,a]));
    return history.rows.map(row => ({
      row, account:byId.get(row.account_id), category:spendingCategory(row),
      search:searchable([row.description,row.source_details?.merchant].join(" ")),
      day:row.occurred_at.slice(0,10)
    })).sort((a,b) => b.row.occurred_at.localeCompare(a.row.occurred_at));
  },[history.rows,accounts]);
  const choices = useMemo(() => [...new Set(all.map(item => item.category))].sort((a,b) => a.localeCompare(b,"pt-BR")),[all]);
  const query = searchable(filters.merchant.trim());
  const filtered = all.filter(({row,account,category,search,day}) =>
    (!filters.bank || account?.connection_id === filters.bank) &&
    (!filters.account || row.account_id === filters.account) &&
    (!filters.category || category === filters.category) &&
    (!filters.direction || (filters.direction === "out" ? row.amount < 0 : row.amount > 0)) &&
    (!filters.from || day >= filters.from) && (!filters.to || day <= filters.to) &&
    (!query || search.includes(query)) &&
    (filters.status === "all" || (filters.status === "posted" ? !row.is_pending && day <= today : row.is_pending || day > today))
  );
  function field(name,value) {
    setLimit(30);
    setFilters(f => ({...f,[name]:value,...(name==="bank" ? {account:""} : {})}));
  }
  return <section className="panel section-panel">
    <div className="statement-filters">
      <label>Banco<select value={filters.bank} onChange={e => field("bank",e.target.value)}><option value="">Todos os bancos</option>{connections.map(c => <option key={c.id} value={c.id}>{c.display_name}</option>)}</select></label>
      <label>Conta ou cartão<select value={filters.account} onChange={e => field("account",e.target.value)}><option value="">Todas as contas e cartões</option>{accounts.filter(a => !filters.bank || filters.bank===a.connection_id).map(a => <option key={a.id} value={a.id}>{[a.institution,a.name].filter(Boolean).join(" · ")}</option>)}</select></label>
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
