import React, { useState } from "react";
import { Sidebar } from "./Sidebar.jsx";
import { Topbar } from "./Topbar.jsx";
import { DemoRibbon } from "./DemoRibbon.jsx";
import { MobileNavigation } from "./MobileNavigation.jsx";
import PwaStatus from "../../PwaStatus.jsx";
import { useLanguage } from "../../i18n.jsx";
import { Button } from "../ui/Button.jsx";
import { Modal } from "../ui/Modal.jsx";

/**
 * AppShell Layout Component
 *
 * Primary application shell composing:
 * - Responsive desktop sidebar & mobile drawer (Sidebar)
 * - Top navigation bar with breadcrumbs & connection state (Topbar)
 * - Simulation / demo mode indicator (DemoRibbon)
 * - Main view content container
 * - PWA installation & update status banner (PwaStatus)
 * - Persistent mobile bottom navigation (MobileNavigation)
 */
export function AppShell({
  children,
  user,
  role = "seller",
  page = "overview",
  pageTitle,
  onNavigate,
  isSidebarOpen = false,
  onOpenSidebar,
  onCloseSidebar,
  isCollapsed: controlledCollapsed,
  onToggleCollapse: controlledToggleCollapse,
  liveCount = 0,
  hasUnverifiedBuyers = false,
  online = true,
  hasUnreadEvents = false,
  onLogout,
  onRulesClick,
  onRegisterCatch,
  demo = false,
  rolesLabel,
  alerts,
  modals,
  showPwaStatus = true,
  pwaStatusComponent,
  className = "",
  ...props
}) {
  const { t } = useLanguage();
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [uncontrolledCollapsed, setUncontrolledCollapsed] = useState(false);
  const isCollapsed =
    controlledCollapsed !== undefined
      ? controlledCollapsed
      : uncontrolledCollapsed;

  const handleToggleCollapse = () => {
    if (controlledToggleCollapse) {
      controlledToggleCollapse();
    } else {
      setUncontrolledCollapsed((prev) => !prev);
    }
  };

  return (
    <div
      className={`app-shell ${isCollapsed ? "sidebar-collapsed" : ""} ${className}`.trim()}
      {...props}
    >
      <a href="#main-content" className="workspace-skip-link">
        {t("workspace_skip_content", "Skip to content")}
      </a>
      <Sidebar
        user={user}
        role={role}
        page={page}
        onNavigate={onNavigate}
        isOpen={isSidebarOpen}
        onClose={onCloseSidebar}
        isCollapsed={isCollapsed}
        onToggleCollapse={handleToggleCollapse}
        liveCount={liveCount}
        hasUnverifiedBuyers={hasUnverifiedBuyers}
        onRulesClick={onRulesClick}
        onRegisterCatch={onRegisterCatch}
      />

      <div className="main-shell">
        <Topbar
          page={page}
          pageTitle={pageTitle}
          user={user}
          online={online}
          hasUnreadEvents={hasUnreadEvents}
          onOpenMenu={onOpenSidebar}
          onNavigate={onNavigate}
          onLogout={onLogout ? () => setConfirmLogout(true) : undefined}
          isSidebarOpen={isSidebarOpen}
        />

        <main id="main-content" tabIndex={-1}>
          {demo && (
            <DemoRibbon
              role={role}
              roleLabel={rolesLabel?.[role]}
              onSwitchRole={onLogout}
            />
          )}
          {alerts}
          {children}
        </main>

        {modals}
        {confirmLogout && (
          <Modal
            title={t("logout_confirm_title", "Sign out?")}
            onClose={() => setConfirmLogout(false)}
            footer={
              <div className="logout-confirm-actions">
                <Button variant="secondary" onClick={() => setConfirmLogout(false)}>
                  {t("action_cancel", "Cancel")}
                </Button>
                <Button onClick={() => {
                  setConfirmLogout(false);
                  onLogout();
                }}>
                  {t("topbar_sign_out", "Sign out")}
                </Button>
              </div>
            }
          >
            <p>{t("logout_confirm_message", "You’ll need to sign in again to use your workspace.")}</p>
          </Modal>
        )}

        {showPwaStatus && (pwaStatusComponent || <PwaStatus quiet />)}
      </div>

      <MobileNavigation
        role={role}
        page={page}
        onNavigate={onNavigate}
        onOpenMore={onOpenSidebar}
        liveCount={liveCount}
        hasUnverifiedBuyers={hasUnverifiedBuyers}
      />
    </div>
  );
}
