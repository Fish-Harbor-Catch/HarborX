import React, { useState } from "react";
import { Search } from "lucide-react";
import {
  PageHeader,
  PageTitle,
} from "../components/ui/PageContainer.jsx";
import { Card, CardHeader } from "../components/ui/Card.jsx";
import { Badge } from "../components/ui/Badge.jsx";
import { Button } from "../components/ui/Button.jsx";
import { EmptyState } from "../components/ui/EmptyState.jsx";
import { api, initials } from "../api.js";
import { ROLES_LABEL } from "../components/layout/nav-config.js";
import { useLanguage } from "../i18n.jsx";
import { Pagination, usePagination } from "../components/ui/Pagination.jsx";

/**
 * Screen 6: Modernized User Management Screen (Admin).
 * Manages harbor accounts, verifies buyer bidding privileges,
 * and handles active/disabled account states.
 */
export function UsersScreen({ users = [], run, busy = false }) {
  const { lang, t } = useLanguage();
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");

  const listedUsers = users.filter((u) => u.active || !u.email.endsWith("@harborx.demo"));
  const filteredUsers = listedUsers.filter((u) =>
    (roleFilter === "all" || u.role === roleFilter) &&
    `${u.name} ${u.email} ${u.boat_name || ""}`.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const pagination = usePagination(filteredUsers, 12);

  return (
    <>
      <PageHeader>
        <PageTitle>
          {t("users_title", "User management")}
        </PageTitle>
      </PageHeader>

      <Card>
        <CardHeader>
          <div>
            <h2>
              {t("users_heading", "Registered accounts")} <span className="count">{listedUsers.length}</span>
            </h2>
            <p>{t("users_heading_sub", "Only verified Buyers can participate in bidding.")}</p>
          </div>
          <div className="search-box">
            <Search size={16} aria-hidden="true" />
            <input
              aria-label={t("users_search_placeholder", "Search users")}
              placeholder={t("users_search_placeholder", "Find a user…")}
              value={search}
              onChange={(e) => { setSearch(e.target.value); pagination.setPage(1); }}
            />
          </div>
        </CardHeader>
        <label className="workspace-filter">
          {t("users_filter_role", "Filter by role")}
          <select value={roleFilter} onChange={(event) => { setRoleFilter(event.target.value); pagination.setPage(1); }}>
            <option value="all">{t("users_all_roles", "All roles")}</option>
            {Object.entries(ROLES_LABEL).map(([role, label]) => <option key={role} value={role}>{t(`role_${role}`, label)}</option>)}
          </select>
        </label>

        {filteredUsers.length > 0 ? (
          <div className="table-wrap" tabIndex={0} role="region" aria-label={t("users_heading", "Registered accounts")}>
            <table>
              <thead>
                <tr>
                  <th scope="col">{t("users_th_name", "Name")}</th>
                  <th scope="col">{t("users_th_role", "Role")}</th>
                  <th scope="col">{t("users_th_phone", "Phone")}</th>
                  <th scope="col">{t("users_th_verification", "Verification")}</th>
                  <th scope="col">{t("users_th_account", "Account")}</th>
                  <th scope="col">{t("users_th_action", "Action")}</th>
                </tr>
              </thead>
              <tbody>
                {pagination.rows.map((u) => (
                  <tr key={u.id}>
                    <td>
                      <div className="user-cell">
                        <span className="avatar small" aria-hidden="true">
                          {initials(u.name)}
                        </span>
                        <div>
                          <strong>{u.name}</strong>
                          <small>{u.email}</small>
                        </div>
                      </div>
                    </td>
                    <td className="capitalize">
                      {u.role === "admin" && u.auction_operator
                        ? t("role_auction_officer", "Harbor Auction Officer")
                        : t(`role_${u.role}`, ROLES_LABEL[u.role] || u.role)}
                    </td>
                    <td>{u.phone || "—"}</td>
                    <td>
                      <Badge status={verificationStatus(u)}>
                        {t(`status_${verificationStatus(u)}`, verificationStatus(u))}
                      </Badge>
                    </td>
                    <td>
                      <Badge status={u.active ? "active" : "cancelled"}>
                        {u.active ? t("status_active", "Active") : t("status_disabled", "Disabled")}
                      </Badge>
                    </td>
                    <td>
                      <div className="table-actions">
                        {u.role !== "admin" && verificationStatus(u) !== "verified" && (
                          <Button
                            size="sm"
                            variant="primary"
                            disabled={busy}
                            onClick={() =>
                              run(
                                () =>
                                  api(`/users/${u.id}`, {
                                    method: "PATCH",
                                    body: { verification_status: "verified" },
                                  }),
                                u.role === "seller"
                                  ? t("seller_approved_toast", "Seller approved.")
                                  : t("user_verified_toast", "Buyer verified."),
                              )
                            }
                          >
                            {u.role === "seller" ? t("action_approve", "Approve") : t("action_verify", "Verify")}
                          </Button>
                        )}
                        {u.role !== "admin" && verificationStatus(u) !== "rejected" && (
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={busy}
                            onClick={() => run(
                              () => api(`/users/${u.id}`, {
                                method: "PATCH",
                                body: { verification_status: "rejected" },
                              }),
                              u.role === "seller"
                                ? t("seller_rejected_toast", "Seller approval rejected.")
                                : t("user_rejected_toast", "Buyer verification rejected."),
                            )}
                          >
                            {t("action_reject", "Reject")}
                          </Button>
                        )}
                        {u.role !== "admin" && verificationStatus(u) !== "pending" && (
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={busy}
                            onClick={() => run(
                              () => api(`/users/${u.id}`, {
                                method: "PATCH",
                                body: { verification_status: "pending" },
                              }),
                              u.role === "seller"
                                ? t("seller_reset_verification_toast", "Seller approval reset to pending.")
                                : t("user_reset_verification_toast", "Buyer verification reset to pending."),
                            )}
                          >
                            {t("action_reset", "Reset")}
                          </Button>
                        )}
                        {u.role !== "admin" && (
                          <Button
                            size="sm"
                            variant={u.active ? "secondary" : "primary"}
                            disabled={busy}
                            onClick={() =>
                              run(
                                () =>
                                  api(`/users/${u.id}`, {
                                    method: "PATCH",
                                    body: { active: !u.active },
                                  }),
                                t("user_account_status_toast", `Account ${u.active ? "disabled" : "enabled"}.`, { status: u.active ? "disabled" : "enabled" }),
                              )
                            }
                          >
                            {u.active ? t("action_disable", "Disable") : t("action_enable", "Enable")}
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            title={t("users_empty_title", "No users match your search")}
            text={t("users_empty_desc", "Try searching with a different name or email address.")}
          />
        )}
        <Pagination {...pagination} />
      </Card>
    </>
  );
}
