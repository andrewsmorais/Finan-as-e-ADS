"use client";
import "./connections.css";

import { useEffect, useMemo, useState } from "react";
import { InstallApp } from "./install-app";
import { Assistentes } from "./assistentes";
import { supabase } from "../lib/supabase";

import { Brand, FinanceView, Icon } from "./finance-ui";

function Login({ onSession }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function login(event) {
    event.preventDefault();
    if (!supabase) return setError("As chaves públicas do Supabase não foram configuradas neste computador.");
    setLoading(true); setError("");
    const { data, error: authError } = await supabase.auth.signInWithPassword({ email, password });
    setLoading(false);
    if (authError) return setError("Não foi possível entrar. Confira e-mail e senha.");
    onSession(data.session);
  }

  return (
    <main className="login-shell">
      <section className="login-intro">
        <Brand />
        <div className="login-message">
          <Icon name="chart" size={34} />
          <h1>Suas contas e campanhas em um só painel.</h1>
          <p>Acompanhe saldos, despesas, cartões e resultados de anúncios.</p>
        </div>
      </section>
      <section className="login-panel">
        <form onSubmit={login} className="login-form">
          <div className="login-heading"><h2>Entrar no painel</h2><p>Use seu e-mail e senha para acessar.</p></div>
          <label>E-mail<input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required placeholder="voce@exemplo.com" /></label>
          <label>Senha<input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required /></label>
          {error && <p role="alert" className="form-error">{error}</p>}
          <button className="primary" disabled={loading}>{loading ? "Entrando…" : "Entrar"}</button>
        <InstallApp/></form>
      </section>
    </main>
  );
}

async function ownedPages(table,columns,userId,orders) {
  const rows=[];
  for(let offset=0;;offset+=500) {
    let query=supabase.from(table).select(columns).eq("user_id",userId);
    for(const field of orders) query=query.order(field);
    const {data,error}=await query.range(offset,offset+499);
    if(error) return {error};
    rows.push(...data);
    if(data.length<500) return {data:rows};
  }
}

function Dashboard({ session, onLogout }) {
  const [section, setSection] = useState(() => new URLSearchParams(location.search).has("ads") ? "ads" : "financeiro");
  const [accounts, setAccounts] = useState([]);
  const [connections, setConnections] = useState([]);
  const [cards, setCards] = useState([]);
  const [recurring, setRecurring] = useState([]);
  const [categories, setCategories] = useState([]);
  const [manualEntries, setManualEntries] = useState([]);
  const [matches,setMatches]=useState([]);
  const [ledgerReady,setLedgerReady]=useState(false);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState("");
  const [categoryName, setCategoryName] = useState("");
  const [categoryKind, setCategoryKind] = useState("expense");
  const [expenseForm, setExpenseForm] = useState({ description: "", notes: "", amount: "", category_id: "", expense_group: "subscription", automatic_debit:false, recurrence_frequency:"", series_end:"", due_date: new Date().toISOString().slice(0, 10) });

  async function loadData(background = false) {
    if (!supabase) return;
    if (!background) setLoading(true);
    const [profileResult, accountsResult, cardsResult, recurringResult, categoriesResult, entriesResult, matchesResult, connectionsResult] = await Promise.all([
      supabase.from("profiles").select("user_id").eq("user_id", session.user.id).maybeSingle(),
      supabase.from("financial_accounts").select("id,connection_id,name,account_type,balance_kind,current_balance,available_balance").order("name"),
      supabase.from("cards").select("id,account_id,name,brand,last4,credit_limit,available_credit,closing_day,due_day,bill_due_on,reported_bills,additional_ends").order("name"),
      supabase.from("recurring_expenses").select("id,name,expected_amount,frequency,start_date,end_date,next_due_date,is_active,category_id").eq("is_active", true).order("next_due_date", { ascending: true }),
      supabase.from("categories").select("id,name,kind").order("name"),
      ownedPages("manual_entries","id,invoice_account_id,description,notes,automatic_debit,is_recurring,recurrence_frequency,series_start,series_end,amount,entry_type,expense_group,due_date,paid_at,is_paid,category_id,created_at",session.user.id,["due_date","id"]),
      ownedPages("finance_matches","movement,target,kind,accepted,settled_total",session.user.id,["movement","kind","target"]),
      supabase.from("financial_connections").select("id,provider,external_item_id,display_name,last_synced_at,sales_summary").in("provider",["pluggy","cakto","asaas"]).eq("status","active").order("display_name")
    ]);
    if (!profileResult.data) await supabase.from("profiles").upsert({ user_id: session.user.id, timezone: "America/Sao_Paulo" });
    const linkedBanks = (connectionsResult.data || []).map(c => c.display_name.trim().toLowerCase() === "itau" ? {...c,display_name:"Itaú"} : c);
    const banks = new Map(linkedBanks.map(c => [c.id, c.display_name]));
    const linkedAccounts = (accountsResult.data || []).map(a => ({...a, institution: banks.get(a.connection_id)}));
    const accountsById = new Map(linkedAccounts.map(a => [a.id, a]));
    setAccounts(linkedAccounts);
    setCards((cardsResult.data || []).map(c => ({...c, institution: accountsById.get(c.account_id)?.institution})));
    setRecurring(recurringResult.data || []); setCategories(categoriesResult.data || []); setManualEntries(entriesResult.data || []);
    setLoading(false);
    setConnections(linkedBanks);
    setMatches(matchesResult.data || []);
    const complete = ![connectionsResult,accountsResult,cardsResult,recurringResult,categoriesResult,entriesResult,matchesResult].some(result => result.error);
    setLedgerReady(complete);
    if (!complete) setNotice("Não foi possível carregar todas as contas. Atualize a página para tentar novamente.");
    return complete;
  }

  useEffect(() => { loadData(); }, []);

  const cashAccounts = useMemo(() => accounts.filter((item) => item.balance_kind === "cash"), [accounts]);
  const totalCash = cashAccounts.reduce((sum, item) => sum + Number(item.available_balance ?? item.current_balance ?? 0), 0);
  const incomeDue = manualEntries.filter((item) => item.entry_type === "income" && !item.is_paid).reduce((sum, item) => sum + Number(item.amount), 0);

  async function addCategory(event) {
    event.preventDefault();
    if (!categoryName.trim()) return;
    const { data, error } = await supabase.from("categories").insert({ user_id: session.user.id, name: categoryName.trim(), kind: categoryKind }).select("id,name,kind").single();
    if (error) return setNotice("Não foi possível criar esta categoria. Talvez ela já exista.");
    setCategories(current => [...current,data].sort((a,b) => a.name.localeCompare(b.name,"pt-BR")));
    if (data.kind === "expense") setExpenseForm(current => ({...current,category_id:data.id}));
    setCategoryName(""); setNotice("Categoria criada.");
  }

  async function addExpense(event) {
    event.preventDefault();
    const payload = { ...expenseForm, user_id: session.user.id, entry_type: "expense", is_recurring:Boolean(expenseForm.recurrence_frequency),
      recurrence_frequency:expenseForm.recurrence_frequency || null,series_start:expenseForm.recurrence_frequency?expenseForm.due_date:null,series_end:expenseForm.recurrence_frequency?(expenseForm.series_end || null):null, amount: Number(expenseForm.amount || 0), category_id: expenseForm.category_id || null };
    const { error } = await supabase.from("manual_entries").insert(payload);
    if (error) return setNotice("Confira os dados da despesa e tente novamente.");
    setNotice("Despesa adicionada ao seu planejamento.");
    setExpenseForm((current) => ({ ...current, description: "", notes: "", amount: "" }));
    loadData();
  }

  async function markAsPaid(entry) {
    const { error } = await supabase.rpc("pay_planned_expense",{entry:entry.id});
    if (error) return setNotice("Não foi possível atualizar este lançamento.");
    setNotice("Despesa marcada como paga."); loadData();
  }

  return (
    <FinanceView
      session={session}
      onLogout={onLogout}
      section={section}
      onNavigate={setSection}
      accounts={accounts}
      connections={connections}
      refreshAccounts={() => loadData(true)}
      cards={cards}
      categories={categories}
      manualEntries={manualEntries}
      totalCash={totalCash}
      incomeDue={incomeDue}
      matches={matches} ledgerReady={ledgerReady}
      recurring={recurring}
      loading={loading}
      notice={notice}
      onDismiss={() => setNotice("")}
      expenseForm={expenseForm}
      setExpenseForm={setExpenseForm}
      onAddExpense={addExpense}
      onMarkPaid={markAsPaid}
      categoryName={categoryName}
      setCategoryName={setCategoryName}
      categoryKind={categoryKind}
      setCategoryKind={setCategoryKind}
      onAddCategory={addCategory}
    />
  );
}

export default function Home() {
  const [session, setSession] = useState(null);
  const [checked, setChecked] = useState(false);
  useEffect(() => {
    if (!supabase) return setChecked(true);
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); setChecked(true); });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => setSession(nextSession));
    return () => listener.subscription.unsubscribe();
  }, []);
  if (!checked) return <main className="boot">Abrindo seu painel…</main>;
  if (!session) return <Login onSession={setSession} />;
  const assistant=new URLSearchParams(window.location.search).get("assistente");
  if(assistant)return <Assistentes key={session.user.id} authorize={assistant==="autorizar"} />;
  return <Dashboard key={session.user.id} session={session} onLogout={() => supabase.auth.signOut()} />;
}
