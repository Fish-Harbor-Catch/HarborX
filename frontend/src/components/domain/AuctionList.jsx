import React, { useState } from "react";
import { Search } from "lucide-react";
import { LotCard } from "./LotCard.jsx";
import { Card } from "../ui/Card.jsx";
import { EmptyState } from "../ui/EmptyState.jsx";
import { useLanguage } from "../../i18n.jsx";
import { Pagination, usePagination } from "../ui/Pagination.jsx";
import { activeRound } from "../../workspace-data.js";

/**
 * Modernized Auction and Catch List component.
 * Provides multi-facet search, harbor filters, sort ordering, status tabs,
 * and responsive lot card grid.
 */
export function AuctionList({
  lots,
  search,
  setSearch,
  onOpen,
  role,
  type,
  showSamplePhotos = false,
}) {
  const { t } = useLanguage();
  const [status, setStatus] = useState("all");
  const [harbor, setHarbor] = useState("all");
  const [sort, setSort] = useState("newest");
  const hasFilters = Boolean(search || harbor !== "all" || status !== "all");
  const now = Date.now();
  const matchesStatus = (lot, state) => state === "all" ||
    (state === "live" ? activeRound(lot, now) : lot.status === state);

  const filtered = lots
    .filter(
      (l) =>
        matchesStatus(l, status) &&
        (harbor === "all" || l.harbor === harbor) &&
        `${l.species} ${l.code} ${l.boat_name} ${l.seller_name}`
          .toLowerCase()
          .includes(search.toLowerCase()),
    )
    .sort((a, b) =>
      sort === "price"
        ? Number(a.highest_bid || a.base_price) -
          Number(b.highest_bid || b.base_price)
        : new Date(b.created_at) - new Date(a.created_at),
    );

  const availableHarbors = [...new Set(lots.map((l) => l.harbor))].sort();
  const pagination = usePagination(filtered, 12);

  const statusTabList = [
    "all",
    ...(role === "admin" || type === "catches" ? ["pending"] : []),
    "live",
    "scheduled",
    "closed",
    ...(type === "catches" || role === "admin" ? ["unsold", "cancelled"] : []),
  ];

  return (
    <>
      <div className="filters-bar">
        <div className="search-box">
          <Search size={17} aria-hidden="true" />
          <input
            value={search}
            onChange={(e) => { setSearch(e.target.value); pagination.setPage(1); }}
            placeholder={t(
              "list_search_placeholder",
              "Search fish, lot ID or boat…",
            )}
            aria-label={t("list_search_placeholder", "Search auction lots")}
          />
        </div>
        <div className="filter-controls">
          <select
            aria-label="Filter by harbor"
            value={harbor}
            onChange={(e) => { setHarbor(e.target.value); pagination.setPage(1); }}
          >
            <option value="all">{t("list_all_harbors", "All harbors")}</option>
            {availableHarbors.map((h) => {
              const harborKey = h.toLowerCase().replace(/\s+/g, "_");
              const label = t(`harbor_${harborKey}`, h);
              return (
                <option key={h} value={h}>
                  {label}
                </option>
              );
            })}
          </select>
          <select
            aria-label="Sort auctions"
            value={sort}
            onChange={(e) => { setSort(e.target.value); pagination.setPage(1); }}
          >
            <option value="newest">
              {t("list_sort_newest", "Newest first")}
            </option>
            <option value="price">
              {t("list_sort_price", "Price: low to high")}
            </option>
          </select>
        </div>
      </div>

      <div
        className="status-tabs"
        role="tablist"
        aria-label="Filter by auction status"
      >
        {statusTabList.map((s) => {
          const count = lots.filter((lot) => matchesStatus(lot, s)).length;
          const label =
            s === "all"
              ? t("list_all_lots", "All lots")
              : s === "pending"
                ? t("status_pending", "Awaiting review")
                : t(`status_${s}`, s[0].toUpperCase() + s.slice(1));

          return (
            <button
              key={s}
              role="tab"
              aria-selected={status === s}
              className={status === s ? "selected" : ""}
              onClick={() => { setStatus(s); pagination.setPage(1); }}
            >
              {label}
              <span>{count}</span>
            </button>
          );
        })}
      </div>

      {hasFilters && (
        <div className="listing-summary">
          <span role="status">
            {filtered.length} / {lots.length} {t("listing_catches", "catches")}
          </span>
          <button
            className="text-btn"
            onClick={() => {
              setSearch("");
              setHarbor("all");
              setStatus("all");
              pagination.setPage(1);
            }}
          >
            {t("listing_clear", "Clear filters")}
          </button>
        </div>
      )}
      {filtered.length ? (
        <div className="lot-grid">
          {pagination.rows.map((l) => (
            <LotCard
              key={l.id}
              lot={l}
              onOpen={() => onOpen(l.id)}
              showSamplePhoto={showSamplePhotos}
              showSettlement={type === "won"}
            />
          ))}
        </div>
      ) : (
        <Card>
          <EmptyState title={t("list_empty_title", "No catches found")} />
        </Card>
      )}
      <Pagination {...pagination} />
    </>
  );
}
