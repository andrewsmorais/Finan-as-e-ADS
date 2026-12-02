export const groups = {
  subscription: "Assinaturas e serviços", financing: "Financiamentos", loan: "Empréstimos",
  bill: "Faturas pagas", installment: "Compras parceladas", possible: "Possíveis recorrências"
};

const normalize = text => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
export const searchable = value => normalize(String(value || ""));

export function spendingCategory(row) {
  const details = row.source_details || {};
  const category = searchable(details.category);
  const merchant = searchable([details.merchant, row.description].join(" "));
  if ([5541,5542].includes(Number(details.mcc)) || /\b(gas stations?|fuel|combustiveis|gasolina|abastecimento)\b/.test(category) ||
      /\b(posto(?! (de )?(saude|atendimento|policia|fiscal|correios))|auto\s?posto|petroposto|combustiveis|gasolina)\b/.test(merchant)) return "Abastecimento / postos de gasolina";
  if (details.category && !/^(other|others|unknown|uncategorized|sem categoria)$/.test(category)) return details.category;
  if (/\b(fatura|pagto cartao)\b/.test(merchant)) return "Fatura de cartão";
  if (/\b(pix|ted|transferencia)\b/.test(merchant)) return "Transferências";
  if (/\b(mercado livre|shopee|marketplace)\b/.test(merchant)) return "Compras online";
  if (/\b(supermercado|atacadao|hortifruti)\b/.test(merchant)) return "Supermercado";
  if (/\b(restaurante|lanchonete|padaria|ifood|pizzaria)\b/.test(merchant)) return "Alimentação";
  if (/\b(netflix|spotify|assinatura|mensalidade)\b/.test(merchant)) return "Assinaturas";
  return "Sem categoria";
}
const daysBetween = (a, b) => (Date.parse(b.slice(0,10)) - Date.parse(a.slice(0,10))) / 86400000;

function classify(row, text, credit) {
  const category = normalize(row.source_details?.category || "");
  if (row.source_details?.creditType === "LOAN" || /\b(pag(?:amento|to)? (?:de )?emprestimo|parcela (?:de )?emprestimo|emprestimo consignado)\b/.test(text)) return "loan";
  if (/\b(pag(?:amento|to)? (?:de )?financ(?:iamento)?|parcela (?:de )?financiamento|financiamento (?:imobiliario|veicular|de veiculo))\b/.test(text)) return "financing";
  if (!credit && /\b(pag(?:amento|to)? (?:de |da )?fatura|fatura (?:do )?cartao)\b/.test(text)) return "bill";
  if (row.source_details?.installments > 1 || (credit && /\bparc(?:ela)?\.?\s*\d{1,2}\s*(?:\/|de)\s*\d{1,2}\b/.test(text))) return "installment";
  if (/\b(assinatura|mensalidade|netflix|spotify|icloud|prime video|youtube premium|disney plus|banda larga)\b/.test(text) || /\b(subscriptions?|streaming|internet provider)\b/.test(category)) return "subscription";
  return null;
}

function monthly(rows) {
  if (rows.length < 3) return false;
  // Use the latest three charges. Frequent shopping and generic transfer labels
  // are insufficient evidence of a monthly commitment.
  const [a,b,c] = rows.slice(-3);
  const amounts = [a,b,c].map(r => Math.abs(Number(r.amount)));
  return [daysBetween(a.occurred_at,b.occurred_at), daysBetween(b.occurred_at,c.occurred_at)]
    .every(n => n >= 25 && n <= 35) && Math.max(...amounts) <= 1.12 * Math.min(...amounts);
}

export function identifyExpenses(transactions, accounts, today) {
  const accountsById = new Map(accounts.map(a => [a.id,a]));
  const series = new Map();
  for (const row of transactions) {
    if (row.amount >= 0 || row.is_pending || row.occurred_at.slice(0,10) > today) continue;
    const text = normalize(row.description);
    const type = classify(row, text, accountsById.get(row.account_id)?.balance_kind === "credit");
    const merchant = searchable(row.source_details?.merchant);
    const name = (merchant && (!type || type === "subscription") ? merchant : text)
      .replace(/\bparc(?:ela)?\.?\s*\d{1,2}\s*(?:\/|de)\s*\d{1,2}\b/g,"").trim();
    if (!type && (name.length < 4 || /\b(pix|ted|saque|transferencia|boleto|estorno|juros)\b/.test(name) ||
      /^(compra|debito|pagamento|lancamento bancario)( (no|em|de|com) (cartao|debito|credito))?$/.test(name))) continue;
    const key = JSON.stringify([row.account_id,type,type === "financing" ? name.replace(/\s+\d{1,2}\/\d{1,2}$/,"") : name]);
    if (!series.has(key)) series.set(key,{key,type,accountId:row.account_id,rows:[]});
    series.get(key).rows.push(row);
  }
  const found = [];
  for (const group of series.values()) {
    group.rows.sort((a,b) => a.occurred_at.localeCompare(b.occurred_at));
    if (!group.type && !monthly(group.rows)) continue;
    group.type ||= "possible";
    group.rows.reverse();
    group.latest = group.rows[0];
    found.push(group);
  }
  return found.sort((a,b) => b.latest.occurred_at.localeCompare(a.latest.occurred_at));
}
