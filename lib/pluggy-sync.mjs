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

function transaction(row, account) {
  requireData(row.accountId === account.id && isUuid(row.id));
  const amount = row.currencyCode === account.currencyCode ? row.amount : row.amountInAccountCurrency;
  requireData(Number.isFinite(amount) && ["CREDIT", "DEBIT"].includes(row.type));
  const debit = row.type === "DEBIT";
  return {
    id: row.id, description: row.description || "Lançamento bancário",
    amount: debit ? -Math.abs(amount) : Math.abs(amount),
    kind: account.type === "CREDIT" && !debit ? "unclassified" : debit ? "expense" : "income",
    date: date(row.date), pending: row.status === "PENDING",
    details: {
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
  async function billDueDate(account) {
    const reported = account.creditData?.balanceDueDate?.slice(0,10);
    if (reported && reported >= today) return reported;
    let next = null;
    for (let page = 1; ; page++) {
      const batch = await request("/bills?" + new URLSearchParams({accountId:account.id,page:String(page)}),
        {headers:{"X-API-KEY":apiKey}}, true);
      if (!batch) break;
      requireData(Array.isArray(batch.results) && Number.isInteger(batch.totalPages));
      for (const bill of batch.results) {
        const due = bill.dueDate?.slice(0,10);
        if (due && due >= today && (!next || due < next)) next = due;
      }
      if (page >= batch.totalPages) break;
    }
    return next || reported || null;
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
        for (const row of batch.results) transactions.set(row.id, transaction(row, account));
        if (batch.next === null) break;
        after = new URLSearchParams(batch.next).get("after");
        requireData(after && !seenCursors.has(after));
        seenCursors.add(after);
      } while (after);
      accounts.push({
        id: account.id, name: account.name || account.marketingName || item.connector?.name || "Conta",
        type: credit ? "credit" : account.subtype === "SAVINGS_ACCOUNT" ? "savings" : "checking",
        kind: credit ? "credit" : "cash", currency: account.currencyCode,
        balance: account.balance ?? null, observedAt: date(account.updatedAt || item.lastUpdatedAt),
        brand: account.creditData?.brand, last4: credit ? String(account.number || "").match(/\d{4}$/)?.[0] : null,
        limit: account.creditData?.creditLimit, availableCredit: account.creditData?.availableCreditLimit,
        dueOn: credit ? await billDueDate(account) : null,
        transactions: [...transactions.values()]
      });
    }
    if (page >= group.totalPages) break;
  }
  return { accounts, name: accounts[0]?.name || item.connector?.name || "Meu Pluggy" };
}
