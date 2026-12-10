import React, { useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { Link } from "react-router";
import {
  PageHeader,
  PageTitle,
} from "../components/ui/PageContainer.jsx";
import { Card, CardHeader } from "../components/ui/Card.jsx";
import { Badge } from "../components/ui/Badge.jsx";
import { Button } from "../components/ui/Button.jsx";
import { EmptyState } from "../components/ui/EmptyState.jsx";
import { money, date } from "../api.js";
import { useLanguage } from "../i18n.jsx";
import { Pagination, usePagination } from "../components/ui/Pagination.jsx";
import { activeRound } from "../workspace-data.js";

/**
 * Screen 4a: Modernized Buyer Bids History Screen.
 * Displays all active and closed bids with round status, rank position badges,
 * pricing per kilogram, and direct links to lot detail dialogs.
 */
export function BidsScreen({ bids = [], user, onSelectLot }) {
  const { t } = useLanguage();
  const [onlyLive, setOnlyLive] = useState(false);
  const shown = onlyLive ? bids.filter((bid) => activeRound(bid)) : bids;
  const pagination = usePagination(shown, 12);

  return (
    <>
      <PageHeader>
        <PageTitle>
          {t("bids_title", "My bids")}
        </PageTitle>
      </PageHeader>

      <Card>
        <CardHeader>
          <div>
            <h2>
              {t("bids_history_heading", "Your bid history")} <span className="count">{bids.length}</span>
            </h2>
            {bids.length > 0 && (
              <p>{t("bids_history_sub", "Accepted bids are binding and cannot be withdrawn.")}</p>
            )}
          </div>
        </CardHeader>
        <label className="workspace-filter">
          {t("bids_filter", "Filter bids")}
          <select value={onlyLive ? "live" : "all"} onChange={(event) => { setOnlyLive(event.target.value === "live"); pagination.setPage(1); }}>
            <option value="all">{t("bids_all", "All bids")}</option>
            <option value="live">{t("overview_stat_active_bids", "Active bids")}</option>
          </select>
        </label>

        {shown.length > 0 ? (
          <div className="table-wrap" tabIndex={0} role="region" aria-label={t("bids_history_heading", "Your bid history")}>
            <table>
              <thead>
                <tr>
                  <th scope="col">{t("bids_th_lot", "Auction lot")}</th>
                  <th scope="col">{t("bids_th_round", "Round")}</th>
                  <th scope="col">{t("bids_th_your_bid", "Your bid / kg")}</th>
                  <th scope="col">{t("bids_th_highest", "Highest / kg")}</th>
                  <th scope="col">{t("bids_th_position", "Position")}</th>
                  <th scope="col">{t("bids_th_placed_at", "Placed at")}</th>
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {pagination.rows.map((b) => {
                  const isClosed = b.status === "closed";
                  const isWinner = isClosed && b.winner_id === user?.id;
                  const isCancelled = b.status === "cancelled";
                  const isLeading =
                    !isClosed && !isCancelled && b.highest_buyer_id === user?.id;
                  const statusKey = isCancelled
                    ? "cancelled"
                    : isClosed
                    ? isWinner
                      ? "won"
                      : "closed"
                    : isLeading
                      ? "leading"
                      : "outbid";
                  const statusLabel = isCancelled
                    ? t("status_cancelled", "Cancelled")
                    : isClosed
                    ? isWinner
                      ? t("status_won", "Won")
                      : t("status_closed", "Closed")
                    : isLeading
                      ? t("status_leading", "Leading")
                      : t("status_outbid", "Outbid");

                  const speciesKey = b.species?.toLowerCase().replace(/\s+/g, "_");
                  const speciesLabel = (speciesKey && t(`species_${speciesKey}`, null)) || b.species;

                  return (
                    <tr key={b.id}>
                      <td>
                        <strong>{speciesLabel}</strong>
                        <small>{b.code}</small>
                      </td>
                      <td>{t("lot_modal_round", `Round ${b.round}`, { round: b.round })}</td>
                      <td>LKR {money(b.amount)}</td>
                      <td>LKR {money(b.highest_bid)}</td>
                      <td>
                        <Badge status={statusKey}>{statusLabel}</Badge>
                      </td>
                      <td>{date(b.created_at)}</td>
                      <td>
                        <Button
                          variant="icon"
                          aria-label={`${t("action_view_lot", "View")} ${b.code}`}
                          onClick={() => onSelectLot(b.lot_id)}
                        >
                          <ArrowUpRight size={18} aria-hidden="true" />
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
            title={onlyLive ? t("bids_no_active", "No active bids") : t("bids_empty_title", "No bids placed yet")}
            action={<Link className="text-btn" to="/buyer/auctions">{t("action_explore_auctions", "View auctions")}</Link>}
          />
        )}
        <Pagination {...pagination} />
      </Card>
    </>
  );
}
