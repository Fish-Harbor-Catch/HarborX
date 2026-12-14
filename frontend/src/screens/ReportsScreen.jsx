import React from 'react';
import { PageHeader, PageTitle } from '../components/ui/PageContainer.jsx';
import { useLanguage } from '../i18n.jsx';
import { FinancialAnalytics } from './FinancialAnalytics.jsx';

export function ReportsScreen() {
  const { t } = useLanguage();
  return <>
    <PageHeader><PageTitle>{t('reports_title', 'Reports')}</PageTitle></PageHeader>
    <FinancialAnalytics chartClass="bar-chart" speciesHeading={t('reports_chart_volume_title', 'Catch volume by species')} exportLabel={t('action_export_csv', 'Export CSV')} />
  </>;
}
