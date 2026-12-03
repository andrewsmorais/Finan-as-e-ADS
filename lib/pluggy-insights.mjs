import {createHash} from "node:crypto";
import {identifyExpenses, installmentInfo, searchable, merchantSeriesName, recurrenceCadence} from "./imported-expenses.mjs";

function loanDetails(row) {
  const installments = row.installments || {};
  return {
    id:row.id, name:row.productName, kind:row.kind, currency:row.currencyCode,
    amount:row.contractAmount, outstanding:row.payments?.contractOutstandingBalance,
    start:row.contractDate?.slice(0,10), due:row.dueDate?.slice(0,10), cet:row.CET,
    paid:installments.paidInstallments, remaining:installments.dueInstallments, overdue:installments.pastDueInstallments,
    payments:(row.payments?.releases || []).map(p=>({date:p.paidDate?.slice(0,10), amount:p.paidAmount, currency:p.currencyCode})),
    scheduled:(installments.balloonPayments || []).map(p=>({date:p.dueDate?.slice(0,10), amount:p.amount?.value, currency:p.amount?.currencyCode}))
  };
}

export function subscriptionCandidates(accounts, remote, today) {
  const rows = accounts.flatMap(a=>a.transactions.filter(t=>t.amount<0 && !t.pending && t.date.slice(0,10)<=today)
    .map(t=>({id:t.id,account_id:a.id,amount:t.amount,occurred_at:t.date,description:t.description,source_details:t.details})));
  const groups = identifyExpenses(rows,accounts.map(a=>({id:a.id,balance_kind:a.kind})),today);
  const excluded = new Set(groups.filter(g=>!["possible","subscription"].includes(g.type)).flatMap(g=>g.rows.map(r=>r.id)));
  const byId = new Map(rows.filter(r=>!excluded.has(r.id) && !(installmentInfo(r).installments>1)).map(r=>[r.id,r]));
  const candidates = new Map();
  function add(row, provider) {
    if (!byId.has(row.id)) return;
    const name = row.source_details?.merchant || row.description;
    const hash=label=>createHash("sha256").update(JSON.stringify([row.account_id,label])).digest("hex");
    const key=hash(merchantSeriesName(name));
    if (!candidates.has(key)) candidates.set(key,{key,name,source:"history",rows:new Map(),aliases:new Set()});
    const candidate = candidates.get(key);
    candidate.aliases.add(hash(searchable(name)));
    if (provider) candidate.source = "pluggy";
    candidate.rows.set(row.id,row);
  }
  for (const g of groups) if (["possible","subscription"].includes(g.type)) for (const r of g.rows) add(r,false);
  for (const suggestion of remote) {
    if (!(suggestion.averageAmount<0) || !Array.isArray(suggestion.occurrences)) continue;
    for (const id of suggestion.occurrences) if (byId.has(id)) add(byId.get(id),true);
  }
  return [...candidates.values()].map(c=>{
    const charges = [...c.rows.values()].sort((a,b)=>b.occurred_at.localeCompare(a.occurred_at));
    return {key:c.key, aliases:[...c.aliases], cadence:recurrenceCadence(charges), name:c.name, source:c.source, count:charges.length, last:charges[0].occurred_at.slice(0,10),
      average:charges.reduce((sum,r)=>sum+Math.round(-100*r.amount),0)/charges.length/100,
      charges:charges.map(r=>({date:r.occurred_at.slice(0,10),amount:-r.amount}))};
  });
}

export async function collectInsights({itemId,apiKey,accounts,today,fetchImpl,signal}) {
  async function query(url,options={}) {
    const response = await fetchImpl(url,{...options,cache:"no-store",redirect:"error",
      signal:AbortSignal.any([signal,AbortSignal.timeout(9000)]),
      headers:{"X-API-KEY":apiKey,"Content-Type":"application/json"}});
    if (!response.ok) throw Object.assign(new Error("Pluggy"),{status:response.status});
    return response.json();
  }
  async function readLoans() {
    const contracts = new Map();
    for (let page=1; ;page++) {
      const data = await query("https://api.pluggy.ai/loans?"+new URLSearchParams({itemId,page:String(page)}));
      if (!Array.isArray(data.results) || !Number.isInteger(data.totalPages)) throw new Error("Lista incompleta");
      for (const loan of data.results) {
        if (!loan.id || loan.itemId!==itemId || !loan.productName || !/^[A-Z]{3}$/.test(loan.currencyCode)) throw new Error("Contrato inválido");
        if (contracts.has(loan.id)) throw new Error("Página repetida");
        contracts.set(loan.id,loanDetails(loan));
      }
      if (page>=data.totalPages) return [...contracts.values()];
    }
  }
  async function readRecurring() {
    const data = await query("https://enrichment-api.pluggy.ai/recurring-payments",{method:"POST",body:JSON.stringify({itemId})});
    if (!Array.isArray(data.recurringPayments)) throw new Error("Análise incompleta");
    return data.recurringPayments;
  }
  const [loans,recurring] = await Promise.allSettled([readLoans(),readRecurring()]);
  function status(result) {
    if (result.status==="fulfilled") return "ok";
    return [401,403,404,422].includes(result.reason?.status) ? "unavailable" : "error";
  }
  return {loans:loans.value,loanStatus:status(loans),recurringStatus:status(recurring),
    candidates:subscriptionCandidates(accounts,recurring.value || [],today)};
}
