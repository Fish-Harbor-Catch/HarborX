import React, { useRef, useState } from "react";
import { api, createId, financialAmount } from "./api.js";
import { deadlineDate } from "./payment-deadline.js";
import { useLanguage } from "./i18n.jsx";

export function DeadlineExtension({ lot, user, online, onRefresh }) {
  const { t } = useLanguage();
  const key = `harborx.deadline-intent.${user.id}.${lot.id}`;
  const readStored = () => {
    try { const value = localStorage.getItem(key); if (!value) return { intent: null }; const intent = JSON.parse(value); if (intent.account !== user.id || intent.lot !== lot.id || typeof intent.reason !== "string" || !Number.isFinite(Date.parse(intent.payment_deadline)) || !/^[0-9a-f-]{36}$/i.test(intent.request_key)) throw new Error(); return { intent }; } catch { return { error: true }; }
  };
  const [stored] = useState(readStored);
  const [open, setOpen] = useState(false), [date, setDate] = useState(""), [time, setTime] = useState(""), [reason, setReason] = useState(stored.intent?.reason || ""), [message, setMessage] = useState(""), [saving, setSaving] = useState(false), [intent, setIntent] = useState(stored.intent);
  const [storageWarning, setStorageWarning] = useState(false);
  const [refreshWarning, setRefreshWarning] = useState(false);
  const lock = useRef(false);
  if (user.role !== "admin" || (!intent && !stored.error && !(lot.status === "closed" && lot.winner_id && Number(lot.outstanding_balance) > 0 && lot.payment_due_at))) return null;
  async function submit(event) {
    event.preventDefault(); if (lock.current || !online || !navigator.onLine || stored.error) return;
    const latest = readStored();
    if (latest.error) { setStorageWarning(true); return; }
    if (latest.intent && (!intent || JSON.stringify(latest.intent) !== JSON.stringify(intent))) {
      setIntent(latest.intent);
      setMessage(t("ext_uncertain", "The result is uncertain. Retry the same request to reconcile it."));
      return;
    }
    let payload = intent;
    if (!payload) {
      const iso = `${date}T${time}:00+05:30`, timestamp = Date.parse(iso), server = Date.parse(lot.server_time);
      const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date) && /^\d{2}:\d{2}$/.test(time) && Number.isFinite(timestamp) && new Date(timestamp + 19800000).toISOString().slice(0, 16) === `${date}T${time}`;
      if (!validDate || !Number.isFinite(server) || timestamp <= Date.parse(lot.payment_due_at) || timestamp <= server || reason.trim().length < 5 || reason.trim().length > 500) { setMessage(t("ext_invalid", "Enter a valid future deadline and reason.")); return; }
      payload = { account: user.id, lot: lot.id, payment_deadline: new Date(timestamp).toISOString(), reason: reason.trim(), request_key: createId() };
    }
    if (!window.confirm(t("ext_confirm_warning", "Confirm this extension? The original deadline and history remain preserved."))) return;
    try { localStorage.setItem(key, JSON.stringify(payload)); } catch { setMessage(t("ext_storage", "Storage is unavailable. Reconcile the prior request before proceeding.")); return; }
    setIntent(payload); lock.current = true; setSaving(true);
    try {
      await api(`/lots/${lot.id}/payment-deadline`, { method: "PATCH", body: { payment_deadline: payload.payment_deadline, reason: payload.reason, request_key: payload.request_key } });
      let storageFailed = false;
      try { localStorage.removeItem(key); setIntent(null); } catch { storageFailed = true; }
      const confirmed = t("ext_success", "Deadline extension confirmed.");
      setStorageWarning(storageFailed);
      setRefreshWarning(false);
      setMessage(confirmed);
      try { await onRefresh(); } catch { setRefreshWarning(true); }
    } catch { setMessage(t("ext_uncertain", "The result is uncertain. Retry the same request to reconcile it.")); }
    finally { lock.current = false; setSaving(false); }
  }
  return <section className="payment-form"><button type="button" className="btn secondary" onClick={() => setOpen(!open)}>{t("ext_title", "Extend payment deadline")}</button>{open && <form onSubmit={submit}>
    <p>{lot.code} · {lot.payment_status} · LKR {financialAmount(lot.outstanding_balance)}</p>
    <p>{t("deadline_original", "Original deadline")}: {deadlineDate(lot.original_payment_due_at) || "—"} · {t("deadline_effective", "Payment deadline")}: {deadlineDate(lot.payment_due_at) || "—"}</p>
    {intent ? <p>{deadlineDate(intent.payment_deadline)} · {intent.reason}</p> : <><label>{t("ext_date", "New date")}<input type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></label><label>{t("ext_time", "New time")}<input type="time" value={time} onChange={(e) => setTime(e.target.value)} required /></label><label>{t("extension_reason", "Extension reason")}<input value={reason} onChange={(e) => setReason(e.target.value)} minLength={5} maxLength={500} required /></label></>}
    {!online && <p role="alert">{t("ext_offline", "A live connection is required.")}</p>}{(stored.error || storageWarning) && <p role="alert">{t("ext_storage", "Storage is unavailable. Reconcile the prior request before proceeding.")}</p>}{refreshWarning && <p role="alert">{t("ext_refresh_failed", "Extension confirmed, but refresh failed.")}</p>}{message && <p role="status">{message}</p>}
    <button className="btn primary" disabled={saving || !online || stored.error}>{saving ? t("corr_submitting", "Submitting…") : intent ? t("ext_retry", "Retry extension") : t("ext_submit", "Confirm extension")}</button><button type="button" className="btn secondary" onClick={() => setOpen(false)}>{t("action_cancel", "Cancel")}</button>
  </form>}</section>;
}
