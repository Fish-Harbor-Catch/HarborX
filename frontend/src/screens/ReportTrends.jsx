import React, { useId, useState } from "react";
import { Card, CardHeader } from "../components/ui/Card.jsx";
import { EmptyState } from "../components/ui/EmptyState.jsx";
import { money } from "../api.js";
import { useLanguage } from "../i18n.jsx";
import { monthlyTotals } from "../workspace-data.js";

function TrendChart({ title, records, stamp, amount, months, now, currency }) {
  const { lang, t } = useLanguage();
  const headingId = useId();
  const periods = monthlyTotals(records, stamp, amount, months, now);
  const max = Math.max(...periods.map(({ value }) => value));
  const formatMonth = new Intl.DateTimeFormat(lang, {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
  return (
    <Card as="section" aria-labelledby={headingId}>
      <CardHeader>
        <h3 id={headingId}>{title}</h3>
      </CardHeader>
      {max > 0 ? (
        <ul className="trend-bars">
          {periods.map(({ month, value }) => (
            <li key={month.toISOString()}>
              <span>{formatMonth.format(month)}</span>
              <div className="bar-track" aria-hidden="true">
                <span style={{ width: `${(value / max) * 100}%` }} />
              </div>
              <strong>{currency ? `LKR ${money(value)}` : value}</strong>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState
          title={t("reports_no_period_data", "No activity in this period")}
        />
      )}
    </Card>
  );
}

const count = () => 1;
const finalPrice = (lot) => Number(lot.final_price || 0);

export function ReportTrends({ lots, users, completed }) {
  const { t } = useLanguage();
  const [months, setMonths] = useState(6);
  const now = new Date();
  const trendProps = { months, now };
  return (
    <section
      className="workspace-trends"
      aria-labelledby="workspace-trends-heading"
    >
      <CardHeader>
        <div>
          <h2 id="workspace-trends-heading">
            {t("reports_trends", "Monthly trends")}
          </h2>
          <p>
            {t(
              "reports_trends_desc",
              "Calendar months in UTC, including the current month.",
            )}
          </p>
        </div>
        <label className="workspace-filter">
          {t("reports_period", "Reporting period")}
          <select
            value={months}
            onChange={(event) => setMonths(Number(event.target.value))}
          >
            <option value={6}>
              {t("reports_six_months", "Last 6 months")}
            </option>
            <option value={12}>
              {t("reports_twelve_months", "Last 12 months")}
            </option>
          </select>
        </label>
      </CardHeader>
      <div className="reports-grid">
        <TrendChart
          title={t("reports_catches_trend", "Catch registrations")}
          records={lots}
          stamp="created_at"
          amount={count}
          {...trendProps}
        />
        <TrendChart
          title={t("reports_auction_trend", "Auctions closed with a sale")}
          records={completed}
          stamp="closed_at"
          amount={count}
          {...trendProps}
        />
        <TrendChart
          title={t("reports_sales_trend", "Sales value")}
          records={completed}
          stamp="closed_at"
          amount={finalPrice}
          currency
          {...trendProps}
        />
        <TrendChart
          title={t("reports_users_trend", "User registrations")}
          records={users}
          stamp="created_at"
          amount={count}
          {...trendProps}
        />
      </div>
    </section>
  );
}
