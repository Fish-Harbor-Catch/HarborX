import React, { useState } from "react";
import { Button } from "../components/ui/Button.jsx";
import { Card } from "../components/ui/Card.jsx";
import { EmptyState } from "../components/ui/EmptyState.jsx";
import {
  PageActions,
  PageHeader,
  PageTitle,
} from "../components/ui/PageContainer.jsx";
import { useLanguage } from "../i18n.jsx";
import { Pagination, usePagination } from "../components/ui/Pagination.jsx";

export function BoatsScreen({ boats, role, onEditProfile }) {
  const { t } = useLanguage();
  const [search, setSearch] = useState("");
  const shown = boats.filter(({ name, owner }) =>
    `${name} ${owner}`.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const pagination = usePagination(shown, 12);
  return (
    <>
      <PageHeader>
        <PageTitle>
          {role === "seller"
            ? t("boats_my_title", "My boats")
            : t("boats_registry", "Boats")}
        </PageTitle>
        {role === "seller" && (
          <PageActions>
            <Button onClick={onEditProfile}>
              {t("nav_settings", "Settings")}
            </Button>
          </PageActions>
        )}
      </PageHeader>
      <Card>
        <p>
          {t(
            "boats_source",
            "Boat names and registrations listed on seller profiles.",
          )}
        </p>
        {role === "admin" && (
          <label className="workspace-filter">
            {t("boats_search", "Search by boat or seller")}
            <input
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                pagination.setPage(1);
              }}
            />
          </label>
        )}
        {shown.length ? (
          <div
            className="table-wrap"
            role="region"
            aria-label={t("boats_registry", "Boats")}
            tabIndex={0}
          >
            <table>
              <thead>
                <tr>
                  <th scope="col">
                    {t("auth_boat_label", "Boat name / registration")}
                  </th>
                  <th scope="col">{t("role_seller", "Seller")}</th>
                </tr>
              </thead>
              <tbody>
                {pagination.rows.map((boat) => (
                  <tr key={boat.id}>
                    <td>{boat.name}</td>
                    <td>{boat.owner}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState title={t("boats_empty", "No matching boats")} />
        )}
        <Pagination {...pagination} />
      </Card>
    </>
  );
}
