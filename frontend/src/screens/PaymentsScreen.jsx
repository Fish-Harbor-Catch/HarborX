import React, { useEffect, useRef, useState } from "react";
import { deadlineDate, deadlineDuration } from "../payment-deadline.js";
import { PaymentMonitoringScreen } from "./PaymentMonitoringScreen.jsx";
import { Wallet, ArrowUpRight } from "lucide-react";
import {
  PageHeader,
  PageTitle,
  PageDescription,
} from "../components/ui/PageContainer.jsx";
import { Card, CardHeader } from "../components/ui/Card.jsx";
import { Badge } from "../components/ui/Badge.jsx";
import { Button } from "../components/ui/Button.jsx";
import { EmptyState } from "../components/ui/EmptyState.jsx";
import { useLanguage } from "../i18n.jsx";

/**
 * Screen 5: Modernized Payments and Invoices Screen.
 * Displays financial balances, recorded payments, outstanding amounts,
 * payment status filters, and invoice breakdown tables.
 */
export function PaymentsScreen({ invoices = [], role = "seller", onOpen, onRefresh }) {
  const { lang, t } = useLanguage();
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [clock, setClock] = useState(() => performance.now());
  const [anchor, setAnchor] = useState(() => performance.now());
  const refreshed = useRef(new Set());
  const refreshInFlight = useRef(false);
  const refreshCountdown = () => {
    if (refreshInFlight.current || !onRefresh) return;
    refreshInFlight.current = true;
    Promise.resolve().then(() => onRefresh()).finally(() => { refreshInFlight.current = false; });
  };
  useEffect(() => { const now = performance.now(); setAnchor(now); setClock(now); }, [invoices]);
  useEffect(() => { const timer = setInterval(() => setClock(performance.now()), 30000); return () => clearInterval(timer); }, []);
  useEffect(() => {
    let hiddenAt;
    const visibilityChanged = () => {
      if (document.visibilityState === "hidden") hiddenAt = performance.now();
      else if (hiddenAt !== undefined) {
        const now = performance.now();
        setClock(now);
        if (now - hiddenAt >= 30000 && invoices.some((invoice) => invoice.payment_status !== "Paid")) {
          for (const invoice of invoices) {
            const initial = deadlineDuration(invoice.payment_due_at, invoice.server_time, 0);
            const current = deadlineDuration(invoice.payment_due_at, invoice.server_time, now - anchor);
            if (invoice.payment_status !== "Paid" && initial && !initial.overdue && current?.overdue) refreshed.current.add(`${invoice.id}:${invoice.payment_due_at}`);
          }
          refreshCountdown();
        }
        hiddenAt = undefined;
      }
    };
    document.addEventListener("visibilitychange", visibilityChanged);
    return () => document.removeEventListener("visibilitychange", visibilityChanged);
  }, [invoices, onRefresh, anchor]);
  useEffect(() => {
    let crossed = false;
    for (const invoice of invoices) {
      const key = `${invoice.id}:${invoice.payment_due_at}`;
      const initial = deadlineDuration(invoice.payment_due_at, invoice.server_time, 0);
      const current = deadlineDuration(invoice.payment_due_at, invoice.server_time, clock - anchor);
      if (invoice.payment_status !== "Paid" && initial && !initial.overdue && current?.overdue && !refreshed.current.has(key)) { refreshed.current.add(key); crossed = true; }
    }
    if (crossed) refreshCountdown();
  }, [invoices, clock, anchor, onRefresh]);

  const shown = invoices.filter((l) => (filter === "all" || l.payment_status === filter) && [l.code, l.id, l.species, l.winner_name, l.seller_name].some((value) => String(value || "").toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())));

  const sum = (field) => invoices.reduce((total, invoice) => {
    const [whole, fraction = ""] = String(invoice[field] ?? 0).split(".");
    return total + BigInt(whole) * 100n + BigInt((fraction + "00").slice(0, 2));
  }, 0n);
  const overdue = invoices.filter((invoice) => invoice.payment_status === "Overdue");
  const overdueCents = overdue.reduce((total, invoice) => {
    const [whole, fraction = ""] = String(invoice.outstanding_balance ?? 0).split(".");
    return total + BigInt(whole) * 100n + BigInt((fraction + "00").slice(0, 2));
  }, 0n);
  const formatCents = (cents) => `${(cents / 100n).toLocaleString("en-LK")}.${String(cents % 100n).padStart(2, "0")}`;
  const formatAmount = (value) => formatCents((() => { const [whole, fraction = ""] = String(value ?? 0).split("."); return BigInt(whole) * 100n + BigInt((fraction + "00").slice(0, 2)); })());

  const eyebrow =
    role === "admin"
      ? t("overview_eyebrow_admin", "HARBOR OPERATIONS")
      : role === "seller"
        ? t("overview_eyebrow_seller", "SELLER PORTAL")
        : t("overview_eyebrow_buyer", "BUYER PORTAL");

  return (
    <>
      <PaymentMonitoringScreen role={role} />
      <PageHeader>
        <PageTitle
          eyebrow={eyebrow}
          description={t("payments_desc", "Auction invoices, payment receipts, and balance settlement.")}
        >
          {t("payments_title", "Payments")}
        </PageTitle>
      </PageHeader>

      <div className="stats-grid three" aria-label="Financial overview">
        <Card variant="stat"><span className="muted">{t("phase5_overdue_balance", "Overdue outstanding balance")}</span><strong>LKR {formatCents(overdueCents)}</strong></Card>
        <Card variant="stat"><span className="muted">{t("phase5_overdue_count", "Overdue invoices")}</span><strong>{overdue.length}</strong></Card>
        <Card variant="stat">
          <span className="muted">{t("payments_stat_total_value", "Total invoice value")}</span>
          <strong>LKR {formatCents(sum("final_price"))}</strong>
          <small>{t("payments_stat_total_value_sub", "Recorded auction sales")}</small>
        </Card>
        <Card variant="stat">
          <span className="muted">{t("dashboard_commission", "Harbor commission")}</span>
          <strong>LKR {formatCents(sum("commission"))}</strong>
        </Card>
        <Card variant="stat">
          <span className="muted">{t("dashboard_net", "Seller net proceeds")}</span>
          <strong>LKR {formatCents(sum("seller_net"))}</strong>
        </Card>
        <Card variant="stat">
          <span className="muted">{t("dashboard_received", "Payments received from buyers")}</span>
          <strong>LKR {formatCents(sum("paid_amount"))}</strong>
          <small>{t("payments_stat_recorded", "Payments recorded")}</small>
          <small>{t("payments_stat_recorded_sub", "Cash and bank references")}</small>
        </Card>
        <Card variant="stat">
          <span className="muted">{t("payments_stat_balance", "Outstanding balance")}</span>
          <strong>LKR {formatCents(sum("outstanding_balance"))}</strong>
          <small>{t("payments_stat_balance_sub", "Awaiting buyer payment")}</small>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <div>
            <h2>{t("payments_invoices_heading", "Auction invoices")}</h2>
            <p>
              {role === "admin"
                ? t("payments_invoices_sub_admin", "Select an invoice to record a received payment.")
                : t("payments_invoices_sub_general", "Payments are confirmed and recorded by the auction manager.")}
            </p>
          </div>
          <select
            aria-label={t("payments_filter_label")}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            {["all", "Pending", "Partially Paid", "Paid", "Overdue"].map((s) => {
              const label =
                s === "all"
                  ? t("payments_filter_all", "All payments")
                  : s === "Pending"
                    ? t("status_pending", "Pending")
                    : s === "Partially Paid"
                      ? t("status_partially_paid", "Partially Paid")
                      : s === "Paid"
                        ? t("status_paid", "Paid")
                        : t("status_overdue", "Overdue");

              return (
                <option key={s} value={s}>
                  {label}
                </option>
              );
            })}
          </select>
          <label>{t("payments_search", "Search payments")}
            <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("payments_search_hint", "Search invoice, species or name")} />
          </label>
          <button type="button" className="btn secondary" onClick={() => { setSearch(""); setFilter("all"); }}>{t("payments_reset", "Clear search and filters")}</button>
        </CardHeader>

        {shown.length > 0 ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">{t("payments_th_lot", "Invoice / lot")}</th>
                  <th scope="col">{t("payments_th_buyer", "Buyer")}</th>
                  <th scope="col">{t("payments_th_total", "Total")}</th>
                  <th scope="col">{t("dashboard_rate", "Commission rate")}</th>
                  <th scope="col">{t("dashboard_commission", "Harbor commission")}</th>
                  <th scope="col">{t("dashboard_net", "Seller net proceeds")}</th>
                  <th scope="col">{t("payments_th_paid", "Paid")}</th>
                  <th scope="col">{t("payments_th_balance", "Balance")}</th>
                  <th scope="col">{t("payments_th_status", "Status")}</th>
                  <th scope="col">
                    <span className="sr-only">{t("payments_actions")}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((l) => {
                  const speciesKey = l.species?.toLowerCase().replace(/\s+/g, "_");
                  const speciesLabel = (speciesKey && t(`species_${speciesKey}`, null)) || l.species;

                  return (
                    <tr key={l.id}>
                      <td>
                        <strong>{l.code}</strong>
                        <small>{speciesLabel}</small>
                        <small>{t("deadline_original", "Original deadline")}: {deadlineDate(l.original_payment_due_at) || t("deadline_unavailable", "Deadline unavailable")}</small>
                        <small>{t("deadline_effective", "Payment deadline")}: {deadlineDate(l.payment_due_at) || t("deadline_unavailable", "Deadline unavailable")}</small>
                        {l.original_payment_due_at && l.payment_due_at && Date.parse(l.original_payment_due_at) !== Date.parse(l.payment_due_at) && <small>{t("deadline_extended", "Deadline extended")}</small>}
                        {l.payment_status !== "Paid" && (() => { const duration = deadlineDuration(l.payment_due_at, l.server_time, clock - anchor); return duration ? <small>{duration.overdue ? t("deadline_overdue", "Overdue by") : t("deadline_remaining", "Time remaining")}: {duration.hours}{t("deadline_hours", "h")} {duration.minutes}{t("deadline_minutes", "m")}</small> : <small>{t("deadline_context_unavailable", "Deadline or server time unavailable")}</small>; })()}
                      </td>
                      <td>{l.winner_name}</td>
                      <td>
                        LKR {formatAmount(l.final_price)}
                      </td>
                      <td>{l.commission_rate}%</td>
                      <td>LKR {formatAmount(l.commission)}</td>
                      <td>LKR {formatAmount(l.seller_net)}</td>
                      <td>LKR {formatAmount(l.paid_amount)}</td>
                      <td>LKR {formatAmount(l.outstanding_balance)}</td>
                      <td>
                        <Badge status={l.payment_status} />
                      </td>
                      <td>
                        <Button variant="text" onClick={() => onOpen(l.id)}>
                          {t("lot_modal_tab_details", "Details")}
                          <ArrowUpRight size={14} aria-hidden="true" />
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            icon={Wallet}
            title={t("payments_empty_title", "No matching invoices")}
            text={t("payments_empty_desc", "Completed sales and their payment records will appear here.")}
          />
        )}
      </Card>
    </>
  );
}
