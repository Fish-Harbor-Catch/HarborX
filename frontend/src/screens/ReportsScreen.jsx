import React from 'react';
import { PageHeader, PageTitle } from '../components/ui/PageContainer.jsx';
import { useLanguage } from '../i18n.jsx';
import { FinancialAnalytics } from './FinancialAnalytics.jsx';

export function ReportsScreen() {
  const { t } = useLanguage();
  return <>
    <PageHeader><PageTitle eyebrow={t('reports_summary_title', 'Harbor summary')} description={t('reports_desc', 'Auction turnover, commission, and species volume records.')}>{t('reports_title', 'Reports')}</PageTitle></PageHeader>
    <div className="reports-grid"><FinancialAnalytics chartClass="bar-chart" speciesHeading={t('reports_chart_volume_title', 'Catch volume by species')} exportLabel={t('action_export_csv', 'Export CSV')} /></div>
  </>;
}
