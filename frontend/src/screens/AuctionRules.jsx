import React, { useEffect, useRef } from "react";
import { useLocation } from "react-router";
import { ShieldCheck } from "lucide-react";
import { CardHeader } from "../components/ui/Card.jsx";
import { useLanguage } from "../i18n.jsx";

const rulesData = [
  [
    "Prices are per kilogram",
    "The first bid must meet the base price. Later bids must meet the highest bid plus the lot’s minimum increment.",
  ],
  [
    "Up to three rounds",
    "Verified Buyers may join any active round. Only the Auction Manager can start, end, or close auctions.",
  ],
  [
    "Server order decides equal bids",
    "The first valid bid committed by the server is accepted. Equal subsequent bids are rejected. Device clocks are not used.",
  ],
  [
    "Verify the catch before final sale",
    "The manager confirms arrival and inspected weight. A weight different from the advertised catch requires cancellation and relisting.",
  ],
  [
    "Offline drafts, online bidding",
    "Catch drafts can be saved on this device. Bids require a connection and server confirmation; they are never queued offline.",
  ],
  [
    "Payments and commission",
    "The manager records received payments and references. The configured harbor commission is deducted from seller proceeds. No online payment gateway is included.",
  ],
];

export function AuctionRules() {
  const { t } = useLanguage();
  const { hash, key } = useLocation();
  const heading = useRef(null);

  useEffect(() => {
    if (hash === "#auction-rules") {
      heading.current?.focus({ preventScroll: true });
      heading.current?.scrollIntoView({ block: "start" });
    }
  }, [hash, key]);

  return (
    <section
      className="panel rules-panel"
      id="auction-rules"
      aria-labelledby="auction-rules-heading"
    >
      <CardHeader>
        <div>
          <h2 id="auction-rules-heading" tabIndex={-1} ref={heading}>
            {t("settings_rules_heading", "Auction rules")}
          </h2>
        </div>
        <ShieldCheck size={20} aria-hidden="true" />
      </CardHeader>

      {rulesData.map(([title, text], i) => (
        <div className="rule" key={title}>
          <span>{String(i + 1).padStart(2, "0")}</span>
          <div>
            <strong>{t(`settings_rule${i + 1}_title`, title)}</strong>
            <p>{t(`settings_rule${i + 1}_text`, text)}</p>
          </div>
        </div>
      ))}
    </section>
  );
}
