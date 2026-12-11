import React, { useEffect, useState } from "react";
import { api, financialAmount } from "../api.js";
import { deadlineDate } from "../payment-deadline.js";
import { useLanguage } from "../i18n.jsx";

export function PaymentMonitoringScreen({ role }) {
  const { t } = useLanguage();
  const [enabled, setEnabled] = useState(false);
  const [data, setData] = useState(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("count");
  useEffect(() => {
    let active = true;
    setEnabled(false);
    setData(null);
    if (role === "admin") api("/health").then((r) => { if (active) setEnabled(r.payment_monitoring_preview === true); }).catch(() => {});
    return () => { active = false; };
  }, [role]);
  if (role !== "admin" || !enabled) return null;
  const load = async () => {
    setError(false); setLoading(true);
    try { setData(await api("/admin/payment-monitoring")); } catch { setError(true); }
    finally { setLoading(false); }
  };
  const cents = (value) => { const [a, b = ""] = String(value).split("."); return BigInt(a) * 100n + BigInt((b + "00").slice(0, 2)); };
  const buyers = (data?.buyers || []).filter((b) => (b.buyer_name || "").toLocaleLowerCase().includes(search.toLocaleLowerCase())).sort((a, b) => {
    if (sort === "count") return b.recorded_overdue_invoice_count - a.recorded_overdue_invoice_count;
    const left = cents(a.current_overdue_outstanding), right = cents(b.current_overdue_outstanding);
    return left === right ? 0 : left < right ? 1 : -1;
  });
  return <section className="panel"><h2>{t("preview_title")}</h2><p role="alert">{t("preview_warning")}</p>
    <button type="button" onClick={load} disabled={loading}>{t("preview_refresh")}</button>
    {loading && <p role="status">{t("preview_loading")}</p>}{error && <p role="alert">{t("preview_error")}</p>}
    {data && <><p>{t("preview_period")}: {deadlineDate(data.window_start)} — {deadlineDate(data.window_end)}</p>
      <label>{t("preview_search")} <input value={search} onChange={(e) => setSearch(e.target.value)} /></label>
      <label>{t("preview_sort")} <select value={sort} onChange={(e) => setSort(e.target.value)}><option value="count">{t("preview_sort_count")}</option><option value="balance">{t("preview_sort_balance")}</option></select></label>
      {buyers.length === 0 && <p>{t("preview_empty")}</p>}
      {buyers.map((buyer) => <article key={buyer.buyer_id}><h3>{buyer.buyer_name}</h3>
        <p>{t("preview_overdue")}: {buyer.recorded_overdue_invoice_count}</p>
        <p>{t("preview_current")}: {buyer.currently_overdue_invoice_count}</p>
        <p>{t("preview_late_settlement")}: {buyer.recorded_late_settled_invoice_count}</p>
        <p>{t("preview_balance")}: LKR {financialAmount(buyer.current_overdue_outstanding)}</p>
        <p>{t("preview_latest")}: {deadlineDate(buyer.most_recent_recorded_overdue) || t("preview_unknown")}</p>
        <p>{t("preview_repeated")}: {t(buyer.repeated_recorded_overdue ? "preview_yes" : "preview_no")}</p>
        <p>{t("preview_evidence")}: {t(buyer.historical_evidence === "insufficient" ? "preview_insufficient" : "preview_unknown")}</p><p>{t("preview_attribution")}</p>
      </article>)}
    </>}
  </section>;
}
