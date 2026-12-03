import { collectInsights } from "./pluggy-insights.mjs";
import { cardSuffix } from "./statement-types.mjs";
import { createHmac } from "node:crypto";

export class SyncError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

export const isUuid = value => typeof value === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);

function requireData(ok) {
  if (!ok) throw new SyncError("A Pluggy devolveu dados incompletos. Tente sincronizar novamente.");
}

function date(value) {
  requireData(typeof value === "string" && Number.isFinite(Date.parse(value)));
  return new Date(value).toISOString();
}

function transaction(row, account, identityKey) {
  requireData(row.accountId === account.id && isUuid(row.id));
  const amount = row.currencyCode === account.currencyCode ? row.amount : row.amountInAccountCurrency;
  requireData(Number.isFinite(amount) && ["CREDIT", "DEBIT"].includes(row.type));
  const debit = row.type === "DEBIT";
  const party = row.merchant?.cnpj || (debit && row.paymentData?.receiver?.documentNumber?.value);
  const digits = typeof party === "string" ? party.replace(/[.\s/-]/g,"") : "";
  return {
    id: row.id, description: row.description || "Lançamento bancário",
    amount: debit ? -Math.abs(amount) : Math.abs(amount),
    kind: account.type === "CREDIT" && !debit ? "unclassified" : debit ? "expense" : "income",
    date: date(row.date), pending: row.status === "PENDING",
    details: {
      partyKey: /^(?:\d{11}|\d{14})$/.test(digits) ? createHmac("sha256",identityKey).update(digits).digest("hex") : undefined,
      purchaseDate: row.creditCardMetadata?.purchaseDate?.slice(0,10),
      billId: row.creditCardMetadata?.billId,
      automaticDebit: debit && account.type === "BANK" && /\b(d[eé]bito autom[aá]tico|automatic debit|direct debit)\b/i.test([row.operationType,row.paymentData?.paymentMethod,row.description].join(" ").replace(/_/g," ")) || undefined,
      method: row.paymentData?.paymentMethod || undefined,
      operationType: row.operationType || undefined,
      boleto: row.paymentData?.boletoMetadata ? true : undefined,
      cardLast4: account.type==="CREDIT" ? cardSuffix(row.creditCardMetadata?.cardNumber) || undefined : undefined,
      category: row.category || undefined,
      merchant: row.merchant?.name || row.merchant?.businessName || undefined,
      mcc: row.creditCardMetadata?.payeeMCC,
      installment: row.creditCardMetadata?.installmentNumber,
      installments: row.creditCardMetadata?.totalInstallments,
      creditType: row.creditCardMetadata?.otherCreditsType
    }
  };
}

export async function collectItem({ itemId, clientId, clientSecret, fetchImpl = fetch }) {
  const signal = AbortSignal.timeout(100000);
  async function request(path, options, optional = false) {
    const response = await fetchImpl("https://api.pluggy.ai" + path, {
      ...options, cache: "no-store", redirect: "error", signal
    });
    if (!response.ok) {
      if (optional && [400,403,404,422].includes(response.status)) return null;
      if (response.status === 404) throw new SyncError("Item não encontrado. Confira o Item ID e a aplicação Pluggy.", 404);
      if (response.status === 429) throw new SyncError("A Pluggy pediu uma pausa. Tente novamente em alguns minutos.", 429);
      throw new SyncError("A Pluggy não autorizou ou não concluiu a consulta. Confira as credenciais e o estado da conexão.");
    }
    return response.json();
  }
  const { apiKey } = await request("/auth", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ clientId, clientSecret })
  });
  requireData(typeof apiKey === "string" && apiKey.length > 0);
  const get = path => request(path, { headers: { "X-API-KEY": apiKey } });
  const today = new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Sao_Paulo"}).format(new Date());
  async function loadBills(account) {
    const reported = account.creditData?.balanceDueDate?.slice(0,10);
    const bills = new Map();
    const datesWithoutAmounts = [];
    for (let page = 1; ; page++) {
      const batch = await request("/bills?" + new URLSearchParams({accountId:account.id,page:String(page)}),
        {headers:{"X-API-KEY":apiKey}}, true);
      if (!batch) break;
      requireData(Array.isArray(batch.results) && Number.isInteger(batch.totalPages));
      for (const bill of batch.results) {
        const due = bill.dueDate?.slice(0,10);
        if (!due) continue;
        if (!bill.id || bill.totalAmountCurrencyCode !== "BRL" || !Number.isFinite(bill.totalAmount)) {datesWithoutAmounts.push(due);continue;}
        const payments = (bill.payments || []).filter(p => p.currencyCode === "BRL" && Number.isFinite(p.amount));
        const paid = payments.reduce((sum,p) => sum + Math.round(p.amount*100),0);
        bills.set(bill.id,{id:bill.id,due,amount:bill.totalAmount,
          remaining:Math.max(0,Math.round(bill.totalAmount*100)-paid)/100});
      }
      if (page >= batch.totalPages) break;
    }
    const sorted = [...bills.values()].sort((a,b)=>a.due.localeCompare(b.due));
    const next = [reported,...datesWithoutAmounts,...sorted.filter(b=>b.remaining>0).map(b=>b.due)].filter(d=>d && d>=today).sort()[0];
    return {dueOn:next || [reported,sorted.at(-1)?.due].filter(Boolean).sort().at(-1) || null,bills:sorted};
  }
  const item = await get("/items/" + itemId);
  requireData(item.id === itemId);
  if (item.status !== "UPDATED" || (item.consentExpiresAt && Date.parse(item.consentExpiresAt) <= Date.now())) {
    throw new SyncError("Abra a conexão no Meu Pluggy e confira a atualização e o consentimento.", 409);
  }

  const accounts = [];
  for (let page = 1; ; page++) {
    const group = await get("/accounts?" + new URLSearchParams({ itemId, page: String(page) }));
    requireData(Array.isArray(group.results) && Number.isInteger(group.totalPages));
    for (const account of group.results) {
      requireData(account.itemId === itemId && isUuid(account.id) && ["BANK", "CREDIT"].includes(account.type));
      if (account.currencyCode !== "BRL") throw new SyncError("O painel em reais ainda não importa conexões com contas em outra moeda.", 422);
      const credit = account.type === "CREDIT";
      const transactions = new Map();
      const seenCursors = new Set();
      let after = null;
      do {
        const params = new URLSearchParams({ accountId: account.id });
        if (after) params.set("after", after);
        const batch = await get("/v2/transactions?" + params);
        requireData(Array.isArray(batch.results) && (batch.next === null || typeof batch.next === "string"));
        for (const row of batch.results) transactions.set(row.id, transaction(row, account, clientSecret));
        if (batch.next === null) break;
        after = new URL(batch.next,"https://api.pluggy.ai").searchParams.get("after") || new URLSearchParams(batch.next).get("after");
        requireData(after && !seenCursors.has(after));
        seenCursors.add(after);
      } while (after);
      accounts.push({
        id: account.id, name: account.name || account.marketingName || item.connector?.name || "Conta",
        type: credit ? "credit" : account.subtype === "SAVINGS_ACCOUNT" ? "savings" : "checking",
        kind: credit ? "credit" : "cash", currency: account.currencyCode,
        balance: account.balance ?? null, observedAt: date(account.updatedAt || item.lastUpdatedAt),
        brand: account.creditData?.brand, last4: credit ? String(account.number || "").match(/\d{4}$/)?.[0] : null,
        additionalEnds: credit && Array.isArray(account.creditData?.additionalCards)
          ? [...new Set(account.creditData.additionalCards.map(c=>cardSuffix(c?.number)).filter(Boolean))] : undefined,
        limit: account.creditData?.creditLimit, availableCredit: account.creditData?.availableCreditLimit,
        ...(credit ? await loadBills(account) : {dueOn:null}),
        transactions: [...transactions.values()]
      });
    }
    if (page >= group.totalPages) break;
  }
  const insights = await collectInsights({itemId,apiKey,accounts,today,fetchImpl,signal});
  return { accounts, insights, sourceUpdatedAt:item.lastUpdatedAt || null, name: accounts[0]?.name || item.connector?.name || "Meu Pluggy" };
}
