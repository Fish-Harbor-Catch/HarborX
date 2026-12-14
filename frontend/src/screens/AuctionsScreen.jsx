import React from "react";
import { PageHeader, PageTitle } from "../components/ui/PageContainer.jsx";
import { AuctionList } from "../components/domain/index.js";
import { useLanguage } from "../i18n.jsx";

/**
 * Screen 2: Modernized Auctions Screen.
 * Displays marketplace auctions with search, harbor filtering, sorting,
 * status tabs, and interactive lot cards.
 */
export function AuctionsScreen({
  role = "buyer",
  lots = [],
  search = "",
  setSearch,
  onSelectLot,
  title,
  mode = "auctions",
}) {
  const { t } = useLanguage();

  const visibleLots = lots.filter(
    (l) => role === "admin" || mode === "catches" || !["pending", "cancelled"].includes(l.status),
  );

  return (
    <section className="auctions-screen">
      <PageHeader>
        <PageTitle>{title || t("auctions_title", "Auctions")}</PageTitle>
      </PageHeader>

      <AuctionList
        showSamplePhotos
        lots={visibleLots}
        search={search}
        setSearch={setSearch}
        onOpen={onSelectLot}
        role={role}
        type={mode}
      />
    </section>
  );
}
