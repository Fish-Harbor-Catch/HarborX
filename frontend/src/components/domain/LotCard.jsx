import React from "react";
import { Ship, MapPin, Clock, ArrowRight } from "lucide-react";
import { Link } from "react-router";
import { Timer } from "./Timer.jsx";
import { Badge } from "../ui/Badge.jsx";
import { Button } from "../ui/Button.jsx";
import { money, date } from "../../api.js";
import { useLanguage } from "../../i18n.jsx";
import { CatchPhoto } from "./CatchPhoto.jsx";

const sampleSpecies = new Set([
  "yellowfin_tuna",
  "seer_fish",
  "skipjack_tuna",
  "prawns",
  "sardine",
  "mackerel",
]);

/**
 * Modernized Lot Card component for auction catches.
 * Displays artwork, grade, active status badge, pricing, bids, and round timer.
 */
export function LotCard({ lot: l, onOpen, showSamplePhoto = false, showSettlement = false }) {
  const { t } = useLanguage();
  const active = l.status === "live" && new Date(l.round_ends_at) > new Date();

  const speciesKey = l.species?.trim().toLowerCase().replace(/\s+/g, "_");
  const samplePhoto =
    showSamplePhoto && !l.photo_version && sampleSpecies.has(speciesKey)
      ? speciesKey.replace(/_/g, "-")
      : null;
  const speciesLabel =
    (speciesKey && t(`species_${speciesKey}`, null)) || l.species;
  const harborKey = l.harbor?.toLowerCase().replace(/\s+/g, "_");
  const harborName = (harborKey && t(`harbor_${harborKey}`, null)) || l.harbor;
  const harborText = t("harbor_suffix", `${harborName} harbor`, {
    harbor: harborName,
  });

  return (
    <article className="lot-card">
      {samplePhoto ? (
        <figure className="lot-sample-photo">
          <img
            className="lot-catch-photo"
            src={`/demo-catches/${samplePhoto}.jpg`}
            alt=""
            loading="lazy"
            decoding="async"
          />
          <figcaption>
            <a
              href={`/public-home/image-credits.html#demo-catch-${samplePhoto}`}
            >
              {t("lot_sample_photo", "Sample photo")}
            </a>
          </figcaption>
        </figure>
      ) : (
        <CatchPhoto lot={l} className="lot-catch-photo" />
      )}
      <div className="lot-card-status">
        <span className="lot-grade">
          {t("lot_card_grade", `Grade ${l.grade}`, { grade: l.grade })}
        </span>
        <span className="lot-status">
          <Badge
            status={
              active ? "live" : l.status === "live" ? "scheduled" : l.status
            }
          >
            {l.status === "live"
              ? active
                ? t("status_live", "Live auction")
                : t("helper_round_ended", "Round ended")
              : l.status === "pending"
                ? t("status_pending", "Awaiting review")
                : t(`status_${l.status}`, l.status)}
          </Badge>
        </span>
      </div>

      <div className="lot-body">
        <div className="lot-title">
          <div>
            <small>{l.code}</small>
            <h3>{speciesLabel}</h3>
          </div>
          <span className="weight-chip">{money(l.weight)} kg</span>
        </div>

        <div className="lot-meta">
          <span>
            <Ship size={13} aria-hidden="true" />
            {l.boat_name}
          </span>
          <span>
            <MapPin size={13} aria-hidden="true" />
            {harborText}
          </span>
        </div>

        <div className="lot-price">
          <div>
            <small>
              {showSettlement
                ? t("won_final_price", "Final sale price")
                : l.highest_bid
                ? t("lot_card_highest_bid", "Highest bid")
                : t("lot_card_base_price", "Base price")}
            </small>
            <strong>
              LKR {money(showSettlement ? l.final_price : l.highest_bid || l.base_price)}
              {!showSettlement && <span>{t("lot_card_per_kg", "/ kg")}</span>}
            </strong>
          </div>
          {showSettlement ? <Badge status={l.payment_status} /> : <small>
            {t("lot_card_bids", `${l.bid_count} bids`, { count: l.bid_count })}
            <br />
            {l.round
              ? t("lot_card_round_of", `Round ${l.round} of 3`, {
                  round: l.round,
                })
              : null}
          </small>}
        </div>

        <div className="lot-bottom">
          {showSettlement && (
            <Link className="btn text" to={`/buyer/payments?lot=${encodeURIComponent(l.code)}`}>
              {t("won_view_invoice", "View invoice")}
            </Link>
          )}
          {(l.status === "live" || l.status === "scheduled") && (
            <span>
              <Clock size={13} aria-hidden="true" />
              {l.status === "live" ? (
                <Timer until={l.round_ends_at} />
              ) : (
                `ETA ${date(l.arrival_at, { day: undefined, month: undefined })}`
              )}
            </span>
          )}
          <Button variant="text" onClick={onOpen}>
            {t("action_view_lot", "View lot")}
            <ArrowRight size={14} aria-hidden="true" />
          </Button>
        </div>
      </div>
    </article>
  );
}
