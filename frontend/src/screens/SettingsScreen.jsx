import React, { useEffect, useRef, useState } from "react";
import { createCommissionSubmitter } from "../commission-settings.js";
import { UserRound, ShieldCheck, Check } from "lucide-react";
import {
  PageHeader,
  PageTitle,
  PageDescription,
} from "../components/ui/PageContainer.jsx";
import { Card, CardHeader } from "../components/ui/Card.jsx";
import { Button } from "../components/ui/Button.jsx";
import { api, initials } from "../api.js";
import { ROLES_LABEL } from "../components/layout/nav-config.js";
import { LanguageSwitcher, useLanguage } from "../i18n.jsx";

/**
 * Screen 9: Modernized Settings and Auction Rules Screen.
 * Account profile updating, verification badge, language selection, and codified harbor rules.
 */
export function SettingsScreen({ user, onUser, run, busy = false }) {
  const { lang, t } = useLanguage();
  const [showPasswords, setShowPasswords] = useState(false);
  const [passwordError, setPasswordError] = useState("");
  const [passwordSuccess, setPasswordSuccess] = useState(false);
  const [commission, setCommission] = useState("");
  const [commissionCurrent, setCommissionCurrent] = useState(null);
  const [commissionBusy, setCommissionBusy] = useState(false);
  const [commissionMessage, setCommissionMessage] = useState("");
  const commissionSubmit = useRef(createCommissionSubmitter(api));
  useEffect(() => {
    if (user?.role !== "admin") return;
    let active = true;
    api("/health").then((result) => {
      if (active) { setCommissionCurrent(result.commission_rate); setCommission(String(result.commission_rate)); }
    }).catch(() => { if (active) setCommissionMessage("commission_load_error"); });
    return () => { active = false; };
  }, [user?.role]);
  const saveCommission = async (event) => {
    event.preventDefault();
    setCommissionBusy(true);
    setCommissionMessage("");
    const result = await commissionSubmit.current(commission);
    if (result.status === "success") {
      setCommissionCurrent(result.rate);
      setCommission(String(result.rate));
      setCommissionMessage("commission_success");
    } else if (result.status === "invalid") setCommissionMessage("commission_invalid");
    else if (result.status === "error") setCommissionMessage("commission_save_error");
    if (result.status !== "busy") setCommissionBusy(false);
  };
  const handlePassword = async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const current = data.get("current_password");
    const next = data.get("new_password");
    setPasswordError("");
    setPasswordSuccess(false);
    if (next.length < 12 || next.length > 128) {
      setPasswordError(t("password_length_error", "Use 12 to 128 characters."));
      return;
    }
    if (next !== data.get("confirm_password")) {
      setPasswordError(t("password_mismatch", "New passwords do not match."));
      return;
    }
    if (next === current) {
      setPasswordError(t("password_same", "Choose a different password."));
      return;
    }
    try {
      await api("/auth/password", { method: "PATCH", body: { current_password: current, new_password: next } });
      form.reset();
      setPasswordSuccess(true);
    } catch (error) {
      setPasswordError(error.status === 403 ? t("password_wrong", "Current password is incorrect.") : t("password_failed", "Could not change password. Please try again."));
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    await run(async () => {
      const d = await api("/auth/profile", {
        method: "PATCH",
        body: {
          name: f.get("name"),
          phone: f.get("phone"),
          boat_name: f.get("boat_name") || "",
        },
      });
      onUser(d.user);
    }, t("settings_updated_toast", "Your profile was updated."));
  };

  const effectiveRole = user?.role || "seller";
  const roleLabel = user?.role === "admin" && user?.auction_operator
    ? t("role_auction_officer", "Harbor Auction Officer")
    : t(`role_${effectiveRole}`, ROLES_LABEL[effectiveRole] || effectiveRole);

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

  return (
    <>
      <PageHeader>
        <PageTitle
          eyebrow={t("settings_eyebrow", "ACCOUNT & SETTINGS")}
          description={t("settings_desc", "Profile details, display language, and harbor operating rules.")}
        >
          {t("settings_title", "Settings")}
        </PageTitle>
      </PageHeader>

      <div className="settings-grid">
        {user?.role === "admin" && (
          <form className="panel form-panel" onSubmit={saveCommission}>
            <h2>{t("commission_heading", "Harbor commission")}</h2>
            <p>{t("commission_future", "Changes apply to future auction closures; past sales retain their original rate.")}</p>
            <p>{t("commission_current", "Current rate")}: {commissionCurrent === null ? t("commission_loading", "Loading…") : `${commissionCurrent}%`}</p>
            <label>{t("commission_input", "Commission rate (%)")}
              <input type="number" min="0" max="100" step="0.01" required value={commission} onChange={(e) => setCommission(e.target.value)} />
            </label>
            <button className="btn primary" disabled={commissionBusy || commissionCurrent === null}>{commissionBusy ? t("commission_saving", "Saving…") : t("commission_save", "Save commission")}</button>
            {commissionMessage && <p role="status">{t(commissionMessage)}</p>}
          </form>
        )}
        <form className="panel form-panel" onSubmit={handleSubmit}>
          <CardHeader>
            <div>
              <h2>{t("settings_profile_heading", "Account profile")}</h2>
              <p>{t("settings_profile_sub", "Name, phone number, and boat registration.")}</p>
            </div>
            <UserRound size={20} aria-hidden="true" />
          </CardHeader>

          <div className="profile-summary">
            <span className="avatar big" aria-hidden="true">
              {initials(user?.name)}
            </span>
            <div>
              <strong>{user?.name}</strong>
              <small>
                {roleLabel} ·{" "}
                {t(
                  `status_${user?.verification_status || (user?.verified ? "verified" : "pending")}`,
                  user?.verification_status || (user?.verified ? "Verified" : "Awaiting verification"),
                )}
              </small>
            </div>
          </div>

          <div className="language-pref-box">
            <div className="lang-pref-info">
              <strong>{t("settings_lang_title", "Display Language / இடைமுக மொழி / භාෂාව")}</strong>
              <small>{t("settings_lang_desc", "Choose English, தமிழ், or සිංහල for the harbor interface")}</small>
            </div>
            <LanguageSwitcher />
          </div>

          <label>
            {t("settings_name_label", "Full name")}
            <input
              name="name"
              defaultValue={user?.name}
              required
              minLength={2}
            />
          </label>

          <label>
            {t("settings_email_label", "Email address")}
            <input value={user?.email || ""} disabled />
            <small>{t("settings_email_help", "Email changes require manager assistance.")}</small>
          </label>

          <label>
            {t("settings_phone_label", "Phone number")}
            <input
              name="phone"
              defaultValue={user?.phone || ""}
              type="tel"
              maxLength={30}
            />
          </label>

          {user?.role === "seller" && (
            <label>
              {t("settings_boat_label", "Boat name")}
              <input
                name="boat_name"
                defaultValue={user?.boat_name || ""}
                maxLength={100}
              />
            </label>
          )}

          <Button
            type="submit"
            variant="primary"
            disabled={busy}
            icon={<Check size={15} aria-hidden="true" />}
          >
            {t("action_save_changes", "Save changes")}
          </Button>
        </form>

        <form className="panel form-panel" onSubmit={handlePassword}>
          <CardHeader><div><h2>{t("password_heading", "Change password")}</h2><p>{t("password_help", "Other sessions will be signed out.")}</p></div></CardHeader>
          <label>{t("password_current", "Current password")}<input name="current_password" type={showPasswords ? "text" : "password"} autoComplete="current-password" required maxLength={128} /></label>
          <label>{t("password_new", "New password")}<input name="new_password" type={showPasswords ? "text" : "password"} autoComplete="new-password" required maxLength={128} /></label>
          <label>{t("password_confirm", "Confirm new password")}<input name="confirm_password" type={showPasswords ? "text" : "password"} autoComplete="new-password" required maxLength={128} /></label>
          <button type="button" className="btn secondary" onClick={() => setShowPasswords(!showPasswords)}>{showPasswords ? t("password_hide", "Hide passwords") : t("password_show", "Show passwords")}</button>
          {passwordError && <p role="alert">{passwordError}</p>}
          {passwordSuccess && <p role="status">{t("password_success", "Password changed.")}</p>}
          <Button type="submit" variant="primary" disabled={busy}>{t("password_heading", "Change password")}</Button>
        </form>
        <section className="panel rules-panel">
          <CardHeader>
            <div>
              <h2>{t("settings_rules_heading", "Auction rules")}</h2>
              <p>{t("settings_rules_sub", "Operating rules governing bidding, inspection, and payment settlement.")}</p>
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
      </div>
    </>
  );
}
