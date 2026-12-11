const cents = (value) => {
  if (!/^\d+(?:\.\d{1,2})?$/.test(String(value))) throw new Error("Invalid monetary amount.");
  const [whole, fraction = ""] = String(value).split(".");
  return BigInt(whole) * 100n + BigInt((fraction + "00").slice(0, 2));
};

export function readFinancialIntent(storage, key, kind) {
  try {
    const raw = (typeof storage === "function" ? storage() : storage).getItem(key);
    if (raw === null) return { intent: null, error: false };
    const value = JSON.parse(raw);
    const keyValid = typeof value?.request_key === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.request_key);
    const amount = kind === "payment" ? value?.amount : value?.corrected_amount;
    const amountValid = typeof amount === "number" && Number.isFinite(amount) && /^\d+(?:\.\d{1,2})?$/.test(String(amount)) && (kind === "payment" ? amount > 0 : amount >= 0);
    const fieldsValid = kind === "payment" ? typeof value?.reference === "string" && value.reference.length >= 3 && ["cash", "bank_transfer"].includes(value.method) : typeof value?.reason === "string" && value.reason.length >= 5;
    if (!keyValid || !amountValid || !fieldsValid) throw new Error("Invalid retained intent");
    return { intent: value, error: false };
  } catch { return { intent: null, error: true }; }
}

export function correctionBalancePreview({ amount, effective, balance }) {
  const result = cents(balance) + cents(effective) - cents(amount);
  if (result < 0n) throw new Error("Correction exceeds the outstanding balance.");
  return `${result / 100n}.${String(result % 100n).padStart(2, "0")}`;
}

export function paymentIntentForSubmission({ existing, amount, reference, method, balance, createKey }) {
  if (existing) {
    if (existing.amount !== Number(amount) || existing.reference !== reference || existing.method !== method) throw new Error("Retry the unresolved payment with its original data.");
    return existing;
  }
  if (cents(amount) > cents(balance)) throw new Error("Payment exceeds the outstanding balance.");
  return { amount: Number(amount), reference, method, request_key: createKey() };
}

// A rejection of a replay cannot resolve a previous ambiguous outcome.
export function retainFinancialIntent({ previouslyUnresolved, confirmed, status }) {
  if (confirmed) return false;
  if (previouslyUnresolved) return true;
  return ![400, 403, 404, 409, 422, 429].includes(status);
}

export function correctionIntentForSubmission({ existing, amount, reason, effective, balance, createKey }) {
  if (existing) {
    if (existing.corrected_amount !== Number(amount) || existing.reason !== reason) throw new Error("Retry the unresolved correction with its original amount and reason.");
    return existing;
  }
  if (cents(amount) === cents(effective) || cents(amount) > cents(balance) + cents(effective)) throw new Error("The correction is unchanged or exceeds the invoice balance.");
  return { corrected_amount: Number(amount), reason, request_key: createKey() };
}
