import assert from "node:assert/strict";
import test from "node:test";
import {cashForecast,matchSuggestions,paidThisMonth,periodTotals,reportingEntries,settledCards} from "./finance-ledger.mjs";
import {subscriptionCandidates} from "./pluggy-insights.mjs";

const today="2026-02-28", date="2026-02-06";
const accounts=[{id:"a",balance_kind:"cash",connection_id:"bank"},{id:"b",balance_kind:"cash"},{id:"c",balance_kind:"credit",connection_id:"bank"}];
const tx=(id,account_id,amount,description)=>({id,account_id,amount,description,occurred_at:date});
const rows=[tx("out","a",-50,"Pix enviado"),tx("in","b",50,"Pix recebido"),tx("rent","a",-100,"Aluguel"),tx("card","c",-20,"Mercado"),tx("bill","a",-15,"Pagamento da fatura"),tx("refund","c",4,"Estorno Mercado"),tx("cardbill","c",15,"Pagamento de fatura")];
const entries=[{id:"e",entry_type:"expense",description:"Aluguel",amount:100,due_date:date,is_paid:true}];
const cards=[{id:"card",reported_bills:[{id:"feb",amount:20,remaining:15,due:date}]}];
const data={today,accounts,entries,rows,cards,categories:[],matches:[]};
test("a revisão remove pares do resultado e preserva compras, estornos e saídas de caixa",()=>{
  const proposed=matchSuggestions(data);
  assert.deepEqual(proposed.map(r=>r.target.kind).sort(),["invoice","manual","transfer"]);
  const matches=proposed.map(p=>({movement:p.row.id,target:p.target.id,kind:p.target.kind,accepted:true,settled_total:p.target.kind==="invoice"?20:null}));
  const monthly=periodTotals(reportingEntries({...data,matches}),"2026-02");
  assert.equal(monthly.income,0);assert.equal(monthly.expense,116);
  assert.equal(paidThisMonth({...data,matches}),115);
  assert.equal(settledCards(cards,matches)[0].reported_bills[0].remaining,0);
  const changed=[{...cards[0],reported_bills:[{...cards[0].reported_bills[0],amount:25,remaining:5}]}];
  assert.equal(settledCards(changed,matches)[0].reported_bills[0].remaining,5);
  assert.equal(matchSuggestions({...data,matches}).length,0);
  assert.equal(matchSuggestions({...data,matches:[{movement:"rent",kind:"manual",target:"e",accepted:false}]}).length,2);
  assert.equal(matchSuggestions({...data,rows:[rows[0],{...rows[1],account_id:"a"}]}).length,0);
});
test("projeção preserva dia 31, data final, vencidos em aberto e dinheiro a receber",()=>{
  const rent={...entries[0],due_date:"2026-01-31",series_start:"2026-01-31",series_end:"2026-03-31",is_recurring:true,recurrence_frequency:"monthly",is_paid:false};
  const result=cashForecast({cash:500,entries:[rent,{...rent,id:"income",is_recurring:false,amount:70,entry_type:"income"}],planned:[{key:"e",amount:100,due:rent.due_date}],recurring:[],until:"2026-04-30"});
  assert.deepEqual(result,{income:70,expense:300,balance:270});
});
test("recorrências aceitam variações de referência e exigem evidência de frequência",()=>{
  function candidates(dates,description="Clube Oficina") {
    return subscriptionCandidates([{id:"a",kind:"cash",transactions:dates.map((date,i)=>({id:String(i),amount:-30,description:description+" #"+(1000+i),date}))}],[],"2026-12-31");
  }
  for(const [cadence,dates] of [["semanal",["2026-02-02","2026-02-09","2026-02-16","2026-02-23"]],["mensal",["2026-01-01","2026-02-01","2026-03-01"]],["trimestral",["2026-01-01","2026-04-01","2026-07-01"]],["anual",["2024-02-28","2025-02-28","2026-02-28"]]]) {
    const [s]=candidates(dates);assert.equal(s.cadence,cadence);assert.equal(s.aliases.length,dates.length);
  }
  assert.equal(candidates(["2026-01-01","2026-01-02","2026-03-01"]).length,0);
  assert.equal(candidates(["2026-01-01","2026-02-01","2026-03-01"],"Pix enviado").length,0);
});
