import {searchable} from "./imported-expenses.mjs";

export const statementTypes = {
  card:"Cartão de crédito", financing:"Financiamento", boleto:"Boleto",
  pix:"Pix", transfer:"Transferência entre contas", other:"Outros lançamentos"
};

export function statementChannels(row,account) {
  const meta=row.source_details || {};
  const structured=searchable([meta.method,meta.operationType].filter(Boolean).join(" ")).replace(/_/g," ");
  const description=searchable(row.description);
  const tags=[];
  if (account?.balance_kind==="credit") tags.push("card");
  if (/\b(financiamentos?|financ|financings?)\b/.test([description,structured,searchable(meta.category),searchable(row.assigned_category)].join(" "))) tags.push("financing");
  function rail(text) {
    if (/\bpix\b/.test(text)) return "pix";
    if (/\b(boleto|bank slip|bank slip payment)\b/.test(text)) return "boleto";
    if (/\b(ted|doc|tef|transferencias?|transfers?|wire transfer)\b/.test(text)) return "transfer";
    return null;
  }
  const method=rail(searchable(meta.method).replace(/_/g," ")) || (meta.boleto?"boleto":null) || rail(structured) || rail(description);
  if (method) tags.push(method);
  return tags.length ? tags : ["other"];
}

export function cardSuffix(value) {
  return String(value ?? "").trim().match(/(\d{4})$/)?.[1] || null;
}

export function summarizeCard(card,history,today) {
  const ends=new Map();
  const currentMonth=today.slice(0,7);
  let cents=0,unidentified=0;
  function add(end,source) {
    if (end && !ends.has(end)) ends.set(end,{end,source,cents:0});
  }
  add(card.last4,"Principal");
  for(const end of card.additional_ends || []) add(end,"Adicional informado");
  for(const r of history) {
    if(r.account_id!==card.account_id) continue;
    const end=r.source_details?.cardLast4;
    add(end,"Identificado no extrato");
    const day=r.occurred_at.slice(0,10);
    if(r.is_pending || r.amount>=0 || day>today || !day.startsWith(currentMonth) ||
      /^(PAGAMENTO_FATURA|ESTORNO)$/i.test(r.source_details?.operationType || "")) continue;
    const amount=Math.round(Math.abs(r.amount)*100);
    cents+=amount;
    if(end) ends.get(end).cents+=amount; else unidentified+=amount;
  }
  return {cents,unidentified,ends:[...ends.values()]};
}
