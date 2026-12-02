import {searchable} from "./imported-expenses.mjs";

export const brazilDay = () => new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Sao_Paulo"}).format(new Date());
const day = r => r.occurred_at.slice(0,10);
export function isAutomatic(row) {
  return Boolean(row.source_details?.automaticDebit || /\b(debito automatico|deb automatico|deb auto)\b/.test(searchable(row.description)));
}
export function cardBills(card,entries) {
  const reported=card.reported_bills || [];
  const dates=new Set(reported.map(b=>b.due));
  const manual=entries.filter(e=>e.invoice_account_id && e.invoice_account_id===card.account_id && !dates.has(e.due_date));
  return [...reported,...manual.map(e=>({id:e.id,due:e.due_date,amount:Number(e.amount),remaining:e.is_paid?0:Number(e.amount),manual:true}))]
    .sort((a,b)=>a.due.localeCompare(b.due));
}
export function plannedExpenses({cards,entries,recurring,rows,accounts,today}) {
  const accountById=new Map(accounts.map(a=>[a.id,a]));
  const cash = new Set(accounts.filter(a=>a.balance_kind==="cash").map(a=>a.id));
  const bills = cards.flatMap(card=>cardBills(card,entries).filter(b=>b.due>=today && b.remaining>0).map(b=>({
    key:"bill:"+b.id,name:[card.institution,card.name].filter(Boolean).join(" · "),due:b.due,amount:b.remaining,section:"cartoes",cardId:card.id,bank:accountById.get(card.account_id)?.connection_id
  })));
  const scheduled = rows.filter(r=>cash.has(r.account_id) && r.amount<0 && isAutomatic(r) &&
    (day(r)>today || (day(r)===today && r.is_pending))).map(r=>({
    key:r.id,name:r.description,due:day(r),amount:Math.abs(r.amount),section:"extrato",automatic:true,bank:accountById.get(r.account_id)?.connection_id
  }));
  const manual = entries.filter(e=>e.entry_type==="expense" && !e.is_paid && !e.invoice_account_id).map(e=>({
    key:e.id,name:e.description,due:e.due_date,amount:Number(e.amount),section:"despesas",automatic:e.automatic_debit
  }));
  const series = recurring.filter(r=>r.is_active && r.next_due_date && (!r.end_date || r.next_due_date<=r.end_date)).map(r=>({
    key:r.id,name:r.name,due:r.next_due_date,amount:Number(r.expected_amount),section:"despesas"
  }));
  const unmatched = scheduled.slice();
  for (const e of manual.filter(x=>x.automatic)) {
    const index=unmatched.findIndex(s=>s.due===e.due && s.amount===e.amount && searchable(s.name)===searchable(e.name));
    if(index>=0) unmatched.splice(index,1);
  }
  // A scheduled account debit can be the settlement of the card bill already counted.
  for (const bill of bills) {
    const matches=unmatched.filter(e=>bill.bank && e.bank===bill.bank && e.due===bill.due && e.amount===bill.amount && /\bfatura\b/.test(searchable(e.name)));
    if(matches.length===1) unmatched.splice(unmatched.indexOf(matches[0]),1);
  }
  return [...manual,...bills,...unmatched,...series].sort((a,b)=>a.due.localeCompare(b.due));
}
export function upcomingTotal(items,today) {
  return items.filter(e=>e.due>=today).reduce((cents,e)=>cents+Math.round(e.amount*100),0)/100;
}
