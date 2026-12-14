import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

let vite, LoginPage, RegisterPage, LanguageProvider, PaymentsScreen, SettingsScreen, LotModal, TRANSLATIONS, PaymentHistoricalInfo, PaymentMonitoringScreen, ReportsScreen, ActivityList, Modal;
before(async () => {
  // Transform the real JSX with the project's existing Vite tooling.
  vite = await createServer({
    root: fileURLToPath(new URL("../", import.meta.url)),
    configFile: false,
    plugins: [{ name: "test-pwa", resolveId(id) { if (id === "virtual:pwa-register/react") return "\0test-pwa"; }, load(id) { if (id === "\0test-pwa") return "export function useRegisterSW() { return { needRefresh: [false, () => {}], offlineReady: [false, () => {}], updateServiceWorker: () => {} }; }"; } }],
    server: { middlewareMode: true, watch: null, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
  });
  ({ default: LoginPage } = await vite.ssrLoadModule(
    "/src/features/auth/LoginPage.jsx",
  ));
  ({ default: RegisterPage } = await vite.ssrLoadModule(
    "/src/features/auth/RegisterPage.jsx",
  ));
  ({ LanguageProvider, TRANSLATIONS } = await vite.ssrLoadModule("/src/i18n.jsx"));
  ({ PaymentsScreen } = await vite.ssrLoadModule("/src/screens/PaymentsScreen.jsx"));
  ({ SettingsScreen } = await vite.ssrLoadModule("/src/screens/SettingsScreen.jsx"));
  ({ LotModal } = await vite.ssrLoadModule("/src/App.jsx"));
  ({ PaymentHistoricalInfo } = await vite.ssrLoadModule("/src/PaymentHistoricalInfo.jsx"));
  ({ PaymentMonitoringScreen } = await vite.ssrLoadModule("/src/screens/PaymentMonitoringScreen.jsx"));
  ({ ReportsScreen } = await vite.ssrLoadModule("/src/screens/ReportsScreen.jsx"));
  ({ ActivityList } = await vite.ssrLoadModule("/src/components/domain/ActivityList.jsx"));
  ({ Modal } = await vite.ssrLoadModule("/src/components/ui/Modal.jsx"));
});
test("modal close control renders in the selected language", () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  try {
    for (const language of ["en", "ta", "si"]) {
      Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => language } });
      const html = render(Modal, { title: "Test" });
      assert.ok(html.includes(`aria-label="${TRANSLATIONS[language].modal_close_dialog}"`), language);
    }
  } finally {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else delete globalThis.localStorage;
  }
});
test('activity user text is escaped instead of rendered as executable HTML', () => {
  const html=render(ActivityList,{events:[{action:'Payment recorded',detail:'<img src=x onerror=alert(1)>',code:'<script>alert(2)</script>',created_at:'2026-01-01T00:00:00Z'}]});
  assert.ok(html.includes('&lt;img'));assert.ok(html.includes('&lt;script&gt;'));assert.doesNotMatch(html,/<script>|<img src=x/);
});
test('report screen renders accessible report sections and period controls', () => {
  const html = render(ReportsScreen, {});
  for (const label of ['Financial overview','Report sections','Recorded payment activity']) assert.ok(html.includes(label), label);
  assert.match(html, /name="period"/);
  assert.match(html, /<label>Report sections<select>/);
  assert.match(html, /<option value="summary" selected="">/);
});
test("historical preview renders recorded settlement and unknown attribution", () => {
  const html = render(PaymentHistoricalInfo, { historical: { historical_evidence: "buyer_attribution_unknown", recorded_overdue_occurrences: ["2025-01-01T00:00:00Z"], recorded_settlement_at: "2025-01-02T00:00:00Z", recorded_late_settlement: true } });
  assert.match(html, /Recorded overdue invoices/); assert.match(html, /Recorded settlement/); assert.match(html, /Confirmed buyer lateness: unknown/); assert.match(html, /2 Jan 2025, 05:30/);
});
test("historical preview renders insufficient evidence without a definitive settlement claim", () => {
  const html = render(PaymentHistoricalInfo, { historical: { historical_evidence: "insufficient", recorded_overdue_occurrences: [], recorded_settlement_at: null } });
  assert.match(html, /Insufficient historical evidence/); assert.match(html, /Unknown or unavailable/);
});
test("monitoring preview is initially hidden for every role", () => {
  for (const role of ["admin", "buyer", "seller"]) assert.doesNotMatch(render(PaymentMonitoringScreen, { role }), /Payment monitoring preview/);
});
function renderLot(role, status, balance = 100) {
  const user = { id: role === "seller" ? "seller" : role === "buyer" ? "buyer" : "admin", role, verification_status: status };
  const closed = status === "closed";
  const lot = { id: "lot", code: "LOT-1", species: "Tuna", seller_id: "seller", winner_id: "buyer", status: closed ? "closed" : "live", round_ends_at: "2099-01-01T00:00:00Z", highest_bid: null, base_price: 100, min_increment: 10, weight: 1, final_price: 100, commission: 5, commission_rate: 5, seller_net: 95, balance, outstanding_balance: balance, payment_status: balance ? "Pending" : "Paid" };
  return render(LotModal, { id: "lot", user, online: true, busy: false, close: () => {}, run: () => {}, toast: () => {}, initialData: { lot, bids: [], events: [] }, initialPayments: [{ id: "payment", amount: 100, effective_amount: 100, reference: "RECEIPT", method: "cash" }], initialTab: closed ? "payments" : "details" });
}
test("verified buyer can render enabled bidding controls", () => {
  const html = renderLot("buyer", "verified");
  assert.match(html, /<button class="btn primary full">[^]*?Place bid/); assert.doesNotMatch(html, /Verification required/);
});
test("pending and rejected buyers render disabled bid submission", () => {
  for (const status of ["pending", "rejected"]) {
    const html = renderLot("buyer", status);
    assert.match(html, /Verification required/); assert.match(html, /disabled=""[^>]*>[^]*?Verification required/);
  }
});
test("only admins render payment recording and correction controls", () => {
  const admin = renderLot("admin", "closed");
  assert.match(admin, /Record a received payment/); assert.match(admin, /Correct payment/);
  for (const role of ["buyer", "seller"]) { const html = renderLot(role, "closed"); assert.doesNotMatch(html, /Record a received payment|Correct payment/); }
});
test("eligible admin sees deadline extension while buyer and seller do not", () => {
  const lot = { id: "lot", code: "LOT-1", species: "Tuna", seller_id: "seller", winner_id: "buyer", status: "closed", final_price: 100, commission: 5, commission_rate: 5, seller_net: 95, balance: 100, outstanding_balance: "100.00", payment_due_at: "2030-01-01T00:00:00Z", original_payment_due_at: "2030-01-01T00:00:00Z", server_time: "2029-01-01T00:00:00Z", payment_status: "Pending" };
  for (const role of ["admin", "buyer", "seller"]) {
    const html = render(LotModal, { id: "lot", user: { id: role, role }, online: true, close: () => {}, run: () => {}, toast: () => {}, initialData: { lot, bids: [], events: [] }, initialTab: "payments" });
    if (role === "admin") assert.match(html, /Extend payment deadline/); else assert.doesNotMatch(html, /Extend payment deadline/);
  }
});
test("fully paid invoice retains admin correction controls without payment form", () => {
  const html = renderLot("admin", "closed", 0);
  assert.match(html, /Correct payment/); assert.doesNotMatch(html, /Record a received payment/); assert.match(html, /0\.00/);
});
test("commission controls render only for administrators", () => {
  for (const role of ["admin", "buyer", "seller"]) {
    const html = render(SettingsScreen, { user: { id: "user", name: "Test User", role }, onUser: () => {}, run: () => {} });
    if (role === "admin") assert.match(html, /Save commission/);
    else assert.doesNotMatch(html, /Save commission/);
  }
});
test("commission settings translations exist in English, Tamil and Sinhala", () => {
  const keys = ["commission_heading", "commission_future", "commission_current", "commission_input", "commission_save", "commission_loading", "commission_saving", "commission_load_error", "commission_invalid", "commission_success", "commission_save_error"];
  for (const language of ["en", "ta", "si"]) {
    for (const key of keys) assert.ok(TRANSLATIONS[language][key], `${language}: ${key}`);
  }
});
test("all translation dictionaries have matching nonempty keys", () => {
  const english = Object.keys(TRANSLATIONS.en).sort();
  for (const language of ["ta", "si"]) assert.deepEqual(Object.keys(TRANSLATIONS[language]).sort(), english, language);
  for (const language of ["en", "ta", "si"]) for (const key of english) assert.ok(TRANSLATIONS[language][key], `${language}: ${key}`);
});
test("payment correction translations exist in English, Tamil and Sinhala", () => {
  const keys = ["corr_title", "corr_original", "corr_current", "corr_outstanding", "corr_amount", "corr_reason", "corr_reason_hint", "corr_confirm", "corr_cancel", "corr_submitting", "corr_reverse_warning", "corr_invalid", "corr_conflict", "corr_balance_error", "corr_storage", "corr_success", "corr_uncertain", "corr_offline", "corr_failed", "corr_key_conflict", "corr_missing", "corr_payment", "corr_previous", "corr_recorded_by", "corr_date", "corr_retry", "phase4_history", "correction_estimate", "correction_retry_preview", "correction_preview_invalid"];
  for (const language of ["en", "ta", "si"]) for (const key of keys) assert.ok(TRANSLATIONS[language][key], `${language}: ${key}`);
});
test("payment dashboard renders backend financial figures for each role", () => {
  const invoices = [{ id: "lot-1", code: "LOT-1", species: "Tuna", winner_name: "Buyer", final_price: "100.05", commission_rate: "5.00", commission: "5.00", seller_net: "95.05", paid_amount: "20.00", outstanding_balance: "80.05", payment_status: "Partially Paid" }];
  for (const role of ["admin", "buyer", "seller"]) {
    const html = render(PaymentsScreen, { invoices, role, onOpen: () => {} });
    assert.match(html, /LOT-1/);
    assert.match(html, /100\.05/);
    assert.match(html, /95\.05/);
    assert.match(html, /80\.05/);
    assert.match(html, /Payments received from buyers/);
  }
});
test("payment dashboard displays exact overdue totals from authorized invoices", () => {
  const invoices = [{ id: "a", code: "A", species: "Tuna", final_price: "100.05", commission: "0", seller_net: "100.05", paid_amount: "0", outstanding_balance: "100.05", payment_status: "Overdue" }, { id: "b", code: "B", species: "Tuna", final_price: "0.10", commission: "0", seller_net: "0.10", paid_amount: "0", outstanding_balance: "0.10", payment_status: "Overdue" }];
  const html = render(PaymentsScreen, { invoices, role: "admin", onOpen: () => {} });
  assert.match(html, /Overdue outstanding balance/); assert.match(html, /100\.15/); assert.match(html, /Overdue invoices/);
});
after(async () => {
  await vite?.close();
});

function render(Page, props = {}) {
  return renderToStaticMarkup(
    React.createElement(
      LanguageProvider,
      null,
      React.createElement(Page, {
        email: "member@example.com",
        password: "ExistingPassword2026!",
        role: "buyer",
        ...props,
      }),
    ),
  );
}

test("LoginPage renders sign-in fields without registration-only fields", () => {
  const html = render(LoginPage);
  assert.match(html, /Sign in to HarborX/);
  assert.match(html, /value="member@example.com"/);
  assert.match(html, /type="password"/);
  assert.match(html, /minLength="1"/);
  assert.match(html, /autoComplete="current-password"/);
  assert.match(html, /New to HarborX\?/);
  assert.doesNotMatch(html, /name="name"|name="phone"|role="radiogroup"/);
});

test("RegisterPage defaults to buyer with existing validation and verification notice", () => {
  const html = render(RegisterPage);
  assert.match(html, /Create your account/);
  assert.match(
    html,
    /<input(?=[^>]*name="name")(?=[^>]*required="")(?=[^>]*minLength="2")[^>]*>/,
  );
  assert.match(html, /name="role" value="buyer"/);
  assert.match(html, /<input(?=[^>]*name="phone")(?=[^>]*type="tel")[^>]*>/);
  assert.match(html, /minLength="12"/);
  assert.match(html, /maxLength="128"/);
  assert.match(html, /autoComplete="new-password"/);
  assert.match(html, /Buyers need manager verification before placing bids/);
  assert.match(html, /Already have an account\?/);
  assert.doesNotMatch(html, /name="boat_name"/);
});

test("RegisterPage exposes boat details only for sellers and keeps exactly two roles", () => {
  const html = render(RegisterPage, { role: "seller" });
  assert.match(html, /name="role" value="seller"/);
  assert.match(html, /name="boat_name"/);
  assert.equal((html.match(/role="radio"/g) || []).length, 2);
  assert.equal((html.match(/aria-checked="true"/g) || []).length, 1);
});
