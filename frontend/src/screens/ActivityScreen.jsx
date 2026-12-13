import React from "react";
import {
  PageActions,
  PageHeader,
  PageTitle,
} from "../components/ui/PageContainer.jsx";
import { Card } from "../components/ui/Card.jsx";
import { Button } from "../components/ui/Button.jsx";
import { ActivityList } from "../components/domain/index.js";
import { useLanguage } from "../i18n.jsx";

export function ActivityScreen({ events = [], onRefresh }) {
  const { t } = useLanguage();

  return (
    <>
      <PageHeader>
        <PageTitle>
          {t("activity_title", "Activity log")}
        </PageTitle>
        <PageActions>
          <Button variant="secondary" onClick={onRefresh}>
            {t("action_refresh", "Refresh")}
          </Button>
        </PageActions>
      </PageHeader>

      <Card>
        <ActivityList events={events} compact />
      </Card>
    </>
  );
}
