import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { useLanguage } from '../i18n.jsx';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone:'Asia/Colombo',year:'numeric',month:'2-digit',day:'2-digit' }).format(new Date());
const initial = () => ({period:'monthly',date:today(),start_date:'',end_date:'',species:'',status:'',search:'',sort:'closed_at',order:'desc',method:'',event_type:'',outstanding_only:'',page:1});
const sections = ['summary','auctions','commission','sellers','collections','outstanding','species'];
const labels = {summary:'r6_heading',auctions:'r6_auctions',commission:'r6_commission',sellers:'r6_seller_summary',collections:'r6_activity',outstanding:'r6_outstanding',species:'r6_species'};
const statusKey = {Paid:'r6_paid_status','Partially Paid':'r6_partial_status',Pending:'r6_pending_status',Overdue:'r6_overdue_status'};
const methodKey = {cash:'phase4_cash',bank_transfer:'phase4_bank',legacy:'phase4_legacy'};
const eventKey = {payment:'r6_payment_event',correction:'r6_correction_event',reversal:'r6_reversal_event'};
function params(values) { const result=new URLSearchParams();for(const [key,value] of Object.entries(values)) if(value && (values.period==='custom' ? key!=='date' : !['start_date','end_date'].includes(key))) result.set(key,value);return result; }

export function FinancialAnalytics({ chartClass, speciesHeading, exportLabel }) {
  const {t}=useLanguage(); const [tab,setTab]=useState('summary'); const [draft,setDraft]=useState(initial);const [filters,setFilters]=useState(draft);
  const [data,setData]=useState(null),[loading,setLoading]=useState(true),[error,setError]=useState(''),[online,setOnline]=useState(()=>typeof navigator==='undefined'||navigator.onLine),[reload,setReload]=useState(0),[exporting,setExporting]=useState(false),[exportError,setExportError]=useState('');
  const generation=useRef(0),exportLock=useRef(false);
  useEffect(()=>{const update=()=>setOnline(navigator.onLine);window.addEventListener('online',update);window.addEventListener('offline',update);return()=>{window.removeEventListener('online',update);window.removeEventListener('offline',update);};},[]);
  useEffect(()=>{const id=++generation.current,controller=new AbortController();setData(null);setError('');setLoading(true);if(!online){setLoading(false);return()=>controller.abort();}
    api(`/reports/analytics?${params(filters)}`,{signal:controller.signal}).then(result=>{if(generation.current===id)setData(result);}).catch(e=>{if(generation.current===id&&!controller.signal.aborted)setError(e.status===401?'r6_session_error':e.status===403?'r6_auth_error':e.status===400?'r6_filter_error':'r6_error');}).finally(()=>{if(generation.current===id)setLoading(false);});return()=>controller.abort();},[filters,reload,online]);
  const applyFilters = values => {generation.current++;setData(null);setLoading(true);setFilters(values);};
  const selectTab = next => {setTab(next);const values={...draft,status:'',method:'',event_type:'',outstanding_only:next==='outstanding'?'1':'',sort:next==='sellers'?'gross':next==='species'?'species':'closed_at',page:1};setDraft(values);applyFilters(values);};
  const change=e=>setDraft({...draft,[e.target.name]:e.target.value});
  const download=async()=>{if(exportLock.current||!online||!navigator.onLine)return;exportLock.current=true;setExporting(true);setExportError('');
    try{const query=params(filters);query.set('type',tab);const response=await fetch(`/api/reports/analytics/export?${query}`,{credentials:'include',cache:'no-store'});if(!response.ok){setExportError(response.status===401?'r6_session_error':response.status===403?'r6_auth_error':'r6_export_error');return;}const url=URL.createObjectURL(await response.blob());try{const link=document.createElement('a');link.href=url;link.download=`harborx-${tab}.csv`;document.body.append(link);link.click();link.remove();}finally{setTimeout(()=>URL.revokeObjectURL(url),0);}}catch{setExportError('r6_export_error');}finally{exportLock.current=false;setExporting(false);}};
  const money=v=>{if(v==null)return '—';const match=String(v).match(/^(-?)(\d+)(?:\.(\d{1,2}))?$/);if(!match)return '—';return `LKR ${match[1]}${match[2].replace(/\B(?=(\d{3})+(?!\d))/g,',')}.${(match[3]||'').padEnd(2,'0')}`;};const stamp=v=>v?new Date(v).toLocaleString('en-GB',{timeZone:'Asia/Colombo'}):'—';
  const metric=(key,value,isMoney=true)=><div className="panel" key={key}><span>{t(key)}</span><strong className="report-metric">{isMoney?money(value):value}</strong></div>;
  const table=(columns,rows,render)=><div className="report-table"><table><thead><tr>{columns.map(key=><th key={key} scope="col">{t(key)}</th>)}</tr></thead><tbody>{rows.map(render)}</tbody></table>{rows.length===0&&<p>{t('r6_empty')}</p>}</div>;
  const pager=info=><div className="report-pager"><span>{t('r6_total')}: {info.total} · {t('r6_page')}: {info.page}</span>{' '}<button type="button" disabled={info.page<=1} onClick={()=>applyFilters({...filters,page:info.page-1})}>{t('r6_previous')}</button>{' '}<button type="button" disabled={info.page*info.limit>=info.total} onClick={()=>applyFilters({...filters,page:info.page+1})}>{t('r6_next')}</button></div>;
  const chart=(title,rows,field)=>{const max=Math.max(1,...rows.map(row=>Math.abs(Number(row[field])||0)));return <section><h3>{title}</h3><div className={chartClass}>{rows.filter(row=>Number(row[field])!==0).map(row=><div className="bar-row" key={row.date||row.species}><div><span>{row.date||row.species}</span><strong>{field==='quantity'?`${row[field]} kg`:money(row[field])}</strong></div><div className="bar-track" aria-hidden="true"><span style={{width:`${Math.min(100,Math.abs(Number(row[field]))/max*100)}%`}} /></div></div>)}</div>{rows.every(row=>Number(row[field])===0)&&<p>{t('r6_empty')}</p>}</section>;};
  const auctionRows=data?.rows||[];const summary=data?.summary;const filtered=tab!=='collections'&&tab!=='species';
  return <section className="panel report-panel" aria-label={t(labels[tab])}>
    <form className="report-controls" onSubmit={e=>{e.preventDefault();applyFilters({...draft,page:1});}}>
      <div className="report-toolbar">
        <label>
          {t('r6_sections')}
          <select value={tab} onChange={event => selectTab(event.target.value)}>
            {sections.map(name => <option key={name} value={name}>{t(labels[name])}</option>)}
          </select>
        </label>
      <label>{t('r6_period')}<select name="period" value={draft.period} onChange={change}><option value="daily">{t('r6_daily')}</option><option value="weekly">{t('r6_weekly')}</option><option value="monthly">{t('r6_monthly')}</option><option value="custom">{t('r6_custom')}</option></select></label>
      {draft.period==='custom'?<><label>{t('r6_start')}<input type="date" name="start_date" required value={draft.start_date} onChange={change}/></label><label>{t('r6_end')}<input type="date" name="end_date" required value={draft.end_date} onChange={change}/></label></>:<label>{t('r6_date')}<input type="date" name="date" required value={draft.date} onChange={change}/></label>}
        <button type="submit" className="btn primary" disabled={!online}>{t('r6_apply')}</button>
        {data && <button type="button" className="btn secondary" disabled={exporting || !online} onClick={download}>
          {exporting ? t('r6_exporting') : exportLabel}
        </button>}
      </div>
      <details className="report-more-filters">
        <summary>{t('r6_more_filters', 'More filters')}</summary>
        <div className="report-filters">
      <label>{t('r6_search')}<input name="search" value={draft.search} onChange={change}/></label><label>{t('r6_species')}<input name="species" value={draft.species} onChange={change}/></label>
      {filtered&&<label>{t('r6_status')}<select name="status" value={draft.status} onChange={change}><option value="">{t('r6_all')}</option>{Object.entries(statusKey).map(([v,k])=><option key={v} value={v}>{t(k)}</option>)}</select></label>}
      {tab==='collections'&&<><label>{t('phase4_method')}<select name="method" value={draft.method} onChange={change}><option value="">{t('r6_all')}</option>{Object.entries(methodKey).map(([v,k])=><option key={v} value={v}>{t(k)}</option>)}</select></label><label>{t('r6_event_type')}<select name="event_type" value={draft.event_type} onChange={change}><option value="">{t('r6_all')}</option>{Object.entries(eventKey).map(([v,k])=><option key={v} value={v}>{t(k)}</option>)}</select></label></>}
      {tab!=='collections'&&<label>{t('r6_sort')}<select name="sort" value={draft.sort} onChange={change}>{!['species','sellers'].includes(tab)&&<option value="closed_at">{t('r6_closed')}</option>}<option value="gross">{t('r6_gross')}</option>{tab!=='sellers'&&<option value="species">{t('r6_species')}</option>}<option value="quantity">{t('r6_quantity')}</option>{tab!=='species'&&<option value="seller_net">{t('r6_net')}</option>}{!['species','sellers'].includes(tab)&&<option value="outstanding">{t('r6_outstanding')}</option>}</select></label>}
      <label>{t('r6_order')}<select name="order" value={draft.order} onChange={change}><option value="desc">{t('r6_descending')}</option><option value="asc">{t('r6_ascending')}</option></select></label><div><button type="button" disabled={!online} onClick={()=>{const next={...initial(),outstanding_only:tab==='outstanding'?'1':'',sort:tab==='sellers'?'gross':tab==='species'?'species':'closed_at'};setDraft(next);applyFilters(next);}}>{t('r6_reset')}</button></div>
        </div>
      </details>
    </form>
    {!online&&<p role="alert">{t('r6_offline')}</p>}{loading&&<p role="status">{t('r6_loading')}</p>}{error&&<p role="alert">{t(error)} <button type="button" onClick={()=>setReload(n=>n+1)}>{t('r6_retry')}</button></p>}
    {data&&<>{exportError&&<p role="alert">{t(exportError)}</p>}{summary.inconsistent>0&&<p role="alert">{t('r6_inconsistent')}</p>}
      {!summary.inconsistent && tab === 'summary' && <>
        <div className="report-summary">
          {metric('r6_gross', summary.gross)}
          {metric('r6_paid', summary.paid)}
          {metric('r6_outstanding', summary.outstanding)}
        </div>
        <details className="report-details">
          <summary>{t('r6_summary_details', 'Summary details')}</summary>
          <p>{t('r6_filtered_scope')}</p>
          <div className="report-summary">
            {metric('r6_commission', summary.commission)}
            {metric('r6_net', summary.seller_net)}
            {metric('r6_overdue', summary.overdue)}
            {metric('r6_auctions', summary.auction_count, false)}
            {metric('r6_quantity', `${summary.quantity} kg`, false)}
          </div>
          <p>{t('r6_entitlement_note')}</p>
          {chart(t('r6_gross'), data.trend, 'gross')}
          {table(['r6_status', 'r6_total'], Object.entries({
            paid_count: 'r6_paid_status',
            partial_count: 'r6_partial_status',
            pending_count: 'r6_pending_status',
            overdue_count: 'r6_overdue_status',
          }), ([field, label]) => <tr key={field}><td>{t(label)}</td><td>{summary[field]}</td></tr>)}
        </details>
      </>}
      {!summary.inconsistent&&(tab==='auctions'||tab==='commission')&&<><h3>{t(labels[tab])}</h3>{tab==='commission'&&<><p>{t('r6_commission_note')}</p>{!summary.inconsistent&&<div className="stats-grid three">{metric('r6_commission',summary.commission)}{metric('r6_gross',summary.gross)}{metric('r6_auctions',summary.auction_count,false)}</div>}{chart(t('r6_commission'),data.trend,'commission')}</>}{table(['r6_reference','r6_species','r6_quantity','r6_unit_price','r6_closed','r6_gross','r6_rate','r6_commission','r6_net','r6_paid','r6_outstanding','r6_status','r6_buyer','r6_seller'],auctionRows,row=><tr key={row.id}><td>{row.code}</td><td>{row.species}</td><td>{row.actual_weight} kg</td><td>{money(row.highest_bid)}</td><td>{stamp(row.closed_at)}</td><td>{money(row.final_price)}</td><td>{row.commission_rate}%</td><td>{money(row.commission)}</td><td>{money(row.seller_net)}</td><td>{money(row.paid_amount)}</td><td>{money(row.outstanding_balance)}</td><td>{t(statusKey[row.payment_status])}</td><td>{row.buyer_name}</td><td>{row.seller_name}</td></tr>)}{pager(data.pagination)}</>}
      {!summary.inconsistent&&tab==='sellers'&&<><h3>{t('r6_seller_summary')}</h3><p>{t('r6_entitlement_note')}</p>{chart(t('r6_net'),data.trend,'seller_net')}{table(['r6_seller','r6_auctions','r6_quantity','r6_gross','r6_commission','r6_net','r6_outstanding'],data.sellers,s=><tr key={s.seller_id}><td>{s.seller_name}</td><td>{s.auction_count}</td><td>{s.quantity} kg</td><td>{money(s.gross)}</td><td>{money(s.commission)}</td><td>{money(s.seller_net)}</td><td>{money(s.outstanding)}</td></tr>)}</>}
      {tab==='collections'&&data.activity.inconsistent>0&&<p role="alert">{t('r6_inconsistent')}</p>}
      {tab==='collections'&&!data.activity.inconsistent&&<><h3>{t('r6_activity')}</h3><p>{t('r6_collection_scope')} {t('r6_activity_note')}</p><div className="stats-grid three">{metric('r6_receipts',data.activity.receipts)}{metric('r6_adjustments',data.activity.adjustments)}{metric('r6_activity_net',data.activity.net)}</div>{table(['phase4_method','r6_receipts','r6_adjustments','r6_activity_net'],data.activity_by_method,item=><tr key={item.method}><td>{t(methodKey[item.method])}</td><td>{money(item.receipts)}</td><td>{money(item.adjustments)}</td><td>{money(item.net)}</td></tr>)}{chart(t('r6_collection_trend'),data.activity_trend,'net')}{table(['r6_reference','r6_invoice','r6_buyer','r6_seller','phase4_method','r6_original','r6_adjustment','r6_recorded','r6_event_type','r6_species'],data.activity_rows,row=><tr key={row.id}><td>{row.reference}</td><td>{row.code}</td><td>{row.buyer_name}</td><td>{row.seller_name}</td><td>{t(methodKey[row.method])}</td><td>{money(row.original_amount)}</td><td>{row.event_type==='payment'?'—':money(row.amount)}</td><td>{stamp(row.recorded_at)}</td><td>{t(eventKey[row.event_type])}</td><td>{row.species}</td></tr>)}{pager(data.activity_pagination)}</>}
      {!summary.inconsistent&&tab==='outstanding'&&<><h3>{t('r6_outstanding')}</h3><p>{t('r6_current_note')}</p>{!summary.inconsistent&&<div className="stats-grid three">{metric('r6_outstanding',summary.outstanding)}{metric('r6_overdue',summary.overdue)}{metric('r6_pending_status',summary.pending_count,false)}{metric('r6_partial_status',summary.partial_count,false)}{metric('r6_overdue_status',summary.overdue_count,false)}</div>}{table(['r6_invoice','r6_buyer','r6_gross','r6_paid','r6_outstanding','deadline_original','deadline_effective','r6_status'],auctionRows,row=><tr key={row.id}><td>{row.code}</td><td>{row.buyer_name}</td><td>{money(row.final_price)}</td><td>{money(row.paid_amount)}</td><td>{money(row.outstanding_balance)}</td><td>{stamp(row.original_payment_due_at)}</td><td>{stamp(row.payment_due_at)}</td><td>{t(statusKey[row.payment_status])}</td></tr>)}{pager(data.pagination)}</>}
      {!summary.inconsistent&&tab==='species'&&<><h3>{speciesHeading}</h3><p>{t('r6_catch_scope')}</p>{chart(t('r6_quantity'),data.species,'quantity')}{table(['r6_species','r6_recorded_catch','r6_catch_count','r6_quantity','r6_auctions','r6_gross','r6_average'],data.species_report,row=><tr key={row.species}><td>{row.species}</td><td>{row.recorded_quantity} kg</td><td>{row.catch_count}</td><td>{row.quantity} kg</td><td>{row.auction_count}</td><td>{money(row.gross)}</td><td>{row.average_price==null?'—':`${money(row.average_price)}/kg`}</td></tr>)}</>}
      <p className="report-timestamp">{data.timezone} ? {t('r6_evaluated')} {stamp(data.evaluated_at)}</p>
    </>}
  </section>;
}
