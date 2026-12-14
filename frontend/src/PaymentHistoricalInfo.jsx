import React from "react";
import { deadlineDate } from "./payment-deadline.js";
import { useLanguage } from "./i18n.jsx";
export function PaymentHistoricalInfo({ historical }) {
  const { t } = useLanguage();
  if (!historical) return null;
  return <section><h3>{t("preview_history")}</h3><p>{t("preview_warning")}</p><p>{t("preview_evidence")}: {t(historical.historical_evidence === "insufficient" ? "preview_insufficient" : "preview_unknown")}</p><p>{t("preview_settlement")}: {deadlineDate(historical.recorded_settlement_at) || t("preview_unknown")}</p><p>{t("preview_late_settlement")}: {historical.historical_evidence === "insufficient" ? t("preview_unknown") : t(historical.recorded_late_settlement ? "preview_yes" : "preview_no")}</p><p>{t("preview_overdue")}</p><ul>{(historical.recorded_overdue_occurrences || []).map((value) => <li key={value}>{deadlineDate(value)}</li>)}</ul><p>{t("preview_attribution")}</p></section>;
}
