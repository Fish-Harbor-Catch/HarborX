import React, { useState, useEffect, useCallback, useEffectEvent, useRef } from "react";
import { flushSync } from "react-dom";
import { recordNavigation } from "./app/navigation-diagnostics.js";
import { DeadlineExtension } from "./DeadlineExtension.jsx";
import { PaymentHistoricalInfo } from "./PaymentHistoricalInfo.jsx";
import {
  paymentIntentForSubmission,
  correctionIntentForSubmission,
  correctionBalancePreview,
  retainFinancialIntent,
  readFinancialIntent,
} from "./payment-retry.js";
import { CatchPhoto } from "./components/domain/CatchPhoto.jsx";
import {
  Anchor,
  LayoutDashboard,
  Gavel,
  Fish,
  Wallet,
  Users,
  BarChart3,
  Settings,
  LogOut,
  Search,
  Bell,
  ChevronRight,
  ArrowUpRight,
  ArrowDownLeft,
  Plus,
  MapPin,
  Clock,
  Ship,
  Scale,
  CheckCircle2,
  X,
  Menu,
  ArrowRight,
  Activity,
  Download,
  ShieldCheck,
  Wifi,
  WifiOff,
  RefreshCw,
  Check,
  AlertCircle,
  Filter,
  SlidersHorizontal,
  FileText,
  ChevronDown,
  Layers,
  TrendingUp,
  ArrowLeft,
  LifeBuoy,
  Info,
} from "lucide-react";
import { api, money, financialAmount, date, initials, createId } from "./api.js";
import { LanguageProvider, useLanguage } from "./i18n.jsx";
import { useDraftVault } from "./useDraftVault.js";
import { DraftPanel, OfflineWorkspace } from "./DraftPanel.jsx";
import { AppShell } from "./components/layout/index.js";
import { Logo } from "./components/layout/index.js";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState as Empty,
  LoadingIndicator,
  Modal,
} from "./components/ui/index.js";
import {
  FishArt,
  HarborArt,
  Timer,
  LotCard,
  AuctionList,
  ActivityList,
} from "./components/domain/index.js";
import {
  OverviewScreen,
  AuctionsScreen,
  CatchesScreen,
  BidsScreen,
  WonLotsScreen,
  PaymentsScreen,
  UsersScreen,
  ReportsScreen,
  ActivityScreen,
  SettingsScreen,
} from "./screens/index.js";
import PwaStatus from "./PwaStatus.jsx";
import { activeRound, registeredBoats } from "./workspace-data.js";
import { BoatsScreen } from "./screens/BoatsScreen.jsx";
import { BrowserRouter, useLocation, useNavigate } from "react-router";
import AuthPages from "./features/auth/AuthPages.jsx";
import ApplicationRoutes from "./app/router.jsx";
import { workspaceRoute, pagePath } from "./app/route-config.js";
import {
  activeOfflineOwner,
  verifyDraftOwner,
  revokeOfflineAccess,
  announceAccountChange,
  listenAccountChanges,
} from "./draft-store.js";

const NAV = {
  overview: ["Overview", LayoutDashboard],
  auctions: ["Auctions", Gavel],
  catches: ["My catches", Fish],
  bids: ["My bids", Layers],
  won: ["Won lots", ShieldCheck],
  payments: ["Payments", Wallet],
  users: ["User management", Users],
  reports: ["Reports", BarChart3],
  activity: ["Activity log", Activity],
  settings: ["Settings", Settings],
};
const rolesLabel = {
  admin: "Auction Manager",
  seller: "Seller",
  buyer: "Buyer",
};

function HarborApp() {
  const [user, setUser] = useState(null),
    [ready, setReady] = useState(false),
    [demo, setDemo] = useState(false),
    [lots, setLots] = useState([]),
    [invoices, setInvoices] = useState([]),
    [users, setUsers] = useState([]),
    [bids, setBids] = useState([]),
    [events, setEvents] = useState([]),
    [notice, setNotice] = useState(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [selected, setSelected] = useState(null),
    [catchForm, setCatchForm] = useState(null),
    [search, setSearch] = useState(""),
    [sidebar, setSidebar] = useState(false),
    [online, setOnline] = useState(navigator.onLine),
    [offlineOwner, setOfflineOwner] = useState(null),
    [localMode, setLocalMode] = useState(false);
  const { lang, t } = useLanguage();
  const location = useLocation();
  const navigate = useNavigate();
  const page = workspaceRoute(location.pathname)?.page || "overview";
  useEffect(() => {
    recordNavigation("render", { ready, role: user?.role || "guest" });
  }, [location.pathname, ready, user?.role]);
  const draftStore = useDraftVault(user);
  const pendingDrafts = draftStore.drafts.filter(
    (draft) => draft.state !== "synced",
  );
  const wasOnline = useRef(online);
  const reconnectOwner = useRef(null);
  const syncingDrafts = useRef(false);
  const [hasWorkspaceData, setHasWorkspaceData] = useState(false);
  useEffect(() => {
    setSearch("");
    setSidebar(false);
    setSelected(null);
    setCatchForm(null);
  }, [location.pathname]);
  // Avoid native transitions when returning from a protected workspace in WebKit.
  const hadAuthenticatedSession = useRef(false);
  if (user) hadAuthenticatedSession.current = true;
  const sessionGeneration = useRef(0);
  const refreshGeneration = useRef(0);
  function clearPrivateView() {
    sessionGeneration.current++;
    setSelected(null);
    setCatchForm(null);
    setLots([]);
    setInvoices([]);
    setEvents([]);
    setUsers([]);
    setBids([]);
    setSearch("");
    setHasWorkspaceData(false);
  }
  const toast = useCallback(
    (message, type = "success") => setNotice({ message, type, id: Date.now() }),
    [],
  );
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 6500);
    return () => clearTimeout(t);
  }, [notice]);
  useEffect(
    () =>
      listenAccountChanges(() => {
        clearPrivateView();
        setUser(null);
        setOfflineOwner(null);
        setLocalMode(false);
        setSelected(null);
        setCatchForm(null);
        setLots([]);
        setInvoices([]);
        setEvents([]);
        setUsers([]);
        setBids([]);
        setError("Account changed in another window. Sign in again.");
      }),
    [],
  );
  useEffect(() => {
    // Keep the local workspace open on reconnect, including any unsaved form.
    // Returning to the server session is an explicit action.
    if (!online && offlineOwner && !user) setLocalMode(true);
  }, [online, offlineOwner, user]);
  const restoreSession = useCallback(() => {
    recordNavigation("session", { phase: "start" });
    setReady(false);
    clearPrivateView();
    setUser(null);
    setError("");
    api("/health")
      .then((x) => setDemo(x.demo))
      .catch(() => {});
    return api("/auth/me")
      .then(async (x) => {
        await verifyDraftOwner(x.user).catch(() => {});
        recordNavigation("session", { phase: "valid", role: x.user.role });
        setUser(x.user);
      })
      .catch(async (e) => {
        recordNavigation("session", {
          phase: e.status === 401 ? "unauthenticated" : "unavailable",
        });
        if (e.status === 401) {
          await revokeOfflineAccess().catch(() => {});
          setOfflineOwner(null);
        }
        if (e.status !== 401) setError(e.message);
      })
      .finally(() => setReady(true));
  }, []);
  useEffect(() => {
    activeOfflineOwner()
      .then(setOfflineOwner)
      .catch(() => {});
    restoreSession();
    const yes = () => setOnline(true),
      no = () => setOnline(false);
    const hideCachedPage = (event) => {
      if (!event.persisted) return;
      // Commit neutral UI before the browser freezes the document and its DOM.
      flushSync(() => setReady(false));
    };
    const restoreCachedPage = (event) => {
      if (!event.persisted) return;
      activeOfflineOwner()
        .then(setOfflineOwner)
        .catch(() => {});
      restoreSession();
    };
    window.addEventListener("online", yes);
    window.addEventListener("offline", no);
    window.addEventListener("pagehide", hideCachedPage);
    window.addEventListener("pageshow", restoreCachedPage);
    return () => {
      window.removeEventListener("online", yes);
      window.removeEventListener("offline", no);
      window.removeEventListener("pagehide", hideCachedPage);
      window.removeEventListener("pageshow", restoreCachedPage);
    };
  }, []);
  const refresh = useCallback(async () => {
    if (!user) return;
    const generation = sessionGeneration.current;
    const request = ++refreshGeneration.current;
    const isCurrent = () =>
      generation === sessionGeneration.current && request === refreshGeneration.current;
    try {
      const results = await Promise.all([
        api("/lots"),
        api("/payments"),
        api("/activity"),
        user.role === "admin" ? api("/users") : Promise.resolve({ users: [] }),
        user.role === "buyer" ? api("/my-bids") : Promise.resolve({ bids: [] }),
      ]);
      if (!isCurrent()) return;
      setLots(results[0].lots);
      setInvoices(results[1].invoices);
      setEvents(results[2].events);
      setUsers(results[3].users);
      setBids(results[4].bids);
      setHasWorkspaceData(true);
      setError("");
    } catch (e) {
      if (!isCurrent()) return;
      if (e.status === 401) {
        clearPrivateView();
        await revokeOfflineAccess().catch(() => {});
        setUser(null);
        setOfflineOwner(null);
        setSelected(null);
        setCatchForm(null);
      } else setError(e.message);
      return false;
    }
  }, [user]);
  useEffect(() => {
    if (!online) return;
    refresh();
    const timer = setInterval(() => {
      if (!document.hidden && navigator.onLine) refresh();
    }, 8000);
    return () => clearInterval(timer);
  }, [online, refresh]);
  async function syncDrafts({ pendingOnly = false } = {}) {
    if (!online || busy || draftStore.busy || syncingDrafts.current) {
      toast("Reconnect before syncing your catches.", "error");
      return;
    }
    syncingDrafts.current = true;
    const generation = sessionGeneration.current;
    setBusy(true);
    try {
      const count = await draftStore.sync(
        (draft) => api("/lots", { method: "POST", body: draft }),
        async () => {
          const { user: current } = await api("/auth/me");
          if (generation !== sessionGeneration.current || current.id !== user?.id) {
            throw new Error("The seller session changed. Drafts were kept on this device.");
          }
          await verifyDraftOwner(current);
          return current;
        },
        { pendingOnly },
      );
      if (generation === sessionGeneration.current) {
        toast(`${count} catches synced for manager review.`);
        await refresh();
      }
    } catch (e) {
      if (generation !== sessionGeneration.current) return;
      toast(`Drafts are retained. ${e.message}`, "error");
      if (e.status === 401) {
        clearPrivateView();
        await revokeOfflineAccess().catch(() => {});
        setUser(null);
        setOfflineOwner(null);
      }
    } finally {
      syncingDrafts.current = false;
      setBusy(false);
    }
  }
  const syncAfterReconnect = useEffectEvent(() => {
    void syncDrafts({ pendingOnly: true });
  });
  useEffect(() => {
    const returned = online && !wasOnline.current;
    wasOnline.current = online;
    const sellerId = user?.role === "seller" ? user.id : null;
    if (returned) reconnectOwner.current = draftStore.unlocked ? sellerId : null;
    if (!online || reconnectOwner.current !== sellerId || !draftStore.unlocked) {
      reconnectOwner.current = null;
      return;
    }
    if (!sellerId || busy || draftStore.busy) return;
    reconnectOwner.current = null;
    if (draftStore.drafts.some((draft) => draft.state === "pending"))
      syncAfterReconnect();
  }, [online, user, draftStore.unlocked, draftStore.busy, draftStore.drafts, busy]);
  async function run(fn, message) {
    setBusy(true);
    try {
      await fn();
      if (message) toast(message);
      if ((await refresh()) === false) onRefreshFailure?.();
      return true;
    } catch (e) {
      toast(e.message, "error");
      if (e.status === 401) {
        clearPrivateView();
        setUser(null);
        setOfflineOwner(null);
        await revokeOfflineAccess().catch(() => {});
        window.location.replace("/login");
      }
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function logout() {
    if (await run(() => api("/auth/logout", { method: "POST" }))) {
      await revokeOfflineAccess().catch(() => {});
      announceAccountChange();
      clearPrivateView();
      setUser(null);
      setOfflineOwner(null);
      setSelected(null);
      setLots([]);
      setSearch("");
      navigate("/login", { replace: true });
      recordNavigation("logout");
    }
  }
  function go(p) {
    const path = pagePath(user.role, p);
    recordNavigation("menu", { destination: path });
    if (path && path !== location.pathname) navigate(path);
    else if (p === "overview" && location.hash === "#auction-rules") {
      navigate(path);
      window.scrollTo({ top: 0 });
    }
    setSearch("");
    setSidebar(false);
  }
  if (!ready)
    return (
      <div className="loading">
        <Logo />
        <span className="spinner" />
        <p>{t("loading_harbor", "Loading HarborX…")}</p>
      </div>
    );
  const toastEl = notice && (
    <div key={notice.id} role="status" className={`toast ${notice.type}`}>
      {notice.type === "error" ? (
        <AlertCircle size={20} />
      ) : (
        <CheckCircle2 size={20} />
      )}
      <span>{notice.message}</span>
      <button onClick={() => setNotice(null)} aria-label="Dismiss notification">
        <X size={17} />
      </button>
    </div>
  );
  const offline =
    !user && offlineOwner ? (
      <>
        <OfflineWorkspace
          owner={offlineOwner}
          renderForm={(props) => <CatchForm {...props} />}
          onReturn={async () => {
            setLocalMode(false);
            setOfflineOwner(null);
            await restoreSession();
            navigate("/login", { replace: true });
          }}
        />
        <PwaStatus />
      </>
    ) : null;
  if (!user)
    return (
      <>
        {error && (
          <div className="server-error">
            {error}
            <button onClick={restoreSession}>Retry</button>
          </div>
        )}
        <ApplicationRoutes
          user={user}
          nativeTransitions={!hadAuthenticatedSession.current}
          offline={offline}
          preferOffline={Boolean(offline && (localMode || !online))}
          auth={
            <>
              <AuthPages
                onLogin={async (u) => {
                  await verifyDraftOwner(u).catch(() =>
                    toast("Signed in. Local storage is unavailable.", "error"),
                  );
                  announceAccountChange();
                  clearPrivateView();
                  setUser(u);
                  setError("");
                }}
                toast={toast}
              />
              {offlineOwner && (
                <div className="local-entry">
                  <button
                    className="btn secondary"
                    onClick={() => {
                      setLocalMode(true);
                      navigate("/offline");
                    }}
                  >
                    Open saved local drafts
                  </button>
                </div>
              )}
              <PwaStatus />
            </>
          }
        />
        {toastEl}
      </>
    );
  const role = user.role,
    buyerVerified = user.verification_status
      ? user.verification_status === "verified"
      : user.verified,
    own = lots.filter((l) => l.seller_id === user.id),
    visible = role === "seller" ? own : lots,
    live = lots.filter((lot) => activeRound(lot)),
    won = lots.filter((l) => l.winner_id === user.id),
    relevant = role === "buyer" ? won : visible;
  const nav =
    role === "admin"
      ? ["overview", "auctions", "users", "payments", "reports"]
      : role === "seller"
        ? ["overview", "catches", "auctions", "payments"]
        : ["overview", "auctions", "bids", "won", "payments"];
  const outstanding = invoices.reduce((n, l) => n + Number(l.balance), 0),
    sales = relevant.reduce((n, l) => n + Number(l.final_price || 0), 0);
  const boats = registeredBoats(role === "admin" ? users : [user]);
  const paidInvoices = invoices.filter((invoice) => invoice.payment_status === "Paid");
  const stats =
    role === "admin"
      ? [
          {
            label: t("overview_stat_total_value", "Total auction value"),
            value: `LKR ${money(lots.reduce((n, l) => n + Number(l.final_price || 0), 0))}`,
            sub: t(
              "overview_stat_total_value_sub",
              "Across completed auctions",
            ),
            icon: TrendingUp,
            color: "teal",
          },
          {
            label: t("overview_stat_live_auctions", "Live auctions"),
            value: live.length,
            sub: `${lots.filter((l) => l.status === "scheduled").length} ${t("overview_stat_live_auctions_sub", "{count} ready to start").replace("{count}", "").trim()}`,
            icon: Gavel,
            color: "blue",
          },
          {
            label: t("overview_stat_registered_users", "Registered users"),
            value: users.length,
            sub: `${users.filter((u) => u.role === "buyer" && (u.verification_status || (u.verified ? "verified" : "pending")) === "pending").length} ${t("overview_stat_registered_users_sub", "{count} buyers awaiting verification").replace("{count}", "").trim()}`,
            icon: Users,
            color: "purple",
          },
          {
            label: t("overview_stat_participants", "Sellers and buyers"),
            value: `${users.filter((account) => account.role === "seller").length} / ${users.filter((account) => account.role === "buyer").length}`,
            icon: Users,
            color: "purple",
          },
          {
            label: t("overview_stat_registered_boats", "Registered boats"),
            value: boats.length,
            icon: Ship,
            color: "blue",
          },
          {
            label: t("overview_stat_catch_lots", "Registered catches"),
            value: lots.length,
            icon: Fish,
            color: "blue",
          },
          {
            label: t("overview_completed_auctions", "Completed auctions"),
            value: lots.filter((lot) => lot.status === "closed").length,
            icon: ShieldCheck,
            color: "teal",
          },
          {
            label: t(
              "overview_stat_outstanding_payments",
              "Outstanding payments",
            ),
            value: `LKR ${money(outstanding)}`,
            sub: `${invoices.filter((l) => l.payment_status === "Overdue").length} ${t("overview_stat_outstanding_payments_sub", "{count} overdue invoices").replace("{count}", "").trim()}`,
            icon: Wallet,
            color: "amber",
          },
        ]
      : role === "seller"
        ? [
            {
              label: t("overview_stat_registered_boats", "Registered boats"),
              value: boats.length,
              icon: Ship,
              color: "blue",
            },
            {
              label: t("overview_stat_my_catches", "My catches"),
              value: own.length,
              sub: `${own.filter((l) => l.status === "pending").length} ${t("overview_stat_my_catches_sub", "{count} awaiting review").replace("{count}", "").trim()}`,
              icon: Fish,
              color: "blue",
            },
            {
              label: t("overview_stat_active_auctions", "Active auctions"),
              value: live.filter((lot) => lot.seller_id === user.id).length,
              icon: Gavel,
              color: "teal",
            },
            {
              label: t("overview_stat_seller_earnings", "Settled earnings"),
              value: `LKR ${money(paidInvoices.reduce((sum, lot) => sum + Number(lot.final_price || 0) - Number(lot.commission || 0), 0))}`,
              sub: t("overview_stat_net_commission", "After harbor commission"),
              icon: Wallet,
              color: "teal",
            },
            {
              label: t("overview_stat_payments_pending", "Payments pending"),
              value: `LKR ${money(outstanding)}`,
              icon: Wallet,
              color: "amber",
            },
            {
              label: t("overview_completed_sales", "Completed sales"),
              value: own.filter((l) => l.status === "closed").length,
              sub: `LKR ${money(sales)}`,
              icon: TrendingUp,
              color: "teal",
            },
          ]
        : [
            {
              label: t("overview_stat_buyer_live", "Live auctions"),
              value: live.length,
              icon: Gavel,
              color: "teal",
            },
            {
              label: t("overview_stat_available_auctions", "Available auctions"),
              value: live.length + lots.filter((lot) => lot.status === "scheduled").length,
              icon: Gavel,
              color: "blue",
            },
            {
              label: t("overview_stat_active_bids", "Active bids"),
              value: new Set(bids.filter((bid) => activeRound(bid)).map((bid) => bid.lot_id)).size,
              icon: Layers,
              color: "teal",
            },
            {
              label: t("overview_stat_bids_placed", "Bids placed"),
              value: bids.length,
              sub: t(
                "overview_participated_count",
                "{count} auctions participated",
                { count: new Set(bids.map((b) => b.lot_id)).size },
              ),
              icon: Layers,
              color: "blue",
            },
            {
              label: t("overview_stat_won_lots", "Won lots"),
              value: won.length,
              icon: ShieldCheck,
              color: "purple",
            },
            {
              label: t("overview_stat_completed_purchases", "Completed purchases"),
              value: paidInvoices.length,
              sub: `LKR ${money(paidInvoices.reduce((sum, lot) => sum + Number(lot.final_price || 0), 0))}`,
              icon: CheckCircle2,
              color: "purple",
            },
            {
              label: t("overview_stat_payments_pending", "Payments pending"),
              value: `LKR ${money(outstanding)}`,
              icon: Wallet,
              color: "amber",
            },
          ];
  return (
    <ApplicationRoutes
      user={user}
      workspace={
        <AppShell
          user={user}
          role={role}
          page={page}
          onNavigate={go}
          isSidebarOpen={sidebar}
          onOpenSidebar={() => setSidebar(true)}
          onCloseSidebar={() => setSidebar(false)}
          liveCount={live.length}
          hasUnverifiedBuyers={users.some(
            (u) => u.role === "buyer" && (u.verification_status || (u.verified ? "verified" : "pending")) === "pending",
          )}
          online={online}
          hasUnreadEvents={events.length > 0}
          onLogout={logout}
          onRegisterCatch={() => setCatchForm({})}
          onRulesClick={() =>
            navigate(`${pagePath(role, "overview")}#auction-rules`)
          }
          demo={demo}
          rolesLabel={{ ...rolesLabel, admin: user.auction_operator
            ? t("role_auction_officer", "Harbor Auction Officer")
            : t("role_admin", "Admin") }}
          alerts={
            <>
              {!online && (
                <div className="alert warning">
                  <WifiOff size={18} />{" "}
                  {t(
                    "helper_offline_banner",
                    "You’re offline. Sellers can save catch drafts here. Bidding requires a live server connection.",
                  )}
                  {role !== "seller" && <span>{t("workspace_offline_snapshot", "Displayed data is from your last connection. Reconnect for current status and to make changes.")}</span>}
                </div>
              )}
              {error && (
                <div className="alert error">
                  <AlertCircle size={18} />
                  <span>{error}</span>
                  <button onClick={refresh}>
                    {t("action_retry", "Retry")}
                  </button>
                </div>
              )}
              {role === "buyer" && !buyerVerified && (
                <div className="alert warning">
                  <ShieldCheck size={18} />
                  {user.verification_status === "rejected"
                    ? t("status_rejected", "Rejected")
                    : t("helper_buyer_unverified", "Your buyer account is awaiting manager verification. You can browse auctions while you wait.")}
                </div>
              )}
              {role === "seller" && user.verification_status !== "verified" && (
                <div className="alert warning" role="status">
                  <ShieldCheck size={18} aria-hidden="true" />
                  {user.verification_status === "rejected"
                    ? t("helper_seller_rejected", "Your seller approval was rejected. Contact a HarborX admin for help.")
                    : t("helper_seller_pending", "Your seller account needs admin approval before you can submit catches.")}
                </div>
              )}
            </>
          }
          modals={
            <>
              {selected && (
                <LotModal
                  id={selected}
                  user={user}
                  close={() => setSelected(null)}
                  run={run}
                  busy={busy}
                  onEdit={(l) => {
                    setSelected(null);
                    setCatchForm(l);
                  }}
                  toast={toast}
                  online={online}
                  onDashboardRefresh={refresh}
                />
              )}
              {catchForm && (
                <CatchForm
                  value={catchForm}
                  user={user}
                  busy={busy}
                  run={run}
                  onClose={() => setCatchForm(null)}
                  onDraft={async (d) => {
                    try {
                      await draftStore.save(d);
                      setCatchForm(null);
                      toast("Catch draft saved securely on this device.");
                    } catch (error) {
                      toast(`Draft not saved: ${error.message}`, "error");
                    }
                  }}
                  online={online}
                />
              )}
              {toastEl}
            </>
          }
        >
          {draftStore.drafts.some((draft) => draft.state === "syncing") && (
            <p className="alert" role="status">{t("draft_syncing", "Synchronizing catch drafts…")}</p>
          )}
          {pendingDrafts.length > 0 && (
            <div className="alert">
              <RefreshCw size={18} />
              <span>
                {pendingDrafts.length}{" "}
                {t("helper_sync_ready", "catch drafts saved on this device.")}
              </span>
              <button
                disabled={busy || draftStore.busy || !online}
                onClick={syncDrafts}
              >
                {t("action_sync_now", "Sync now")}
              </button>
              <button onClick={() => go("catches")}>
                {t("action_view_all", "View drafts")}
              </button>
            </div>
          )}
          {!hasWorkspaceData && online && !error && page === "overview" && (
            <LoadingIndicator text={t("workspace_loading", "Loading dashboard data…")} />
          )}
          {page === "overview" && (hasWorkspaceData || !online || error) && (
            <OverviewScreen
              role={role}
              stats={hasWorkspaceData ? stats : []}
              own={own}
              live={live}
              visible={visible}
              events={events}
              onNavigate={go}
              onSelectLot={setSelected}
              onRegisterCatch={() => setCatchForm({})}
            />
          )}
          {["auctions", "live", "myAuctions"].includes(page) && (
            <AuctionsScreen
              key={page}
              role={role}
              lots={page === "live" ? live : page === "myAuctions" ? own : lots}
              title={page === "live" ? t("status_live", "Live auctions") : page === "myAuctions" ? t("nav_myAuctions", "My auctions") : undefined}
              search={search}
              setSearch={setSearch}
              onSelectLot={setSelected}
            />
          )}
          {page === "boats" && (
            <BoatsScreen boats={boats} role={role} onEditProfile={() => go("settings")} />
          )}
          {page === "catches" && role === "admin" && (
            <AuctionsScreen role={role} lots={lots} search={search} setSearch={setSearch}
              mode="catches" title={t("admin_catch_management", "Catch management")} onSelectLot={setSelected} />
          )}
          {page === "catches" && role === "seller" && (
            <CatchesScreen
              user={user}
              role={role}
              own={own}
              search={search}
              setSearch={setSearch}
              onSelectLot={setSelected}
              onRegisterCatch={() => setCatchForm({})}
              draftStore={draftStore}
              online={online}
              verifyDraftOwner={verifyDraftOwner}
              syncDrafts={syncDrafts}
              onEditDraft={setCatchForm}
            />
          )}
          {page === "bids" && (
            <BidsScreen bids={bids} user={user} onSelectLot={setSelected} />
          )}
          {page === "won" && (
            <WonLotsScreen
              won={won}
              search={search}
              setSearch={setSearch}
              onSelectLot={setSelected}
              role={role}
            />
          )}
          {["payments", "sales", "purchases"].includes(page) && (
            <PaymentsScreen
              key={`${page}${location.search}`}
              invoices={invoices}
              role={role}
              onOpen={setSelected}
              title={page === "sales" ? t("nav_sales", "Sales history") : page === "purchases" ? t("nav_purchases", "Purchase history") : undefined}
              onRefresh={refresh}
              defaultStatus={page === "purchases" ? "Paid" : "all"}
              initialSearch={new URLSearchParams(location.search).get("lot") || ""}
            />
          )}
          {page === "users" && (
            <UsersScreen users={users} run={run} busy={busy} />
          )}
          {page === "reports" && (
            <ReportsScreen lots={lots} users={users} />
          )}
          {page === "activity" && (
            <ActivityScreen events={events} onRefresh={refresh} />
          )}
          {page === "settings" && (
            <SettingsScreen
              user={user}
              onUser={setUser}
              run={run}
              busy={busy}
            />
          )}
        </AppShell>
      }
    />
  );
}

export default function App() {
  return (
    <LanguageProvider>
      <BrowserRouter>
        <HarborApp />
      </BrowserRouter>
    </LanguageProvider>
  );
}

function CatchForm({ value, user, onClose, run, busy, onDraft, online }) {
  const { lang, t } = useLanguage();
  const edit = Boolean(value.id);
  const initialArrival = new Date(value.arrival_at || Date.now() + 2 * 3600000);
  const localArrival = new Date(
    initialArrival.getTime() - initialArrival.getTimezoneOffset() * 60000,
  )
    .toISOString()
    .slice(0, 16);
  const [species, setSpecies] = useState(value.species || "Yellowfin Tuna");
  const [clientId] = useState(() => value.client_id || createId());
  const photoInput = useRef(null);
  const [photo, setPhoto] = useState(value.photo);
  const [readingPhoto, setReadingPhoto] = useState(false);
  const [photoError, setPhotoError] = useState("");

  async function selectPhoto(event) {
    const input = event.currentTarget;
    const file = input.files[0];
    setPhotoError("");
    setReadingPhoto(false);
    if (!file) return;
    if (
      !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
      file.size === 0 ||
      file.size > 5 * 1024 * 1024
    ) {
      input.value = "";
      setPhotoError(
        t(
          "catch_photo_invalid",
          "Choose a JPEG, PNG or WebP photo up to 5 MB.",
        ),
      );
      return;
    }
    setReadingPhoto(true);
    try {
      const encoded = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      if (input.files[0] === file)
        setPhoto({ mime_type: file.type, data: encoded.split(",")[1] });
    } catch {
      if (input.files[0] === file) {
        setPhotoError(
          t(
            "catch_photo_read_error",
            "Could not open the photo. Choose it again.",
          ),
        );
        input.value = "";
        setReadingPhoto(false);
      }
    } finally {
      if (input.files[0] === file) setReadingPhoto(false);
    }
  }
  function data(form) {
    const f = new FormData(form),
      keys = {};
    for (const [k, v] of f) keys[k] = v;
    return {
      ...keys,
      weight: Number(keys.weight),
      base_price: Number(keys.base_price),
      min_increment: Number(keys.min_increment),
      arrival_at: new Date(keys.arrival_at).toISOString(),
      image_key:
        species === "Prawns"
          ? "prawns"
          : species === "Sardine"
            ? "sardine"
            : species === "Seer Fish"
              ? "seer"
              : species === "Mackerel"
                ? "mackerel"
                : "tuna",
      client_id: clientId,
      photo,
    };
  }
  async function submit(e) {
    e.preventDefault();
    if (readingPhoto || photoError) return;
    if (!online && !edit) {
      onDraft(data(e.currentTarget));
      return;
    }
    const d = data(e.currentTarget);
    if (
      await run(
        () =>
          api(edit ? `/lots/${value.id}` : "/lots", {
            method: edit ? "PATCH" : "POST",
            body: d,
          }),
        edit
          ? "Catch updated."
          : "Catch registered. The auction manager will review it.",
      )
    )
      onClose();
  }
  return (
    <Modal
      title={
        edit
          ? t("catch_edit_title", "Edit catch")
          : t("catch_register_title", "Register a new catch")
      }
      subtitle={t(
        "catch_subtitle",
        "Enter catch details. Prices are in LKR per kg.",
      )}
      close={onClose}
    >
      <form className="modal-body catch-form" onSubmit={submit}>
        <div className="workflow-steps" aria-label="Catch registration stages">
          <div className="workflow-step active">
            <span className="step-badge">1</span>
            <div>
              <strong>{t("catch_step1_title", "Boat Declaration")}</strong>
              <small>{t("catch_step1_sub", "Captain records")}</small>
            </div>
          </div>
          <span className="step-separator">➔</span>
          <div className="workflow-step">
            <span className="step-badge">2</span>
            <div>
              <strong>{t("catch_step2_title", "Scale Inspection")}</strong>
              <small>{t("catch_step2_sub", "Harbor verified")}</small>
            </div>
          </div>
          <span className="step-separator">➔</span>
          <div className="workflow-step">
            <span className="step-badge">3</span>
            <div>
              <strong>{t("catch_step3_title", "Auction Bidding")}</strong>
              <small>{t("catch_step3_sub", "Live market")}</small>
            </div>
          </div>
        </div>

        <div className="form-grid">
          <label>
            {t("catch_field_species", "Fish species")}
            <select
              name="species"
              value={species}
              onChange={(e) => setSpecies(e.target.value)}
            >
              {[
                [
                  "Yellowfin Tuna",
                  `${t("species_yellowfin", "Yellowfin Tuna")} — கெளவல் சுறா (Kelawalla)`,
                ],
                [
                  "Skipjack Tuna",
                  `${t("species_skipjack", "Skipjack Tuna")} — பலயா மீன் (Balaya)`,
                ],
                [
                  "Seer Fish",
                  `${t("species_seer", "Seer Fish")} — தோரா / நெய்மீன் (Thora)`,
                ],
                ["Prawns", `${t("species_prawns", "Prawns")} — இறால் (Isso)`],
                [
                  "Sardine",
                  `${t("species_sardine", "Sardine")} — சாலை மீன் (Salaya)`,
                ],
                [
                  "Mackerel",
                  `${t("species_mackerel", "Mackerel")} — கானாங்கெளுத்தி (Kumbalawa)`,
                ],
                ["Other", `${t("species_other", "Other fish")} — பிற மீன்கள்`],
              ].map(([val, label]) => (
                <option key={val} value={val}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t("catch_field_grade", "Quality grade")}
            <select name="grade" defaultValue={value.grade || "A"}>
              <option value="A">
                {t("catch_grade_a", "Grade A — Export / Premium Quality")}
              </option>
              <option value="B">
                {t("catch_grade_b", "Grade B — Fresh Local Market")}
              </option>
              <option value="C">
                {t("catch_grade_c", "Grade C — Processing / Drying")}
              </option>
            </select>
          </label>
          <label>
            {t("catch_field_weight", "Catch weight (kg)")}
            <div className="unit-input-group">
              <input
                name="weight"
                type="number"
                min="0.01"
                max="50000"
                step="0.01"
                defaultValue={value.weight}
                required
                placeholder="120"
              />
              <span className="unit-badge">kg</span>
            </div>
          </label>
          <label>
            {t("catch_field_base_price", "Base price (LKR / kg)")}
            <div className="unit-input-group">
              <input
                name="base_price"
                type="number"
                min="0.01"
                step="0.01"
                max="10000000"
                defaultValue={value.base_price}
                required
                placeholder="1800"
              />
              <span className="unit-badge">LKR / kg</span>
            </div>
          </label>
          <label>
            {t("catch_field_min_increment", "Minimum bid increment (LKR)")}
            <div className="unit-input-group">
              <input
                name="min_increment"
                type="number"
                min="0.01"
                step="0.01"
                max="10000000"
                defaultValue={value.min_increment || 50}
                required
                placeholder="50"
              />
              <span className="unit-badge">LKR</span>
            </div>
          </label>
          <label>
            {t("catch_field_harbor", "Arrival harbor")}
            <select name="harbor" required defaultValue={value.harbor === "Other" ? "" : value.harbor || "Dikkowita"}>
              {value.harbor === "Other" && (
                <option value="" disabled>{t("catch_select_harbor", "Select a harbor")}</option>
              )}
              {[
                [
                  "Dikkowita",
                  `${t("harbor_dikkowita", "Dikkowita")} — திக்கோவிற்ற`,
                ],
                ["Negombo", `${t("harbor_negombo", "Negombo")} — நீர்கொழும்பு`],
                ["Galle", `${t("harbor_galle", "Galle")} — காலி`],
                ["Mirissa", `${t("harbor_mirissa", "Mirissa")} — மிரிஸ்ஸ`],
                [
                  "Trincomalee",
                  `${t("harbor_trincomalee", "Trincomalee")} — திருகோணமலை`,
                ],
                ["Beruwala", `${t("harbor_beruwala", "Beruwala")} — பேருவளை`],
              ].map(([val, label]) => (
                <option key={val} value={val}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t("catch_field_boat", "Boat name / registration")}
            <input
              name="boat_name"
              required
              minLength={2}
              maxLength={100}
              defaultValue={value.boat_name || user.boat_name}
              placeholder="Ocean Pearl LK-2048"
            />
          </label>
          <label>
            {t("catch_field_arrival", "Estimated arrival (device local time)")}
            <input
              name="arrival_at"
              type="datetime-local"
              defaultValue={localArrival}
              required
            />
          </label>
        </div>
        <label>
          {t("catch_field_notes", "Catch notes")}
          <textarea
            name="notes"
            rows={3}
            maxLength={1000}
            defaultValue={value.notes}
            placeholder={t(
              "catch_notes_placeholder",
              "Storage, catch condition, or collection details…",
            )}
          />
        </label>
        <div className="catch-photo-field">
          <label>
            {t("catch_photo_label", "Catch photo")}
            <input
              ref={photoInput}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={selectPhoto}
              aria-describedby="catch-photo-help"
              aria-invalid={Boolean(photoError)}
            />
            <small id="catch-photo-help">
              {t(
                "catch_photo_help",
                "Optional. Use a photo taken after this catch. JPEG, PNG or WebP up to 5 MB.",
              )}
            </small>
          </label>
          {photoError && (
            <div>
              <p role="alert">{photoError}</p>
              <button
                type="button"
                className="text-btn"
                onClick={() => setPhotoError("")}
              >
                {t("catch_photo_clear_error", "Keep current photo selection")}
              </button>
            </div>
          )}
          {photo !== null && (photo || value.photo_version) && (
            <>
              <CatchPhoto
                lot={value}
                upload={photo}
                className="catch-photo-preview"
              />
              <button
                type="button"
                className="text-btn"
                onClick={() => {
                  photoInput.current.value = "";
                  setPhoto(null);
                  setPhotoError("");
                  setReadingPhoto(false);
                }}
              >
                {t("catch_photo_remove", "Remove photo")}
              </button>
            </>
          )}
        </div>
        <div className="alert">
          <ShieldCheck size={18} />
          <span>
            {t(
              "catch_manager_review_notice",
              "The manager reviews your catch before publishing. You can edit or withdraw while it awaits review.",
            )}
          </span>
        </div>
        <div className="form-footer">
          {!edit && (
            <button
              className="btn secondary"
              type="button"
              disabled={busy || readingPhoto || Boolean(photoError)}
              onClick={(e) => {
                const form = e.currentTarget.form;
                if (form.reportValidity()) onDraft(data(form));
              }}
            >
              <WifiOff size={16} />
              {t("catch_save_on_device", "Save on device")}
            </button>
          )}
          <button
            className="btn primary"
            disabled={busy || readingPhoto || Boolean(photoError)}
          >
            {busy
              ? t("action_saving", "Saving…")
              : edit
                ? t("action_save_changes", "Save changes")
                : online
                  ? t("catch_submit_catch", "Submit catch")
                  : t("catch_save_offline_draft", "Save offline draft")}
            <ArrowRight size={16} />
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function LotModal({ id, user, close, run, busy, onEdit, toast, online, onDashboardRefresh, initialData = null, initialPayments = [], initialTab = "details" }) {
  const { lang, t } = useLanguage();
  const paymentStorageKey = `harborx.payment-intent.${user.id}.${id}`;
  const [paymentStored] = useState(() => readFinancialIntent(() => globalThis.localStorage, paymentStorageKey, "payment"));
  const [paymentIntent, setPaymentIntent] = useState(paymentStored.intent);
  const [paymentStorageError, setPaymentStorageError] = useState(paymentStored.error);
  const [financialRefreshWarning, setFinancialRefreshWarning] = useState(false);
  const [financialConfirmation, setFinancialConfirmation] = useState("");
  const [paymentPending, setPaymentPending] = useState(false);
  const paymentLock = useRef(false);
  const [correctionPayment, setCorrectionPayment] = useState(null);
  const [correctionAmount, setCorrectionAmount] = useState("");
  const [correctionRetained, setCorrectionRetained] = useState(false);
  const [correctionIntent, setCorrectionIntent] = useState(null);
  const [correctionStorageError, setCorrectionStorageError] = useState(false);
  const [correctionBusy, setCorrectionBusy] = useState(false);
  const [extensions, setExtensions] = useState([]);
  const [extensionHistoryState, setExtensionHistoryState] = useState("loading");
  const [historical, setHistorical] = useState(null);
  const correctionLock = useRef(false);
  const [data, setData] = useState(initialData),
    [error, setError] = useState(""),
    [tab, setTab] = useState(initialTab),
    [amount, setAmount] = useState(""),
    [payments, setPayments] = useState(initialPayments),
    [corrections, setCorrections] = useState([]),
    [weight, setWeight] = useState(""),
    [minutes, setMinutes] = useState(10),
    [action, setAction] = useState(""),
    [reason, setReason] = useState("");
  const load = useCallback(async (strict = false) => {
    try {
      const d = await api(`/lots/${id}`);
      setData(d);
      setError("");
      if (d.lot.status === "closed") {
        setExtensionHistoryState("loading");
        let p;
        try { p = await api(`/lots/${id}/payments`); }
        catch (error) { setExtensionHistoryState("error"); if (strict) throw error; return false; }
        setPayments(p.payments);
        setCorrections(p.corrections || []);
        setExtensions(p.extensions || []);
        setExtensionHistoryState("loaded");
        setHistorical(p.historical || null);
      }
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    }
  }, [id]);
  useEffect(() => {
    load();
    const t = setInterval(() => {
      if (!document.hidden && navigator.onLine) load();
    }, 5000);
    return () => clearInterval(t);
  }, [load]);
  async function mutate(endpoint, body = {}, message = "Auction updated.") {
    if (endpoint === "bids" && (!online || !navigator.onLine)) {
      toast(
        "Bids require a live server connection and are never queued.",
        "error",
      );
      return false;
    }
    const ok = await run(
      () => api(`/lots/${id}/${endpoint}`, { method: "POST", body }),
      message,
    );
    if (ok) {
      setAction("");
      await load();
    }
    return ok;
  }
  const l = data?.lot,
    buyerVerified = user.verification_status
      ? user.verification_status === "verified"
      : user.verified,
    owner = l?.seller_id === user.id,
    admin = user.role === "admin",
    active = l?.status === "live" && new Date(l.round_ends_at) > new Date(),
    ended = l?.status === "live" && !active,
    minimum = l
      ? Number(
          l.highest_bid === null
            ? l.base_price
            : (Math.round(Number(l.highest_bid) * 100) +
                Math.round(Number(l.min_increment) * 100)) /
                100,
        )
      : 0;
  return (
    <Modal
      title={
        l?.species
          ? t(
              "species_" + l.species.toLowerCase().replace(/\s+/g, ""),
              l.species,
            )
          : t("lot_modal_tab_details", "Auction details")
      }
      subtitle={
        l
          ? `${l.code} · ${t("harbor_suffix", "{harbor} harbor").replace("{harbor}", t("harbor_" + (l.harbor || "").toLowerCase(), l.harbor))}`
          : t("action_please_wait", "Loading the latest auction…")
      }
      close={close}
      wide
    >
      {error && (
        <div className="alert error">
          {error}
          <button onClick={load}>{t("action_retry", "Retry")}</button>
        </div>
      )}
      {!data ? (
        <div className="empty">
          <span className="spinner" />
        </div>
      ) : (
        <>
          <div className="detail-top">
            <CatchPhoto lot={l} className="catch-photo-preview" />
            <div className="detail-lot-facts">
              <Badge status={active ? "live" : l.status} />
              <span>
                {t("lot_card_grade", "Grade {grade}", { grade: l.grade })} ·{" "}
                {money(l.weight)} kg
              </span>
            </div>
            <div className="detail-price">
              <span className="eyebrow">
                {l.highest_bid
                  ? t("lot_modal_highest_bid", "CURRENT HIGHEST BID")
                  : t("lot_modal_base_price", "BASE PRICE")}
              </span>
              <h2>
                LKR {money(l.highest_bid || l.base_price)}
                <small>{t("lot_card_per_kg", "/ kg")}</small>
              </h2>
              <p>
                {t(
                  "lot_modal_min_increment",
                  "Minimum increment: LKR {increment} / kg",
                  { increment: money(l.min_increment) },
                )}
              </p>
              <div className="detail-chips">
                <span>
                  <Gavel size={15} />
                  {t("lot_modal_accepted_bids", "{count} accepted bids", {
                    count: l.bid_count,
                  })}
                </span>
                <span>
                  <Layers size={15} />
                  {l.round
                    ? t("lot_modal_round", "Round {round} of 3", {
                        round: l.round,
                      })
                    : t("lot_modal_not_started", "Not started")}
                </span>
              </div>
              {l.status === "live" && (
                <div className={`round-timer ${active ? "" : "finished"}`}>
                  <Clock size={18} />
                  <Timer until={l.round_ends_at} />
                </div>
              )}
              {user.role === "buyer" && active && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (
                      await mutate(
                        "bids",
                        {
                          amount: Number(amount),
                          request_key: createId(),
                        },
                        "Your bid was accepted.",
                      )
                    )
                      setAmount("");
                  }}
                  className="bid-form"
                >
                  <label>
                    {t("lot_modal_your_bid_label", "Your bid (LKR / kg)")}
                    <input
                      aria-label="Your bid amount"
                      type="number"
                      min={minimum}
                      step="0.01"
                      max="10000000"
                      required
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                      placeholder={t(
                        "lot_modal_min_placeholder",
                        "Minimum {min}",
                        { min: money(minimum) },
                      )}
                    />
                  </label>
                  <div className="quick-bids" aria-label="Quick bid increments">
                    <span className="quick-bid-label">
                      {t("lot_modal_quick_raise", "Quick raise:")}
                    </span>
                    {[50, 100, 250, 500].map((step) => (
                      <button
                        key={step}
                        type="button"
                        className="quick-bid-pill"
                        onClick={() => {
                          const currentBase =
                            Number(amount) > minimum ? Number(amount) : minimum;
                          setAmount(String(currentBase + step));
                        }}
                      >
                        +{step} LKR
                      </button>
                    ))}
                  </div>
                  <div className="est-total-box">
                    <div className="est-total-calc">
                      <small>{t("lot_modal_calc_label", "Calculation")}</small>
                      <span>
                        {money(l.weight)} kg × LKR{" "}
                        {money(Number(amount) || minimum)} / kg
                      </span>
                    </div>
                    <div className="est-total-res">
                      <small>
                        {t("lot_modal_est_total_label", "Estimated total")}
                      </small>
                      <strong>
                        LKR{" "}
                        {money((Number(amount) || minimum) * Number(l.weight))}
                      </strong>
                    </div>
                  </div>
                  <small className="bid-commit-note">
                    {t(
                      "lot_modal_bid_commit_note",
                      "Accepted bids are final and cannot be withdrawn.",
                    )}
                  </small>
                  {!buyerVerified && (
                    <div className="alert warning" style={{ margin: "8px 0" }}>
                      <ShieldCheck size={18} />
                      <span>
                        <strong>
                          {t(
                            "lot_modal_awaiting_verification_title",
                            "Awaiting Verification:",
                          )}
                        </strong>{" "}
                        {t(
                          "lot_modal_awaiting_verification_desc",
                          "The harbor manager reviews all new buyers before bidding is unlocked.",
                        )}
                      </span>
                    </div>
                  )}
                  <button
                    className="btn primary full"
                    disabled={busy || !buyerVerified || !online}
                  >
                    <Gavel size={17} />
                    {busy
                      ? t("action_submitting", "Submitting…")
                      : buyerVerified
                        ? t("action_place_bid", "Place bid")
                        : t(
                            "lot_modal_verification_required",
                            "Verification required",
                          )}
                  </button>
                </form>
              )}
              {l.status === "closed" && (
                <div className="sale-summary">
                  <CheckCircle2 size={18} />
                  <div>
                    <strong>
                      {l.winner_id === user.id
                        ? t("lot_modal_you_won", "You won this auction")
                        : t("lot_modal_won_by", "Won by {winner}", {
                            winner: l.winner_name,
                          })}
                    </strong>
                    <span>
                      {t("lot_modal_total_sale", "Total sale: LKR {total}", {
                        total: financialAmount(l.final_price),
                      })}
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>
          <div className="detail-tabs">
            {[
              "details",
              "bids",
              "timeline",
              ...(l.status === "closed" &&
              (admin || owner || l.winner_id === user.id)
                ? ["payments"]
                : []),
            ].map((tabKey) => {
              const tabName =
                {
                  details: t("lot_modal_tab_details", "Details"),
                  bids: t("lot_modal_tab_bids", "Bids"),
                  timeline: t("lot_modal_tab_timeline", "Timeline"),
                  payments: t("lot_modal_tab_payments", "Payments"),
                }[tabKey] || tabKey;
              return (
                <button
                  key={tabKey}
                  className={tab === tabKey ? "selected" : ""}
                  onClick={() => setTab(tabKey)}
                >
                  {tabName}
                  {tabKey === "bids" && <span>{data.bids.length}</span>}
                </button>
              );
            })}
          </div>
          <div className="modal-body">
            {tab === "details" && (
              <>
                <div className="detail-grid">
                  {[
                    [t("lot_modal_seller", "Seller"), l.seller_name],
                    [t("lot_modal_boat", "Boat"), l.boat_name],
                    [
                      t("lot_modal_harbor", "Harbor"),
                      t("harbor_" + (l.harbor || "").toLowerCase(), l.harbor),
                    ],
                    [
                      t("lot_modal_est_arrival", "Estimated arrival"),
                      date(l.arrival_at),
                    ],
                    [
                      t("lot_modal_declared_weight", "Declared weight"),
                      `${money(l.weight)} kg`,
                    ],
                    [
                      t("lot_modal_inspected_weight", "Inspected weight"),
                      l.arrived
                        ? `${money(l.actual_weight)} kg`
                        : t("lot_modal_awaiting_arrival", "Awaiting arrival"),
                    ],
                    [
                      t("lot_modal_base_price", "Base price"),
                      `LKR ${money(l.base_price)} / kg`,
                    ],
                    [
                      t("lot_modal_bid_visibility", "Bid visibility"),
                      t(
                        "lot_modal_bid_visibility_desc",
                        "Open amounts · buyer identities private",
                      ),
                    ],
                  ].map(([name, value]) => (
                    <div key={name}>
                      <small>{name}</small>
                      <strong>{value}</strong>
                    </div>
                  ))}
                </div>
                {l.notes && (
                  <div className="detail-notes">
                    <strong>{t("catch_field_notes", "Catch notes")}</strong>
                    <p>{l.notes}</p>
                  </div>
                )}
                {l.cancel_reason && (
                  <div className="alert warning">
                    {l.status === "rejected"
                      ? t(
                          "lot_modal_rejection_reason",
                          "Rejection reason: {reason}",
                          { reason: l.cancel_reason },
                        )
                      : t(
                          "lot_modal_cancellation_reason",
                          "Cancellation reason: {reason}",
                          { reason: l.cancel_reason },
                        )}
                  </div>
                )}
                {owner && l.status === "pending" && (
                  <div className="manager-actions">
                    <button className="btn secondary" onClick={() => onEdit(l)}>
                      {t("action_edit_catch", "Edit catch")}
                    </button>
                    <button
                      className="btn danger-outline"
                      onClick={() => setAction("cancel")}
                    >
                      {t("action_withdraw_catch", "Withdraw catch")}
                    </button>
                  </div>
                )}
                {admin &&
  user.auction_operator &&
  !["closed", "unsold", "cancelled", "rejected"].includes(l.status) && (
                      <div className="manager-actions">
                          <button
                          className="btn danger-outline"
                           disabled={busy}
                            onClick={() => setAction("reject")}
                                  >
                             <X size={16} />
                               {t("action_reject_catch", "Reject catch")}
                              </button>
                                </div>
                                 )}

                  {admin &&
                    user.auction_operator &&
                     !["closed", "unsold", "cancelled", "rejected"].includes(l.status) && (
                    <section className="manager-panel">
                      <div className="section-heading">
                        <div>
                          <h3>
                            {t(
                              "lot_modal_manager_controls",
                              "Auction manager controls",
                            )}
                          </h3>
                          <p>
                            {t(
                              "lot_modal_audit_trail_notice",
                              "All changes are recorded in the audit trail.",
                            )}
                          </p>
                        </div>
                        <ShieldCheck size={20} />
                      </div>
                      <div className="manager-actions">
                        {l.status === "pending" && (
                          <button
                            className="btn primary"
                            disabled={busy}
                            onClick={() =>
                              mutate(
                                "publish",
                                {},
                                "Catch approved and published.",
                              )
                            }
                          >
                            <Check size={16} />
                            {t("action_approve_publish", "Approve & publish")}
                          </button>
                        )}
                        {(l.status === "scheduled" || ended) && l.round < 3 && (
                          <div className="inline-control">
                            <input
                              aria-label="Round duration in minutes"
                              type="number"
                              min="1"
                              max="120"
                              value={minutes}
                              onChange={(e) => setMinutes(e.target.value)}
                            />
                            <span>{t("lot_modal_min_unit", "min")}</span>
                            <button
                              className="btn primary"
                              disabled={busy}
                              onClick={() =>
                                mutate(
                                  "start-round",
                                  { minutes: Number(minutes) },
                                  "Bidding round started.",
                                )
                              }
                            >
                              <Gavel size={15} />
                              {t("action_start_round", "Start round {round}", {
                                round: l.round + 1,
                              })}
                            </button>
                          </div>
                        )}
                        {active && (
                          <button
                            className="btn secondary"
                            disabled={busy}
                            onClick={() => setAction("end-round")}
                          >
                            {t("action_end_round", "End current round")}
                          </button>
                        )}
                        {["scheduled", "live"].includes(l.status) &&
                          !l.arrived && (
                            <button
                              className="btn secondary"
                              disabled={busy}
                              onClick={() => {
                                setAction("arrival");
                                setWeight(l.weight);
                              }}
                            >
                              <Ship size={16} />
                              {t("action_verify_arrival", "Verify arrival")}
                            </button>
                          )}
                        {l.arrived && !active && (
                          <button
                            className="btn primary"
                            disabled={busy}
                            onClick={() => setAction("close")}
                          >
                            <CheckCircle2 size={16} />
                            {t("action_finalize_auction", "Finalize auction")}
                          </button>
                        )}
                        {l.status === "pending" ? (
                          <button
                            className="btn danger-outline"
                            disabled={busy}
                            onClick={() => setAction("reject")}
                          >
                            <X size={16} />
                            {t("action_reject_catch", "Reject catch")}
                          </button>
                        ) : (
                          <button
                            className="btn danger-outline"
                            disabled={busy}
                            onClick={() => setAction("cancel")}
                          >
                            {t("action_cancel_lot", "Cancel lot")}
                          </button>
                        )}
                      </div>
                      {active && (
                        <p className="muted small-text">
                          {t(
                            "lot_modal_manager_end_notice",
                            "End the round before finalizing the auction. Confirm arrival and the catch weight first.",
                          )}
                        </p>
                      )}
                    </section>
                  )}
              </>
            )}
            {tab === "bids" &&
              (data.bids.length ? (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>{t("lot_modal_th_buyer", "Buyer")}</th>
                        <th>{t("lot_modal_th_bid_per_kg", "Bid / kg")}</th>
                        <th>{t("lot_modal_th_round", "Round")}</th>
                        <th>{t("lot_modal_th_accepted_at", "Accepted at")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.bids.map((b) => (
                        <tr key={b.id}>
                          <td>
                            <strong>
                              {b.is_mine
                                ? t("lot_modal_you", "You")
                                : b.buyer_name}
                            </strong>
                          </td>
                          <td>LKR {money(b.amount)}</td>
                          <td>{b.round}</td>
                          <td>{date(b.created_at, { second: "2-digit" })}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <Empty
                  icon={Gavel}
                  title={t("lot_modal_no_bids_title", "No bids yet")}
                  text={t(
                    "lot_modal_no_bids_text",
                    "The first valid bid must meet the base price.",
                  )}
                />
              ))}
            {tab === "timeline" && <ActivityList events={data.events} />}
            {tab === "payments" && (
              <>
                <PaymentHistoricalInfo historical={historical} />
                <div className="invoice-summary">
                  <div>
                    <small>{t("payments_stat_turnover", "Sale total")}</small>
                    <strong>LKR {financialAmount(l.final_price)}</strong>
                  </div>
                  <div>
                    <small>
                      {t("lot_modal_commission", "Commission ({rate}%)", {
                        rate: l.commission_rate,
                      })}
                    </small>
                    <strong>LKR {financialAmount(l.commission)}</strong>
                  </div>
                  <div>
                    <small>
                      {t("lot_modal_seller_proceeds", "Seller proceeds")}
                    </small>
                    <strong>
                      LKR {financialAmount(l.seller_net)}
                    </strong>
                  </div>
                  <div>
                    <small>
                      {t("lot_modal_balance_due", "Balance · due {date}", {
                        date: date(l.payment_due_at),
                      })}
                    </small>
                    <strong>LKR {financialAmount(l.balance)}</strong>
                    <Badge status={l.payment_status} />
                  </div>
                </div>
                {financialRefreshWarning && <p role="alert">{t("financial_refresh_failed")}</p>}
                {financialConfirmation && <p role="status">{financialConfirmation}</p>}
                {admin && paymentStorageError && !(l.balance > 0 || paymentIntent) && <p role="alert">{t("pay_storage", "Cannot safely retain the payment retry. Check browser storage.")}</p>}
                {admin && <DeadlineExtension lot={l} user={user} online={online} onRefresh={async () => { const loaded = await load(true); const refreshed = await onDashboardRefresh?.(); if (!loaded || !refreshed) throw new Error("Refresh failed"); }} />}
                {admin && (l.balance > 0 || paymentIntent) && (
                  <form
                    className="payment-form"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (paymentLock.current || paymentStorageError || !online || !navigator.onLine) return;
                      const form = e.currentTarget, f = new FormData(form);
                      const value = String(f.get("amount"));
                      const reference = String(f.get("reference")).trim();
                      const method = String(f.get("method"));
                      if (!/^\d+(?:\.\d{1,2})?$/.test(value) || Number(value) <= 0 || reference.length < 3 || !["cash", "bank_transfer"].includes(method)) { toast(t("pay_invalid", "Enter a valid payment amount, method and reference."), "error"); return; }
                      const stored = readFinancialIntent(() => globalThis.localStorage, paymentStorageKey, "payment");
                      if (stored.error) { setPaymentStorageError(true); toast(t("pay_storage", "Cannot safely retain the payment retry. Check browser storage."), "error"); return; }
                      const existing = stored.intent || paymentIntent;
                      let intent;
                      try { intent = paymentIntentForSubmission({ existing, amount: value, reference, method, balance: l.outstanding_balance, createKey: createId }); }
                      catch { if (existing) setPaymentIntent(existing); toast(existing ? t("pay_conflict", "This payment request key was used for different data.") : t("pay_over", "Payment exceeds the outstanding balance."), "error"); return; }
                      try { localStorage.setItem(paymentStorageKey, JSON.stringify(intent)); } catch { toast(t("pay_storage", "Cannot safely retain the payment retry. Check browser storage."), "error"); return; }
                      setPaymentIntent(intent);
                      paymentLock.current = true;
                      setPaymentPending(true);
                      let responseStatus;
                      setFinancialRefreshWarning(false);
                      setFinancialConfirmation("");
                      const ok = await run(async () => { try { await api(`/lots/${id}/payments`, { method: "POST", body: intent }); } catch (error) { responseStatus = error.status; error.message = error.message === "This payment exceeds the outstanding balance." ? t("pay_over", "Payment exceeds the outstanding balance.") : error.message === "Payment request key already used with different data." ? t("pay_conflict", "This payment request key was used for different data.") : t("pay_failed", "Could not record the payment. Please try again."); throw error; } }, t("pay_success", "Payment recorded successfully."), () => setFinancialRefreshWarning(true));
                      if (ok) setFinancialConfirmation(t("pay_success", "Payment recorded successfully."));
                      const retain = retainFinancialIntent({ previouslyUnresolved: Boolean(existing), confirmed: ok, status: responseStatus });
                      if (!retain) { try { localStorage.removeItem(paymentStorageKey); setPaymentIntent(null); } catch { setPaymentStorageError(true); toast(t("pay_storage", "Cannot safely retain the payment retry. Check browser storage."), "error"); } }
                      if (ok) { form.reset(); if (!(await load(true))) setFinancialRefreshWarning(true); }
                      else if (retain) toast(t("pay_uncertain", "Payment status is uncertain. Retry the same payment to reconcile it."), "error");
                      setPaymentPending(false);
                      paymentLock.current = false;
                    }}
                  >
                    <h3>
                      {t(
                        "lot_modal_record_payment_title",
                        "Record a received payment",
                      )}
                    </h3>
                    <p>
                      {t(
                        "lot_modal_record_payment_desc",
                        "Confirm receipt before recording. This records a payment; it does not transfer money.",
                      )}
                    </p>
                    <div className="form-grid">
                      <label>
                        {t("lot_modal_amount_label", "Amount (LKR)")}
                        <input
                          name="amount"
                          type="number"
                          required
                          min="0.01"
                          max={paymentIntent ? undefined : l.balance}
                          step="0.01"
                          placeholder={financialAmount(l.balance)}
                          defaultValue={paymentIntent?.amount ?? ""}
                          readOnly={Boolean(paymentIntent)}
                        />
                      </label>
                      <label>
                        {t(
                          "lot_modal_receipt_label",
                          "Receipt / bank reference",
                        )}
                        <input
                          name="reference"
                          required
                          minLength={3}
                          maxLength={100}
                          placeholder="BANK-001"
                          defaultValue={paymentIntent?.reference ?? ""}
                          readOnly={Boolean(paymentIntent)}
                        />
                      </label>
                      <label>{t("phase4_method", "Payment method")}
                        <select name="method" defaultValue={paymentIntent?.method || "cash"} disabled={Boolean(paymentIntent)}>
                          <option value="cash">{t("phase4_cash", "Cash")}</option>
                          <option value="bank_transfer">{t("phase4_bank", "Bank transfer")}</option>
                        </select>
                        {paymentIntent && <input type="hidden" name="method" value={paymentIntent.method} />}
                      </label>
                    </div>
                    {!online && <p role="alert">{t("phase4_offline", "A live connection is required to record payments.")}</p>}
                    {paymentStorageError && <p role="alert">{t("pay_storage", "Cannot safely retain the payment retry. Check browser storage.")}</p>}
                    {paymentIntent && <p role="alert">{t("phase4_uncertain", "Payment status is uncertain. Retry this payment before starting another.")}</p>}
                    <button className="btn primary" disabled={busy || paymentPending || paymentStorageError || !online}>
                      <Plus size={15} />
                      {paymentPending ? t("pay_recording", "Recording…") : paymentIntent ? t("phase4_retry", "Retry payment") : t("action_record_payment", "Record payment")}
                    </button>
                  </form>
                )}
                {payments.length ? (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>{t("lot_modal_th_reference", "Reference")}</th>
                          <th>{t("lot_modal_th_amount", "Amount (LKR)")}</th>
                          <th>{t("phase4_effective", "Effective amount")}</th><th>{t("phase4_method", "Payment method")}</th>
                          <th>
                            {t("lot_modal_th_recorded_by", "Recorded by")}
                          </th>
                          <th>{t("lot_modal_th_date", "Date")}</th>
                          {admin && <th>{t("phase4_history", "Correction history")}</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {payments.map((p) => (
                          <tr key={p.id}>
                            <td>{p.reference}</td>
                            <td>LKR {financialAmount(p.amount)}</td>
                            <td>LKR {financialAmount(p.effective_amount)}</td><td>{p.method === "cash" ? t("phase4_cash", "Cash") : p.method === "bank_transfer" ? t("phase4_bank", "Bank transfer") : t("phase4_legacy", "Legacy payment")}</td>
                            <td>{p.recorded_by}</td>
                            <td>{date(p.created_at)}</td>
                            {admin && <td><button type="button" className="btn secondary" onClick={() => { const stored = readFinancialIntent(() => globalThis.localStorage, `harborx.correction-intent.${user.id}.${id}.${p.id}`, "correction"); setCorrectionPayment(p); setCorrectionIntent(stored.intent); setCorrectionAmount(stored.intent ? String(stored.intent.corrected_amount) : ""); setCorrectionStorageError(stored.error); setCorrectionRetained(Boolean(stored.intent) || stored.error); }}>{t("corr_title", "Correct payment")}</button></td>}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="muted">
                    {t(
                      "lot_modal_no_payments",
                      "No payment receipts recorded yet.",
                    )}
                  </p>
                )}
                {admin && correctionPayment && (
                  <form className="confirmation-panel" onSubmit={async (event) => {
                    event.preventDefault();
                    if (correctionLock.current || correctionStorageError || !online || !navigator.onLine) return;
                    const form = event.currentTarget, fields = new FormData(form);
                    const amount = String(fields.get("corrected_amount")), reason = String(fields.get("reason")).trim();
                    if (!/^\d+(?:\.\d{1,2})?$/.test(amount) || reason.length < 5) { toast(t("corr_invalid", "Enter a valid amount and a reason of at least five characters."), "error"); return; }
                    const cents = (v) => { const [a, b = ""] = String(v).split("."); return BigInt(a) * 100n + BigInt((b + "00").slice(0, 2)); };
                    const key = `harborx.correction-intent.${user.id}.${id}.${correctionPayment.id}`;
                    let intent, previouslyUnresolved;
                    try {
                      const stored = readFinancialIntent(() => globalThis.localStorage, key, "correction");
                      if (stored.error) throw new Error("Storage unavailable");
                      intent = stored.intent;
                      previouslyUnresolved = Boolean(intent);
                      if (!intent && cents(amount) === 0n && !window.confirm(t("corr_reverse_warning", "Reverse this payment? Its effective amount becomes zero, the original record remains, the balance may increase, and the reversal is permanently audited."))) return;
                      try { intent = correctionIntentForSubmission({ existing: intent, amount, reason, effective: correctionPayment.effective_amount, balance: l.outstanding_balance, createKey: createId }); }
                      catch (error) { toast(error.message.startsWith("Retry") ? t("corr_conflict", "Retry the unresolved correction with its original amount and reason.") : t("corr_balance_error", "The correction is unchanged or exceeds the invoice balance."), "error"); return; }
                      localStorage.setItem(key, JSON.stringify(intent));
                      setCorrectionIntent(intent);
                    } catch { toast(t("corr_storage", "Cannot safely retain the correction retry."), "error"); return; }
                    correctionLock.current = true; setCorrectionBusy(true);
                    let responseStatus;
                    setFinancialRefreshWarning(false);
                    setFinancialConfirmation("");
                    const ok = await run(async () => { try { await api(`/lots/${id}/payments/${correctionPayment.id}/corrections`, { method: "POST", body: intent }); } catch (error) { responseStatus = error.status; error.message = error.message === "Payment not found." ? t("corr_missing", "Payment not found.") : error.message === "Correction request key already used with different data." ? t("corr_key_conflict", "This correction request key was used for different data.") : error.message === "Correction is unchanged or exceeds the outstanding balance." ? t("corr_balance_error", "The correction is unchanged or exceeds the invoice balance.") : t("corr_failed", "Could not correct the payment. Please try again."); throw error; } }, t("corr_success", "Payment correction recorded."), () => setFinancialRefreshWarning(true));
                    if (ok) setFinancialConfirmation(t("corr_success", "Payment correction recorded."));
                    const retain = retainFinancialIntent({ previouslyUnresolved, confirmed: ok, status: responseStatus });
                    let cleanupFailed = false;
                    if (!retain) { try { localStorage.removeItem(key); setCorrectionIntent(null); } catch { cleanupFailed = true; setCorrectionStorageError(true); toast(t("corr_storage", "Cannot safely retain the correction retry."), "error"); } }
                    setCorrectionRetained(retain);
                    if (ok) { if (!cleanupFailed) setCorrectionPayment(null); if (!(await load(true))) setFinancialRefreshWarning(true); }
                    else if (retain) toast(t("corr_uncertain", "Correction status is uncertain. Retry the same correction."), "error");
                    correctionLock.current = false; setCorrectionBusy(false);
                  }}>
                    <h3>{t("corr_title", "Correct payment")}: {correctionPayment.reference}</h3>
                    <p>{t("corr_original", "Original payment amount")}: LKR {financialAmount(correctionPayment.amount)} · {t("corr_current", "Current effective amount")}: LKR {financialAmount(correctionPayment.effective_amount)} · {t("corr_outstanding", "Outstanding balance")}: LKR {financialAmount(l.outstanding_balance)}</p>
                    <label>{t("corr_amount", "Corrected amount")} (LKR)<input name="corrected_amount" type="number" min="0" step="0.01" required value={correctionAmount} readOnly={Boolean(correctionIntent)} onChange={(e) => setCorrectionAmount(e.target.value)} /></label>
                    {correctionRetained ? <p>{t("correction_retry_preview", "An unresolved correction must be confirmed by the server; no balance estimate is shown.")}</p> : correctionAmount && (() => { try { return <p>{t("correction_estimate", "Estimated outstanding balance (subject to server confirmation)")}: LKR {financialAmount(correctionBalancePreview({ amount: correctionAmount, effective: correctionPayment.effective_amount, balance: l.outstanding_balance }))}</p>; } catch { return <p role="alert">{t("correction_preview_invalid", "Enter a valid amount that does not exceed the invoice balance.")}</p>; } })()}
                    <label>{t("corr_reason", "Correction reason")}<input key={correctionPayment.id} name="reason" required minLength={5} maxLength={500} defaultValue={correctionIntent?.reason || ""} readOnly={Boolean(correctionIntent)} placeholder={t("corr_reason_hint", "Explain the correction")} /></label>
                    {!online && <p role="alert">{t("corr_offline", "A live connection is required to correct a payment.")}</p>}
                    {correctionStorageError && <p role="alert">{t("corr_storage", "Cannot safely retain the correction retry.")}</p>}
                    <button className="btn primary" disabled={busy || correctionBusy || correctionStorageError || !online}>{correctionBusy ? t("corr_submitting", "Submitting…") : correctionRetained ? t("corr_retry", "Retry correction") : t("corr_confirm", "Confirm correction")}</button>
                    <button type="button" className="btn secondary" disabled={correctionBusy} onClick={() => setCorrectionPayment(null)}>{t("corr_cancel", "Cancel correction")}</button>
                  </form>
                )}
                {corrections.length > 0 && (
                  <section aria-label={t("phase4_history", "Correction history")}>
                    <h3>{t("phase4_history", "Correction history")}</h3>
                    <div className="table-wrap"><table><thead><tr><th>{t("corr_payment", "Payment")}</th><th>{t("corr_previous", "Previous amount")}</th><th>{t("corr_amount", "Corrected amount")}</th><th>{t("corr_reason", "Correction reason")}</th><th>{t("corr_recorded_by", "Recorded by")}</th><th>{t("corr_date", "Date")}</th></tr></thead>
                      <tbody>{corrections.map((correction) => <tr key={correction.id}><td>{payments.find((payment) => payment.id === correction.payment_id)?.reference || correction.payment_id}</td><td>LKR {financialAmount(correction.previous_amount)}</td><td>LKR {financialAmount(correction.corrected_amount)}</td><td>{correction.reason}</td><td>{correction.recorded_by}</td><td>{date(correction.created_at)}</td></tr>)}</tbody>
                    </table></div>
                  </section>
                )}
                {admin && (
                  <section aria-label={t("extension_history", "Deadline extension history")}>
                    <h3>{t("extension_history", "Deadline extension history")}</h3>
                    {extensionHistoryState === "loading" && <p role="status">{t("commission_loading", "Loading…")}</p>}
                    {extensionHistoryState === "error" && <p role="alert">{t("extension_history_error")}</p>}
                    {extensionHistoryState === "loaded" && extensions.length === 0 && <p>{t("extension_history_empty")}</p>}
                    {extensionHistoryState === "loaded" && extensions.length > 0 && <div className="table-wrap"><table><thead><tr><th>{t("extension_previous", "Previous deadline")}</th><th>{t("extension_new", "New deadline")}</th><th>{t("extension_reason", "Extension reason")}</th><th>{t("corr_date", "Date")}</th></tr></thead>
                      <tbody>{extensions.map((extension) => <tr key={extension.id}><td>{date(extension.previous_deadline)}</td><td>{date(extension.new_deadline)}</td><td>{extension.reason}</td><td>{date(extension.created_at)}</td></tr>)}</tbody>
                    </table></div>}
                  </section>
                )}
              </>
            )}
            {action && (
              <form
                className="confirmation-panel"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const body =
                    action === "arrival"
                      ? { actual_weight: Number(weight) }
                      : action === "cancel" || action === "reject"
                        ? { reason }
                        : {};
                  await mutate(
                    action,
                    body,
                    action === "arrival"
                      ? "Arrival and weight verified."
                      : action === "cancel"
                        ? "Lot cancelled."
                        : action === "reject"
                          ? "Catch rejected."
                        : action === "close"
                          ? "Auction finalized."
                          : "Round ended.",
                  );
                }}
              >
                <div className="section-heading">
                  <h3>
                    {
                      {
                        arrival: t(
                          "lot_modal_action_arrival",
                          "Confirm catch arrival",
                        ),
                        cancel: t("lot_modal_action_cancel", "Cancel this lot"),
                        reject: t(
                          "lot_modal_action_reject",
                          "Reject this catch",
                        ),
                        "end-round": t(
                          "lot_modal_action_end_round",
                          "End the current round?",
                        ),
                        close: t(
                          "lot_modal_action_close",
                          "Finalize this auction?",
                        ),
                      }[action]
                    }
                  </h3>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => setAction("")}
                    aria-label="Dismiss action"
                  >
                    <X size={17} />
                  </button>
                </div>
                {action === "arrival" && (
                  <>
                    <p>
                      {t(
                        "lot_modal_arrival_desc",
                        "Inspect the catch at the harbor. A weight different from the advertised catch requires cancellation and relisting.",
                      )}
                    </p>
                    <label>
                      {t("lot_modal_inspected_weight", "Inspected weight")} (kg)
                      <input
                        type="number"
                        min="0.01"
                        max="50000"
                        step="0.01"
                        required
                        value={weight}
                        onChange={(e) => setWeight(e.target.value)}
                      />
                    </label>
                  </>
                )}
                {action === "cancel" && (
                  <label>
                    {t(
                      "lot_modal_cancel_reason_label",
                      "Reason for cancellation",
                    )}
                    <textarea
                      required
                      minLength={5}
                      maxLength={500}
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder={t(
                        "lot_modal_cancel_placeholder",
                        "Explain withdrawal, weight mismatch, or non-arrival…",
                      )}
                    />
                  </label>
                )}
                {action === "reject" && (
                  <label>
                    {t(
                      "lot_modal_reject_reason_label",
                      "Reason for rejection",
                    )}
                    <textarea
                      required
                      minLength={5}
                      maxLength={500}
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                    />
                  </label>
                )}
                {action === "close" && (
                  <p>
                    {l.highest_bid
                      ? t(
                          "lot_modal_close_desc_bids",
                          "Award this lot to {winner} at LKR {price}/kg. The sale total will be LKR {total}.",
                          {
                            winner: l.winner_name || "the highest valid bidder",
                            price: money(l.highest_bid),
                            total: money(
                              Number(l.highest_bid) * Number(l.actual_weight),
                            ),
                          },
                        )
                      : t(
                          "lot_modal_close_desc_nobids",
                          "This lot has no accepted bids. It will be marked unsold.",
                        )}
                  </p>
                )}
                {action === "end-round" && (
                  <p>
                    {t(
                      "lot_modal_end_round_desc",
                      "New bids will stop immediately. You can then verify arrival, finalize, or start the next available round.",
                    )}
                  </p>
                )}
                <button
                  className={`btn ${["cancel", "reject"].includes(action) ? "danger-solid" : "primary"}`}
                  disabled={busy}
                >
                  {busy
                    ? t("action_saving", "Saving…")
                    : t("action_confirm", "Confirm")}
                  <Check size={16} />
                </button>
              </form>
            )}
          </div>
        </>
      )}
    </Modal>
  );
}
