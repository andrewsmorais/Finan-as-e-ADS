import { supabase } from "../lib/supabase";
import { InstallApp } from "./install-app";
import { useState, useEffect, useMemo, useContext } from "react";
import { summarizeCard } from "../lib/statement-types.mjs";
import {MatchReview, Forecast, MonthlyBudgets} from "./finance-review";
import {settledCards, reportingEntries, paidThisMonth} from "../lib/finance-ledger.mjs";
import { BankCommitments } from "./bank-commitments";
import { SourceRefresh } from "./source-refresh";
import { AdsMode } from "./ads-mode";
import { PluggyPanel } from "./pluggy-panel";
import { GatewayConnections, SalesSummary } from "./gateway-connections";
import { ExpenseExplorer, ReviewQueue, Notices } from "./finance-inbox";
import { cardBills, brazilDay, plannedExpenses, upcomingTotal } from "../lib/finance-planning.mjs";
import { FinanceHistory, useFinanceHistory, BankExpenses, BankStatement, CardHistory } from "./bank-history";
import "./ads.css";

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const shortDate = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "short", timeZone: "UTC" });
const monthLabel = new Intl.DateTimeFormat("pt-BR", { month: "short", timeZone: "UTC" });
const localDate = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" });
const compactMoney = new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 });

const shapes = {
  brand: "M4 16l6-6 4 4 6-8M14 6h6v6",
  grid: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
  bank: "M3 9l9-5 9 5H3zm2 11h14M7 11v6m5-6v6m5-6v6",
  receipt: "M6 3l3 2 3-2 3 2 3-2v18l-3-2-3 2-3-2-3 2zM9 9h6m-6 4h6",
  card: "M4 6h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1zm-1 4h18M7 14h3",
  plus: "M12 5v14M5 12h14",
  arrow: "M5 12h14m-6-6 6 6-6 6",
  down: "M6 9l6 6 6-6",
  income: "M5 17L17 5m-8 0h8v8",
  check: "M5 12l4 4L19 6",
  clock: "M12 7v5l3 2m6-2a9 9 0 1 1-18 0 9 9 0 0 1 18 0z",
  search: "M20 20l-4-4m2-5a7 7 0 1 1-14 0 7 7 0 0 1 14 0z",
  exit: "M10 17l5-5-5-5m-5 5h10m0-8h4v16h-4",
  close: "M6 6l12 12M18 6L6 18",
  lock: "M7 10V7a5 5 0 0 1 10 0v3m-11 0h12v11H6z",
  chart: "M4 19h16M7 16v-5m5 5V7m5 9V4",
};

const sections = [
  ["financeiro", "Visão geral", "grid"],
  ["contas", "Contas", "bank"],
  ["extrato", "Extrato", "receipt"],
  ["despesas", "Despesas", "receipt"],
  ["cartoes", "Cartões", "card"],
  ["revisao","Para categorizar","receipt"],
  ["avisos","Avisos","clock"],
  ["planejamento","Planejamento","chart"],
  ["conciliacao","Conciliação","check"],
];

const expenseTypes = [
  ["subscription", "Assinaturas", "Internet, streaming e serviços"],
  ["financing", "Financiamento", "Carro, moto ou bem parcelado"],
  ["loan", "Empréstimo", "Parcelas e acordos"],
  ["card", "Cartão", "Fatura ou compra no cartão"],
  ["other", "Outras", "Outros gastos"],
];

const cardCategories = ["Abastecimento", "Mercado", "Restaurantes", "Shopee e Mercado Livre", "Streaming", "Transporte", "Saúde", "Outros"];
const accountTypes = { checking: "Conta corrente", savings: "Poupança", payment: "Conta de pagamento", wallet: "Carteira", credit: "Crédito", investment: "Investimentos", other: "Outra conta" };

export function Icon({ name, size = 18 }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d={shapes[name]} />
    </svg>
  );
}

export function Brand() {
  return <span className="brand"><span className="brand-mark"><Icon name="brand" size={19} /></span>Finanças <span className="brand-amp">&amp;</span> ADS</span>;
}

function accountBalance(item) {
  const value = item.available_balance ?? item.current_balance;
  return money.format(Number(value ?? 0));
}

function displayDate(date) {
  return shortDate.format(new Date(date.slice(0, 10) + "T12:00:00Z"));
}

function Empty({ title, detail }) {
  return <div className="empty"><strong>{title}</strong>{detail && <p>{detail}</p>}</div>;
}

function AccountRow({ account }) {
  return (
    <div className="account-row">
      <span className="institution" aria-hidden="true">{account.name?.slice(0, 1).toUpperCase() || <Icon name="bank" />}</span>
      <div><strong>{account.name}</strong><small>{accountTypes[account.account_type] || "Conta financeira"}</small></div>
      <b>{accountBalance(account)}</b>
    </div>
  );
}

function cardName(card) {
  const bank = card.institution?.trim();
  if (!bank) return card.name;
  const normalize = value => value.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
  if (normalize(card.name).includes(normalize(bank))) return card.name;
  return bank + " · " + card.name.charAt(0).toUpperCase() + card.name.slice(1);
}

function CreditCard({ card, onSelect, selected, entries=[] }) {
  const today=brazilDay();
  const history=useContext(FinanceHistory);
  const spend=useMemo(()=>summarizeCard(card,history.rows,today),[card,history.rows,today]);
  const bills=cardBills(card,entries);
  const upcoming=bills.filter(b=>b.due>=today && b.remaining>0);
  const latest=bills.filter(b=>b.due<today).at(-1);
  return (
    <article className="credit-card">
      <div className="credit-top"><Icon name="card" /><small>{card.brand || "Cartão"}</small></div>
      <div>
        <h3>{cardName(card)}</h3>
        {card.last4 && <p aria-label={`Final ${card.last4}`}>•••• {card.last4}</p>}
      </div>
      <div className="credit-limit"><span>Compras e débitos lançados no mês</span><b>{history.status==="ready" ? money.format(spend.cents/100) : history.status==="error" ? "Consulta indisponível" : "Consultando…"}</b></div>
      {card.available_credit != null && <div className="credit-limit"><span>Limite disponível</span><b>{money.format(Number(card.available_credit))}</b></div>}
      {upcoming.map(b=><p key={b.id}><strong>Fatura a vencer · {money.format(b.remaining)}</strong><br/>Vence em {displayDate(b.due)}{b.remaining<b.amount && " · pagamento parcial"}{b.manual && " · informada por você"}</p>)}
      {bills.filter(b=>b.due>=today && b.remaining===0).map(b=><p key={b.id}>Fatura de {displayDate(b.due)} · {money.format(0)} a pagar</p>)}
      {card.bill_due_on>=today && !bills.some(b=>b.due===card.bill_due_on) && <p>Vence em {displayDate(card.bill_due_on)} · valor a confirmar pelo banco</p>}
      {!bills.some(b=>b.due>=today) && !(card.bill_due_on>=today) && <p>Próxima fatura a confirmar pelo banco.</p>}
      {!upcoming.length && latest && <p>Última fatura informada · {money.format(latest.amount)} · {displayDate(latest.due)}</p>}
      {card.available_credit==null && <p>Limite disponível a confirmar pelo banco.</p>}
      {spend.ends.length>0 && onSelect && <details className="card-endings"><summary>Cartões por final ({spend.ends.length})</summary>
        {spend.ends.map(c=><p key={c.end}>•••• {c.end} · {c.source}{history.status==="ready" && " · "+money.format(c.cents/100)+" identificado no mês"}</p>)}
        {spend.unidentified>0 && <p>{money.format(spend.unidentified/100)} em lançamentos sem final informado.</p>}
        {spend.ends.length>1 && <p>O banco informa a fatura e o limite para esta conta de crédito. Os valores aparecem uma única vez.</p>}
      </details>}
      {onSelect && <button className="secondary" aria-pressed={selected} onClick={onSelect}>Ver extrato de {cardName(card)}</button>}
    </article>
  );
}

function ManualBill({card,userId,entries,refresh}) {
  const [date,setDate]=useState(""),[amount,setAmount]=useState(""),[message,setMessage]=useState(""),[busy,setBusy]=useState(false);
  async function save(event) {
    event.preventDefault();
    if (busy) return;
    if (card.reported_bills?.some(b=>b.due===date)) return setMessage("O banco já informou a fatura deste vencimento.");
    if (entries.some(e=>e.invoice_account_id===card.account_id && e.due_date===date)) return setMessage("Essa fatura já está cadastrada.");
    setBusy(true);
    try {
      const {error}=await supabase.from("manual_entries").insert({user_id:userId,invoice_account_id:card.account_id,description:"Fatura · "+cardName(card),due_date:date,amount:Number(amount),expense_group:"card",entry_type:"expense"});
      if(error) throw error;
      await refresh();setDate("");setAmount("");setMessage("Fatura incluída no total a vencer.");
    } catch {setMessage("Não foi possível salvar. Confira se essa fatura já existe.");} finally {setBusy(false);}
  }
  return <details className="panel bank-series"><summary>Informar fatura de {cardName(card)}</summary>
    <p>Use o valor e a data da fatura no aplicativo do banco.</p><form onSubmit={save} className="expense-form">
    <label>Vencimento da fatura<input type="date" required min={brazilDay()} value={date} onChange={e=>setDate(e.target.value)}/></label>
    <label>Valor a pagar (R$)<input type="number" required min="0.01" step="0.01" value={amount} onChange={e=>setAmount(e.target.value)}/></label>
    <button className="primary" disabled={busy}>Salvar fatura</button></form>{message && <p role="status">{message}</p>}</details>;
}

function BalancePanel({ accounts, totalCash, onNavigate }) {
  const cashAccountCount = accounts.filter((account) => account.balance_kind === "cash").length;
  return (
    <section className="balance-panel" aria-labelledby="balance-title">
      <div className="balance-head"><h2 id="balance-title">Saldo disponível</h2><span><Icon name="bank" size={15} /> BRL</span></div>
      <strong className="balance-number">{money.format(totalCash || 0)}</strong>
      <p>{cashAccountCount ? `${cashAccountCount} ${cashAccountCount === 1 ? "conta com saldo em dinheiro" : "contas com saldo em dinheiro"}` : "As contas sincronizadas aparecem aqui."}</p>
      <div className="balance-accounts">
        {accounts.filter(a=>a.balance_kind==="cash").slice(0, 2).map((account) => <AccountRow key={account.id} account={account} />)}
      </div>
      <button className="balance-link" onClick={() => onNavigate("contas")}>Ver contas <Icon name="arrow" size={16} /></button>
    </section>
  );
}

function Metrics({ accountCount, incomeDue, expensesPaid, expensesDue }) {
  const metrics = [
    ["A receber", money.format(incomeDue), "income", "Receitas pendentes"],
    ["Despesas a vencer", expensesDue==null ? "…" : money.format(expensesDue), "clock", ""],
    ["Despesas pagas", expensesPaid==null?"…":money.format(expensesPaid), "check", "Saídas efetivadas no mês"],
    ["Bancos conectados", accountCount, "bank", "Instituições vinculadas"],
  ];
  return (
    <section className="metric-grid" aria-label="Resumo financeiro">
      {metrics.map(([label, value, icon, detail]) => (
        <article className="metric-card" key={label}>
          <div><h2>{label}</h2><Icon name={icon} size={17} /></div>
          <strong>{value}</strong>
          {detail && <p>{detail}</p>}
        </article>
      ))}
    </section>
  );
}

function buildMonthSeries(entries, count) {
  const [year, month] = localDate.format(new Date()).split("-").map(Number);
  const months = Array.from({ length: count }, (_, index) => {
    const date = new Date(Date.UTC(year, month - count + index, 1));
    return { date, key: date.toISOString().slice(0, 7), income: 0, expense: 0 };
  });
  const byMonth = new Map(months.map((item) => [item.key, item]));
  for (const entry of entries) {
    if (!entry.is_paid) continue;
    const date = entry.paid_at?.slice(0,10) || entry.due_date;
    const bucket = byMonth.get(date.slice(0, 7));
    if (bucket) bucket[entry.entry_type] += Number(entry.amount);
  }
  return months;
}

function MonthlyChart({ entries }) {
  const [count, setCount] = useState(6);
  const months = buildMonthSeries(entries, count);
  const peak = Math.max(0, ...months.flatMap(({ income, expense }) => [income, Math.abs(expense)]));
  const targetStep = peak / 5;
  const magnitude = 10 ** Math.floor(Math.log10(targetStep || 1));
  const step = [1, 2, 2.5, 5, 10].find((value) => value * magnitude >= targetStep) * magnitude;
  const scale = step * 5;
  return (
    <section className="panel chart-panel" aria-labelledby="chart-title">
      <div className="panel-head"><h2 id="chart-title">Receitas e despesas por mês</h2><select aria-label="Período do fluxo mensal" value={count} onChange={(event) => setCount(Number(event.target.value))}><option value={6}>6 meses</option><option value={3}>3 meses</option></select></div>
      <div className="chart-legend"><span><i /> Recebido</span><span><i /> Despesas</span></div>
      {peak > 0 ? (
        <figure className="chart">
          <div className="chart-axis" aria-hidden="true">
            {[5, 4, 3, 2, 1, 0].map((tick) => (
              <span key={tick} style={{ "--tick-position": `${(5 - tick) * 20}%` }}>{compactMoney.format(step * tick)}</span>
            ))}
          </div>
          <div className="chart-columns">
            {months.map(({ key, date, income, expense }) => (
              <div className="chart-month" key={key} role="img" aria-label={`${monthLabel.format(date)}: ${money.format(income)} recebido, ${money.format(expense)} em despesas`} title={`Recebido: ${money.format(income)} · Despesas: ${money.format(expense)}`}>
                <div className="bar-pair" aria-hidden="true">
                  <i style={{ "--bar-height": `${100 * income / scale}%` }} />
                  <i style={{ "--bar-height": `${100 * Math.max(expense,0) / scale}%` }} />
                </div>
                <span aria-hidden="true">{monthLabel.format(date).replace(".", "")}</span>
              </div>
            ))}
          </div>
          {months.some(m=>m.expense<0) && <figcaption>{months.filter(m=>m.expense<0).map(m=>monthLabel.format(m.date)+" · estornos superaram os gastos em "+money.format(-m.expense)).join(" / ")}</figcaption>}
        </figure>
      ) : <div className="chart-empty"><Icon name="chart" size={25} /><Empty title="Sem movimentações no período" detail="Receitas recebidas e despesas pagas aparecem no gráfico." /></div>}
    </section>
  );
}

function Activity({ entries, categories }) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const byCategory = new Map(categories.map((category) => [category.id, category.name]));
  const rows = entries.filter((item) => {
    if (status !== "all" && item.is_paid !== (status === "paid")) return false;
    const searchable = `${item.description} ${byCategory.get(item.category_id) || ""}`;
    return searchable.toLocaleLowerCase("pt-BR").includes(query.trim().toLocaleLowerCase("pt-BR"));
  }).sort((a, b) => (b.created_at || b.due_date).localeCompare(a.created_at || a.due_date)).slice(0, 6);

  return (
    <section className="panel activity-panel" aria-labelledby="activity-title">
      <div className="panel-head activity-head">
        <h2 id="activity-title">Atividade recente</h2>
        <div className="activity-controls">
          <label className="search-field"><Icon name="search" size={15} /><input type="search" aria-label="Buscar lançamentos" placeholder="Buscar lançamentos" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
          <select aria-label="Status dos lançamentos" value={status} onChange={(event) => setStatus(event.target.value)}><option value="all">Todos</option><option value="open">Pendentes</option><option value="paid">Concluídos</option></select>
        </div>
      </div>
      {rows.length ? (
        <table className="activity-table">
          <thead><tr><th scope="col">Lançamento</th><th scope="col">Vencimento</th><th scope="col">Status</th><th scope="col">Valor</th></tr></thead>
          <tbody>{rows.map((item) => {
            const isIncome = item.entry_type === "income";
            const category = item.category || byCategory.get(item.category_id) || (isIncome ? "Receita" : "Despesa");
            const badge = item.amount<0 ? "Estorno" : item.is_paid ? (isIncome ? "Recebido" : "Pago") : "Pendente";
            return (
              <tr key={item.id}>
                <th scope="row"><span>{item.description}</span><small>{[category,item.notes].filter(Boolean).join(" · ")}</small></th>
                <td>{displayDate(item.due_date)}</td>
                <td><span className={`entry-status ${item.is_paid ? "settled" : "pending"}`}>{badge}</span></td>
                <td>{isIncome || item.amount<0 ? "+" : "−"}{money.format(Math.abs(item.amount))}</td>
              </tr>
            );
          })}</tbody>
        </table>
      ) : <Empty title={entries.length ? "Nenhum lançamento encontrado" : "Seus lançamentos aparecem aqui"} detail={entries.length ? "Tente outra busca ou mude o filtro." : "Use Nova despesa para registrar seu primeiro gasto."} />}
    </section>
  );
}

function ExpensePage({ entries, categories, expenseForm, setExpenseForm, onAddExpense, onMarkPaid, categoryName, setCategoryName, categoryKind, setCategoryKind, onAddCategory }) {
  const pending = entries.filter((entry) => entry.entry_type === "expense" && !entry.is_paid);
  const setField = (field, value) => setExpenseForm((current) => ({ ...current, [field]: value }));
  return (
    <div className="detail-grid">
      <section className="panel expense-panel">
        <h2 id="lancar-despesa">Lançar despesa manual</h2>
        <div className="expense-types" role="group" aria-label="Tipo de despesa">
          {expenseTypes.map(([id, label, detail]) => <button key={id} aria-pressed={expenseForm.expense_group === id} onClick={() => setField("expense_group", id)}><strong>{label}</strong><small>{detail}</small></button>)}
        </div>
        <form className="expense-form" onSubmit={onAddExpense}>
          <label>Nome da despesa<input required value={expenseForm.description} onChange={(event) => setField("description", event.target.value)} placeholder="Ex.: Aluguel" /></label>
          <label>Descrição (opcional)<input value={expenseForm.notes} onChange={(event) => setField("notes", event.target.value)} placeholder="Ex.: Apartamento, mês de dezembro" /></label>
          <label>Valor<input required type="number" min="0.01" step="0.01" value={expenseForm.amount} onChange={(event) => setField("amount", event.target.value)} placeholder="0,00" /></label>
          <label>Vencimento<input required type="date" value={expenseForm.due_date} onChange={(event) => setField("due_date", event.target.value)} /></label>
          <label>Categoria<select value={expenseForm.category_id} onChange={(event) => setField("category_id", event.target.value)}><option value="">Sem categoria</option>{categories.filter((item) => item.kind === "expense").map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
          <label>Repetição<select value={expenseForm.recurrence_frequency} onChange={e=>setField("recurrence_frequency",e.target.value)}><option value="">Uma vez</option><option value="weekly">Semanal</option><option value="monthly">Mensal</option><option value="yearly">Anual</option></select></label>
          {expenseForm.recurrence_frequency && <label>Data final (opcional)<input type="date" min={expenseForm.due_date} value={expenseForm.series_end} onChange={e=>setField("series_end",e.target.value)}/></label>}
          <label className="check-line"><input type="checkbox" checked={expenseForm.automatic_debit} onChange={e=>setField("automatic_debit",e.target.checked)}/>Débito automático</label>
          <button className="primary"><Icon name="plus" size={16} /> Adicionar despesa</button>
        </form>
      </section>
      <div className="panel-stack">
        <section className="panel">
          <h2>Próximas despesas</h2>
          {pending.length ? pending.map((item) => (
            <div className="due-row" key={item.id}>
              <div><strong>{item.description}</strong>{item.notes && <small>{item.notes}</small>}<small>Vence em {displayDate(item.due_date)}{item.automatic_debit?" · Débito automático":""}</small></div>
              <b>{money.format(Number(item.amount))}</b>
              <button className="secondary" onClick={() => onMarkPaid(item)}>Paguei</button>
            </div>
          )) : <Empty title="Tudo em dia" detail="Novas despesas aparecem aqui." />}
        </section>
        <section className="panel">
          <h2>Criar categoria</h2>
          <form className="category-form" onSubmit={onAddCategory}>
            <label>Nome<input value={categoryName} onChange={(event) => setCategoryName(event.target.value)} required placeholder="Ex.: Carro" /></label>
            <label>Tipo<select value={categoryKind} onChange={(event) => setCategoryKind(event.target.value)}><option value="expense">Despesa</option><option value="income">Receita</option><option value="transfer">Transferência</option></select></label>
            <button className="secondary">Criar categoria</button>
          </form>
        </section>
      </div>
    </div>
  );
}

const headings = {
  planejamento:["Planejamento","Acompanhe o resultado mensal e projete seu saldo."],
  conciliacao:["Conciliação","Confira pagamentos e transferências que podem aparecer mais de uma vez."],
  financeiro: ["Visão geral", "Acompanhe seu saldo, pagamentos e próximos vencimentos."],
  contas: ["Contas e saldos", "Acompanhe o saldo de cada instituição conectada."],
  extrato: ["Extrato", "Consulte os movimentos das suas contas e cartões."],
  despesas: ["Despesas", "Organize lançamentos e dê baixa nos pagamentos."],
  revisao:["Para categorizar","Escolha a categoria dos seus gastos e salve regras por estabelecimento."],
  avisos:["Avisos","Acompanhe suas pendências e os próximos vencimentos."],
  cartoes: ["Cartões", "Acompanhe seus cartões e organize categorias de compra."],
};

export function FinanceView({
  session, onLogout, section, onNavigate, accounts, connections, refreshAccounts, cards:bankCards, categories, manualEntries, matches, ledgerReady,
  totalCash, incomeDue, recurring, loading, notice, onDismiss, ...expenseProps
}) {
  const [adsDark, setAdsDark] = useState(true);
  const [chosenCard,setChosenCard] = useState(null);
  const cards=useMemo(()=>settledCards(bankCards,matches),[bankCards,matches]);
  const activeCard = cards.find(c => c.id === chosenCard) || cards[0];
  const isAds = section === "ads";
  const history=useFinanceHistory(isAds ? null : session.user.id, connections);
  const today=brazilDay();
  const planned=useMemo(()=>plannedExpenses({cards,entries:manualEntries,recurring,rows:history.rows,accounts,today}),[cards,manualEntries,recurring,history.rows,accounts,today]);
  const ready=ledgerReady && history.status==="ready";
  const ledger=useMemo(()=>reportingEntries({rows:history.rows,accounts,entries:manualEntries,categories,matches,today}),[history.rows,accounts,manualEntries,categories,matches,today]);
  const expensesPaid=useMemo(()=>ready?paidThisMonth({rows:history.rows,accounts,matches,entries:manualEntries,today}):null,[history.rows,accounts,matches,manualEntries,today,ready]);
  const expensesDue=ready?upcomingTotal(planned,today):null;
  const [dark,setDark]=useState(true);
  useEffect(()=>{try {setDark(localStorage.getItem("finance-theme")!=="light");} catch {}},[]);
  function changeTheme(){
    const next=!dark;setDark(next);
    try {localStorage.setItem("finance-theme",next?"dark":"light");} catch {}
  }
  const [title, subtitle] = headings[section] ?? [];
  const displayName = session.user.user_metadata?.name || session.user.user_metadata?.full_name || "Minha conta";
  const initial = (displayName === "Minha conta" ? session.user.email : displayName)?.charAt(0).toUpperCase() || "F";
  return (
    <FinanceHistory.Provider value={history}><div className="workspace" data-finance-theme={!isAds && dark ? "dark":undefined} data-ads-theme={isAds && adsDark ? "dark" : undefined}>
      <a className="skip-link" href="#workspace-content">Ir para o conteúdo</a>
      <header className="app-header">
        <button className="brand-button" onClick={() => onNavigate("financeiro")}><Brand /></button>
        <div className="header-tools">
          <div className="mode-switch" role="group" aria-label="Área do aplicativo">
            <button aria-pressed={section !== "ads"} onClick={() => onNavigate("financeiro")}>Finanças</button>
            <button aria-pressed={section === "ads"} onClick={() => onNavigate("ads")}>ADS</button>
          </div>
          {!isAds && <button className="theme-switch" aria-label={dark?"Usar tema claro":"Usar tema escuro"} title={dark?"Usar tema claro":"Usar tema escuro"} onClick={changeTheme}>{dark?"☀":"☾"}</button>}
          <details className="account-menu">
            <summary aria-label="Abrir menu da conta"><span className="avatar">{initial}</span><span className="account-name">{displayName}</span><Icon name="down" size={14} /></summary>
            <div className="account-popover"><p>{session.user.email}</p><a href="/?assistente=conexoes">Conexões com assistentes</a><InstallApp/><button onClick={onLogout}><Icon name="exit" size={16} /> Sair</button></div>
          </details>
        </div>
      </header>
      <SourceRefresh ads={isAds} connections={connections} reload={refreshAccounts} loading={loading}/>
      <div className="workspace-body">
        {isAds ? <AdsMode connections={connections} Icon={Icon} dark={adsDark} userId={session.user.id} onToggleTheme={() => setAdsDark((current) => !current)} /> : <>
        <nav className="main-nav" aria-label="Navegação financeira">
          {sections.map(([id, label, icon]) => <button key={id} aria-current={section === id ? "page" : undefined} onClick={() => onNavigate(id)}><Icon name={icon} size={17} /><span>{label}</span></button>)}
        </nav>
        <main className="workspace-content" id="workspace-content">
          <div className="page-heading">
            <div><h1>{title}</h1><p>{subtitle}</p></div>
            {section === "financeiro" && <button className="primary" onClick={() => onNavigate("despesas")}><Icon name="plus" size={17} /> Nova despesa</button>}
          </div>
          {notice && <div className="notice" role="status">{notice}<button aria-label="Fechar aviso" onClick={onDismiss}><Icon name="close" size={16} /></button></div>}
          {loading ? <div className="loading panel" role="status">Atualizando o painel…</div> : <>
            {section === "financeiro" && (
              <>
                <div className="overview-grid">
                  <BalancePanel accounts={accounts} totalCash={totalCash} onNavigate={onNavigate} />
                  <Metrics accountCount={connections.length} cards={cards} incomeDue={incomeDue} expensesPaid={expensesPaid} expensesDue={expensesDue} />
                  {history.status==="error" && <p role="alert">Falha ao consultar débitos. <button className="secondary" onClick={history.retry}>Tentar novamente</button></p>}
                  {ready && <MonthlyChart entries={ledger} />}
                </div>
                <div className="overview-bottom">
                  {ready && <Activity entries={ledger} categories={categories} />}
                  <section className="panel wallet-panel">
                    <div className="panel-head"><h2>Meus cartões</h2><button className="text-button" onClick={() => onNavigate("cartoes")}>Ver cartões <Icon name="arrow" size={15} /></button></div>
                    {cards.length ? <div className="cards-grid">{cards.slice(0, 2).map((card) => <CreditCard entries={manualEntries} key={card.id} card={card} />)}</div> : <Empty title="Nenhum cartão importado" detail="Cartões de crédito sincronizados aparecem aqui." />}
                  </section>
                </div>
              </>
            )}
            {section === "contas" && <div className="detail-grid">
              <section className="panel section-panel"><h2>Instituições conectadas</h2>
                {connections.map(bank => {
                  const linked = accounts.filter(a => a.connection_id === bank.id);
                  const linkedCards = cards.filter(c => linked.some(a => a.id === c.account_id));
                  return <details className="bank-series" key={bank.id}>
                    <summary><strong>{bank.display_name}</strong></summary>
                    {linked.filter(a => a.balance_kind !== "credit").map(a => <AccountRow key={a.id} account={a}/>)}
                    {bank.sales_summary && <SalesSummary report={bank.sales_summary} provider={bank.provider}/>}
                    {linkedCards.length ? <div className="cards-grid">{linkedCards.map(c => <CreditCard entries={manualEntries} key={c.id} card={c} onSelect={() => {setChosenCard(c.id);onNavigate("cartoes");}}/>)}</div> : bank.provider === "pluggy" && <p>Nenhum cartão de crédito importado deste banco.</p>}
                  </details>;
                })}
                {!connections.length && <Empty title="Nenhum banco sincronizado" detail="Importe uma conexão Pluggy para ver o saldo." />}
              </section>
              <div className="panel-stack">{connections.some(c => c.provider === "pluggy") ? <details className="panel bank-series"><summary>Gerenciar conexões Pluggy</summary><PluggyPanel connections={connections.filter(c => c.provider === "pluggy")} refresh={refreshAccounts}/></details> :
                <PluggyPanel connections={[]} refresh={refreshAccounts} />}
                <GatewayConnections connections={connections} refresh={refreshAccounts}/>
              </div>
            </div>}
            {(section==="planejamento" || section==="conciliacao") && (!ready ? <section className="panel" role="status">{history.status==="loading"?"Consultando o extrato…":"Dados financeiros indisponíveis."} {history.status!=="loading" && <button className="secondary" onClick={()=>{refreshAccounts();history.retry();}}>Tentar novamente</button>}</section> :
              section==="conciliacao" ? <MatchReview rows={history.rows} accounts={accounts} cards={cards} matches={matches} today={today} entries={manualEntries} refresh={refreshAccounts}/> :
              <div className="panel-stack"><Forecast cash={totalCash} planned={planned} entries={manualEntries} recurring={recurring} cards={cards} today={today}/>
                <MonthlyBudgets ledger={ledger} userId={session.user.id} categories={categories} connections={connections} today={today}/></div>)}
            {section === "avisos" && <Notices items={planned} onNavigate={onNavigate} onCard={setChosenCard}/>}
            {section === "revisao" && <ReviewQueue categories={categories} accounts={accounts} onSaved={refreshAccounts}/>}
            {section === "extrato" && <BankStatement userId={session.user.id} accounts={accounts} connections={connections}/>}
            {section === "despesas" && <div className="panel-stack">
              <a className="text-button" href="#lancar-despesa">Lançar despesa manual</a>
              <BankCommitments connections={connections} userId={session.user.id}/>
              <ExpenseExplorer accounts={accounts}/>
              <BankExpenses userId={session.user.id} accounts={accounts} cards={cards}/>
              <ExpensePage entries={manualEntries} categories={categories} {...expenseProps} />
            </div>}
            {section === "cartoes" && <div className="detail-grid"><section className="panel"><h2>Seus cartões</h2>{cards.length ? <div className="cards-grid">{cards.map((card) => <CreditCard entries={manualEntries} key={card.id} card={card} selected={card.id === activeCard?.id} onSelect={() => setChosenCard(card.id)} />)}</div> : <Empty title="Nenhum cartão importado" detail="Cartões aparecem aqui depois da sincronização das contas de crédito." />}</section><aside className="panel"><h2>Categorias de compra</h2><div className="category-chips">{[...new Set([...cardCategories, ...categories.filter((item) => item.kind === "expense").map((item) => item.name)])].map((name) => <span key={name}>{name}</span>)}</div><button className="secondary" onClick={() => onNavigate("despesas")}>Criar categoria</button></aside>{activeCard && <ManualBill key={"bill-"+activeCard.id} card={activeCard} entries={manualEntries} userId={session.user.id} refresh={refreshAccounts}/>}
            {activeCard && <CardHistory key={activeCard.id} userId={session.user.id} card={activeCard}/>}</div>}
          </>}
        </main>
        </>}
      </div>
    </div></FinanceHistory.Provider>
  );
}
