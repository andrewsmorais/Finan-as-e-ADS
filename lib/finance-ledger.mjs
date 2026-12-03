import { searchable, spendingCategory } from "./imported-expenses.mjs";
import { statementChannels } from "./statement-types.mjs";

const cents = value => Math.round(Number(value) * 100);
const dateOf = row => row.occurred_at.slice(0,10);
const distance = (a,b) => Math.abs(Date.parse(a)-Date.parse(b))/86400000;
const posted = (row,today) => !row.is_pending && dateOf(row)<=today;
const signature = (row,kind,target) => JSON.stringify([row,kind,target]);

function invoicePayment(row) {
  const meta=row.source_details || {};
  const text=searchable([meta.operationType,meta.category,row.description].join(" ")).replace(/_/g," ");
  return /\b(credit card payment|pagamento (?:de |da )?fatura|pagto (?:de |da )?fatura|pagto cartao)\b/.test(text);
}

export function settledCards(cards,matches) {
  const paid=new Map(matches.filter(m=>m.accepted && m.kind==="invoice").map(m=>[m.target,Number(m.settled_total)]));
  return cards.map(c=>({...c,reported_bills:(c.reported_bills || []).map(b=>{
    const amount=paid.get(c.id+"/"+b.id);
    return amount>0 ? {...b,remaining:Math.min(b.remaining,Math.max(0,(cents(b.amount)-cents(amount))/100))} : b;
  })}));
}

export function reportingEntries({rows,accounts,matches,entries,categories,today}) {
  const linkedManual=new Map(), manualIds=new Set(), excluded=new Set();
  const manual=new Map(entries.map(e=>[e.id,e]));
  for(const m of matches.filter(m=>m.accepted)) {
    if(m.kind==="manual") {linkedManual.set(m.movement,manual.get(m.target));manualIds.add(m.target);}
    else {excluded.add(m.movement);if(m.kind==="transfer") excluded.add(m.target);}
  }
  const labels=new Map(categories.map(c=>[c.id,c.name]));
  const result=entries.filter(e=>!manualIds.has(e.id) && !e.invoice_account_id).map(e=>({...e,category:labels.get(e.category_id)||"Sem categoria"}));
  const byAccount=new Map(accounts.map(a=>[a.id,a]));
  for(const r of rows) {
    if(!posted(r,today) || excluded.has(r.id) || !Number(r.amount)) continue;
    const account=byAccount.get(r.account_id), entry=linkedManual.get(r.id);
    if(entry?.invoice_account_id || invoicePayment(r)) continue;
    const refund=r.amount>0 && /\b(estorno|refund|reembolso)\b/.test(searchable([r.source_details?.operationType,r.description].join(" ")).replace(/_/g," "));
    if(account?.balance_kind==="credit" && r.amount>0 && !refund) continue;
    result.push({id:"bank-"+r.id,description:entry?.description || r.description,due_date:dateOf(r),created_at:r.occurred_at,
      entry_type:r.amount>0 && !refund?"income":"expense",amount:refund?-Number(r.amount):Math.abs(r.amount),is_paid:true,
      category:labels.get(entry?.category_id) || spendingCategory(r),bank:account?.connection_id,notes:account?.institution});
  }
  return result;
}

export function matchSuggestions({rows,accounts,cards,entries,matches,today}) {
  const byAccount=new Map(accounts.map(a=>[a.id,a])), used=new Set(), targets=new Set(), reviewed=new Set();
  for(const m of matches) {
    reviewed.add(signature(m.movement,m.kind,m.target));
    if(!m.accepted) continue;
    used.add(m.movement);targets.add(m.kind+"/"+m.target);
    if(m.kind==="transfer") used.add(m.target);
  }
  const bankRows=rows.filter(r=>posted(r,today) && !used.has(r.id));
  const byAmount=new Map();
  function index(amount,target) {
    const key=cents(amount);
    if(!byAmount.has(key)) byAmount.set(key,[]);
    byAmount.get(key).push(target);
  }
  for(const e of entries) index(e.entry_type==="expense"?-e.amount:e.amount,{kind:"manual",id:e.id,date:e.paid_at?.slice(0,10)||e.due_date,name:e.description});
  for(const c of cards) for(const b of c.reported_bills || []) if(b.remaining>0 && b.id) index(-b.remaining,{kind:"invoice",id:c.id+"/"+b.id,date:b.due,name:"Fatura · "+(c.institution || c.name)});
  function transfer(r) {
    const a=byAccount.get(r.account_id);
    return a?.balance_kind==="cash" && statementChannels(r,a).some(t=>t==="pix" || t==="transfer");
  }
  for(const r of bankRows) if(r.amount>0 && transfer(r)) index(-r.amount,{kind:"transfer",id:r.id,date:dateOf(r),name:r.description,bank:byAccount.get(r.account_id)?.institution,account:r.account_id});
  const result=[];
  for(const r of bankRows) for(const candidate of byAmount.get(cents(r.amount)) || []) {
    const {kind,id,date,account}=candidate;
    if(targets.has(kind+"/"+id) || reviewed.has(signature(r.id,kind,id))) continue;
    if(distance(date,dateOf(r))>(kind==="transfer"?2:7)) continue;
    if(kind==="transfer" && (account===r.account_id || !transfer(r))) continue;
    if(kind==="invoice" && (byAccount.get(r.account_id)?.balance_kind!=="cash" || !invoicePayment(r))) continue;
    result.push({row:r,bank:byAccount.get(r.account_id)?.institution,target:candidate});
  }
  return result.sort((a,b)=>b.row.occurred_at.localeCompare(a.row.occurred_at));
}

export function paidThisMonth({rows,accounts,matches,entries,today}) {
  const cash=new Set(accounts.filter(a=>a.balance_kind==="cash").map(a=>a.id));
  const transfers=new Set(matches.filter(m=>m.accepted && m.kind==="transfer").map(m=>m.movement));
  const linked=new Set(matches.filter(m=>m.accepted && m.kind==="manual").map(m=>m.target));
  const month=today.slice(0,7);
  let total=0;
  for(const r of rows) if(posted(r,today) && dateOf(r).startsWith(month) && cash.has(r.account_id) && r.amount<0 && !transfers.has(r.id)) total+=cents(-r.amount);
  for(const e of entries) if(e.is_paid && e.entry_type==="expense" && !linked.has(e.id) && (e.paid_at?.slice(0,10)||e.due_date).startsWith(month)) total+=cents(e.amount);
  return total/100;
}

export function periodTotals(entries,month,bank="") {
  let income=0,expense=0;
  const spending=new Map();
  for(const e of entries) {
    if(!e.is_paid || !(e.paid_at?.slice(0,10)||e.due_date).startsWith(month) || (bank && bank!==e.bank)) continue;
    if(e.entry_type==="income") income+=cents(e.amount);
    else {expense+=cents(e.amount);spending.set(e.category,(spending.get(e.category)||0)+cents(e.amount));}
  }
  return {income:income/100,expense:expense/100,spending};
}

function nextDue(date,frequency,anchor) {
  const [y,m,d]=date.split("-").map(Number);
  if(frequency==="weekly") return new Date(Date.UTC(y,m-1,d+7)).toISOString().slice(0,10);
  if(frequency!=="monthly" && frequency!=="yearly") return null;
  const target=m-1+(frequency==="yearly"?12:1);
  return new Date(Date.UTC(y,target,Math.min(Number(anchor.slice(-2)),new Date(Date.UTC(y,target+1,0)).getUTCDate()))).toISOString().slice(0,10);
}

export function cashForecast({cash,planned,entries,recurring,until}) {
  let income=0,expense=0;
  const manual=new Map(entries.map(e=>[e.id,e])), schedules=new Map(recurring.map(r=>[r.id,r]));
  function add(due,value,type,frequency,end,anchor) {
    while(due && due<=until && (!end || due<=end)) {
      if(type==="income") income+=cents(value); else expense+=cents(value);
      due=nextDue(due,frequency,anchor);
    }
  }
  for(const p of planned) {
    const e=manual.get(p.key),r=schedules.get(p.key);
    add(p.due,p.amount,"expense",e?.is_recurring?e.recurrence_frequency:r?.frequency,e?.series_end || r?.end_date,e?.series_start || r?.start_date || p.due);
  }
  for(const e of entries) if(e.entry_type==="income" && !e.is_paid) add(e.due_date,e.amount,"income",e.is_recurring && e.recurrence_frequency,e.series_end,e.series_start || e.due_date);
  return {income:income/100,expense:expense/100,balance:(cents(cash)+income-expense)/100};
}
