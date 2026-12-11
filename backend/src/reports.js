import { reportPeriod } from './report-period.js';

const bad = message => { const e = new Error(message); e.status = 400; throw e; };
const statuses = ['Paid', 'Partially Paid', 'Pending', 'Overdue'];
export async function financialReport(db, query, { exportRows = false } = {}) {
  const bounds = reportPeriod(query);
  const page = Number(query.page ?? 1), limit = Number(query.limit ?? 25);
  if (!Number.isSafeInteger(page) || page < 1 || page > 10000 || !Number.isSafeInteger(limit) || limit < 1 || limit > (exportRows ? 10000 : 100)) bad('Invalid report pagination.');
  const species = String(query.species || ''), status = String(query.status || ''), search = String(query.search || '').trim();
  if (species.length > 100 || search.length > 100 || (status && !statuses.includes(status))) bad('Invalid report filter.');
  const method = String(query.method || ''), eventType = String(query.event_type || '');
  if (method && !['cash','bank_transfer','legacy'].includes(method)) bad('Invalid payment method.');
  if (eventType && !['payment','correction','reversal'].includes(eventType)) bad('Invalid collection event type.');
  const sorts = { closed_at: 'closed_at', gross: 'final_price', species: 'species', outstanding: 'outstanding_balance', quantity: 'actual_weight', seller_net: 'seller_net' };
  const sortKey = query.sort || 'closed_at';
  const sort = Object.hasOwn(sorts, sortKey) ? sorts[sortKey] : null; const order = String(query.order || 'desc').toLowerCase();
  if (!sort || !['asc', 'desc'].includes(order)) bad('Invalid report sorting.');
  const outstandingOnly = query.outstanding_only === '1' || query.type === 'outstanding';
  if (query.outstanding_only && query.outstanding_only !== '1') bad('Invalid report filter.');
  const params = [bounds.start, bounds.end, species, status, search, outstandingOnly ? '1' : ''];
  const activityParams = [bounds.start, bounds.end, species, search, method, eventType];
  const correctionSteps = `correction_steps AS (SELECT pc.*,LAG(pc.corrected_amount,1,p.amount) OVER (PARTITION BY pc.payment_id ORDER BY pc.sequence_no) AS expected_previous FROM payment_corrections pc JOIN payments p ON p.id=pc.payment_id), verified_corrections AS (SELECT *,BOOL_AND(previous_amount=expected_previous) OVER (PARTITION BY payment_id ORDER BY sequence_no ROWS UNBOUNDED PRECEDING) AS reliable FROM correction_steps)`;
  const cohort = `WITH ${correctionSteps}, latest_corrections AS (SELECT DISTINCT ON (payment_id) payment_id,corrected_amount,reliable FROM verified_corrections ORDER BY payment_id,sequence_no DESC), amounts AS (SELECT p.lot_id,SUM(COALESCE(pc.corrected_amount,p.amount)) AS paid,COALESCE(BOOL_OR(NOT pc.reliable),FALSE) AS correction_inconsistent FROM payments p LEFT JOIN latest_corrections pc ON pc.payment_id=p.id GROUP BY p.lot_id), base AS (
    SELECT l.id,l.code,l.species,l.harbor,l.actual_weight,l.highest_bid,l.closed_at,l.original_payment_due_at,l.payment_due_at,l.final_price,l.commission,l.commission_rate,l.seller_id,l.winner_id,s.name AS seller_name,b.name AS buyer_name,
      COALESCE(a.paid,0) AS paid_amount,l.final_price-l.commission AS seller_net,l.final_price-COALESCE(a.paid,0) AS outstanding_balance,COALESCE(a.correction_inconsistent,FALSE) AS correction_inconsistent,
      CASE WHEN COALESCE(a.paid,0)>=l.final_price THEN 'Paid' WHEN l.payment_due_at IS NOT NULL AND l.payment_due_at<=NOW() THEN 'Overdue' WHEN COALESCE(a.paid,0)>0 THEN 'Partially Paid' ELSE 'Pending' END AS payment_status
    FROM lots l JOIN users s ON s.id=l.seller_id LEFT JOIN users b ON b.id=l.winner_id LEFT JOIN amounts a ON a.lot_id=l.id
    WHERE l.status='closed' AND l.winner_id IS NOT NULL AND l.closed_at >= $1::timestamptz AND l.closed_at < $2::timestamptz
      AND ($3='' OR l.species=$3) AND ($5='' OR l.code ILIKE '%' || $5 || '%' OR l.species ILIKE '%' || $5 || '%' OR s.name ILIKE '%' || $5 || '%' OR b.name ILIKE '%' || $5 || '%')
  ), cohort AS (SELECT * FROM base WHERE ($4='' OR payment_status=$4) AND ($6='' OR outstanding_balance>0))`;
  const events = `WITH ${correctionSteps}, payment_events AS (
    SELECT p.id,p.lot_id,p.reference,p.method,p.amount AS original_amount,p.amount AS amount,p.created_at AS recorded_at,'payment' AS event_type,TRUE AS reliable FROM payments p
    UNION ALL
    SELECT pc.id,p.lot_id,p.reference,p.method,p.amount,pc.corrected_amount-pc.previous_amount,pc.created_at,CASE WHEN pc.corrected_amount=0 THEN 'reversal' ELSE 'correction' END,pc.reliable FROM verified_corrections pc JOIN payments p ON p.id=pc.payment_id
  ), activity_events AS (
    SELECT e.id,e.reference,e.method,e.original_amount,e.amount,e.recorded_at,e.event_type,e.reliable,l.id AS lot_id,l.code,l.species,s.name AS seller_name,b.name AS buyer_name
    FROM payment_events e JOIN lots l ON l.id=e.lot_id JOIN users s ON s.id=l.seller_id LEFT JOIN users b ON b.id=l.winner_id
    WHERE l.status='closed' AND l.winner_id IS NOT NULL AND e.recorded_at >= $1::timestamptz AND e.recorded_at < $2::timestamptz
      AND ($3='' OR l.species=$3) AND ($4='' OR l.code ILIKE '%' || $4 || '%' OR s.name ILIKE '%' || $4 || '%' OR b.name ILIKE '%' || $4 || '%')
      AND ($5='' OR e.method=$5) AND ($6='' OR e.event_type=$6)
  )`;
  return db.transaction(async c => {
    if (db.kind === 'postgresql') await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const { rows: [summary] } = await c.query(`${cohort} SELECT COUNT(*)::int AS auction_count,COALESCE(SUM(final_price),0) AS gross,COALESCE(SUM(commission),0) AS commission,COALESCE(SUM(seller_net),0) AS seller_net,COALESCE(SUM(paid_amount),0) AS paid,COALESCE(SUM(outstanding_balance),0) AS outstanding,COALESCE(SUM(outstanding_balance) FILTER (WHERE payment_status='Overdue'),0) AS overdue,COALESCE(SUM(actual_weight),0) AS quantity,COUNT(DISTINCT seller_id)::int AS sellers,COUNT(DISTINCT winner_id)::int AS buyers,COUNT(*) FILTER (WHERE payment_status='Paid')::int AS paid_count,COUNT(*) FILTER (WHERE payment_status='Partially Paid')::int AS partial_count,COUNT(*) FILTER (WHERE payment_status='Pending')::int AS pending_count,COUNT(*) FILTER (WHERE payment_status='Overdue')::int AS overdue_count,COUNT(*) FILTER (WHERE final_price IS NULL OR commission IS NULL OR actual_weight IS NULL OR paid_amount>final_price OR commission>final_price OR correction_inconsistent)::int AS inconsistent FROM cohort`, params);
    if (outstandingOnly) {
      const { rows: [integrity] } = await c.query(`${cohort} SELECT COUNT(*)::int AS inconsistent FROM base WHERE ($4='' OR payment_status=$4) AND (final_price IS NULL OR commission IS NULL OR actual_weight IS NULL OR paid_amount>final_price OR commission>final_price OR correction_inconsistent)`, params);
      summary.inconsistent = integrity.inconsistent;
    }
    if (summary.sellers > 10000 || (exportRows && summary.auction_count > limit)) bad('Report exceeds the supported limit. Narrow the date range or filters.');
    const rows = (await c.query(`${cohort} SELECT * FROM cohort ORDER BY ${sort} ${order.toUpperCase()},id LIMIT $7 OFFSET $8`, [...params,limit,(page-1)*limit])).rows;
    const speciesSort = ({gross:'gross',quantity:'quantity',species:'species'})[query.sort] || 'species';
    const speciesRows = (await c.query(`${cohort} SELECT species,COUNT(*)::int AS auction_count,COALESCE(SUM(actual_weight),0) AS quantity,COALESCE(SUM(final_price),0) AS gross,ROUND(SUM(final_price)/NULLIF(SUM(actual_weight),0),2) AS average_price FROM cohort GROUP BY species ORDER BY ${speciesSort} ${order.toUpperCase()},species`, params)).rows;
    const bucket = bounds.period === 'daily' ? 'YYYY-MM-DD HH24:00' : 'YYYY-MM-DD';
    const trend = (await c.query(`${cohort} SELECT to_char(closed_at AT TIME ZONE 'Asia/Colombo','${bucket}') AS date,COALESCE(SUM(final_price),0) AS gross,COALESCE(SUM(commission),0) AS commission,COALESCE(SUM(seller_net),0) AS seller_net,COALESCE(SUM(actual_weight),0) AS quantity,COUNT(*)::int AS auction_count FROM cohort GROUP BY 1 ORDER BY 1`, params)).rows;
    const aggregateSort = ({gross:'gross',seller_net:'seller_net',quantity:'quantity'})[query.sort] || 'seller_name';
    const sellers = (await c.query(`${cohort} SELECT seller_id,seller_name,COUNT(*)::int AS auction_count,COALESCE(SUM(actual_weight),0) AS quantity,COALESCE(SUM(final_price),0) AS gross,COALESCE(SUM(commission),0) AS commission,COALESCE(SUM(seller_net),0) AS seller_net,COALESCE(SUM(outstanding_balance),0) AS outstanding FROM cohort GROUP BY seller_id,seller_name ORDER BY ${aggregateSort} ${order.toUpperCase()},seller_id`, params)).rows;
    const recordedCatch = (await c.query(`SELECT l.species,COUNT(*)::int AS catch_count,COALESCE(SUM(l.weight),0) AS recorded_quantity FROM lots l JOIN users s ON s.id=l.seller_id LEFT JOIN users b ON b.id=l.winner_id WHERE l.created_at >= $1::timestamptz AND l.created_at < $2::timestamptz AND ($3='' OR l.species=$3) AND ($4='' OR l.code ILIKE '%' || $4 || '%' OR l.species ILIKE '%' || $4 || '%' OR s.name ILIKE '%' || $4 || '%' OR b.name ILIKE '%' || $4 || '%') GROUP BY l.species ORDER BY l.species`, [bounds.start,bounds.end,species,search])).rows;
    const speciesMap = new Map(speciesRows.map(row => [row.species, {...row, catch_count:0, recorded_quantity:'0.00'}]));
    for (const row of recordedCatch) speciesMap.set(row.species, {...(speciesMap.get(row.species) || {species:row.species,auction_count:0,quantity:'0.00',gross:'0.00',average_price:null}),catch_count:row.catch_count,recorded_quantity:row.recorded_quantity});
    const units = value => { const text=String(value), negative=text.startsWith('-'), [whole,fraction='']=(negative?text.slice(1):text).split('.'); const cents=BigInt(whole)*100n+BigInt((fraction+'00').slice(0,2)); return negative?-cents:cents; };
    const speciesReport = [...speciesMap.values()].sort((a,b) => { const key = query.sort === 'gross' ? 'gross' : query.sort === 'quantity' ? 'quantity' : null; const left = key && units(a[key]), right = key && units(b[key]); const comparison = key ? (left < right ? -1 : left > right ? 1 : 0) : a.species.localeCompare(b.species); return (order === 'asc' ? comparison : -comparison) || a.species.localeCompare(b.species); });
    const activity = (await c.query(`${events} SELECT COUNT(*)::int AS event_count,COUNT(*) FILTER (WHERE NOT reliable)::int AS inconsistent,COALESCE(SUM(amount) FILTER (WHERE event_type='payment'),0) AS receipts,COALESCE(SUM(amount) FILTER (WHERE event_type<>'payment'),0) AS adjustments,COALESCE(SUM(amount),0) AS net FROM activity_events`, activityParams)).rows[0];
    if (exportRows && query.type === 'collections' && activity.event_count > limit) bad('Report exceeds the supported limit. Narrow the date range or filters.');
    const activityRows = (await c.query(`${events} SELECT * FROM activity_events ORDER BY recorded_at ${order.toUpperCase()},id LIMIT $7 OFFSET $8`, [...activityParams,limit,(page-1)*limit])).rows;
    const activityByMethod = (await c.query(`${events} SELECT method,COALESCE(SUM(amount) FILTER (WHERE event_type='payment'),0) AS receipts,COALESCE(SUM(amount) FILTER (WHERE event_type<>'payment'),0) AS adjustments,COALESCE(SUM(amount),0) AS net FROM activity_events GROUP BY method ORDER BY method`, activityParams)).rows;
    const activityTrend = (await c.query(`${events} SELECT to_char(recorded_at AT TIME ZONE 'Asia/Colombo','${bucket}') AS date,COALESCE(SUM(amount) FILTER (WHERE event_type='payment'),0) AS receipts,COALESCE(SUM(amount) FILTER (WHERE event_type<>'payment'),0) AS adjustments,COALESCE(SUM(amount),0) AS net FROM activity_events GROUP BY 1 ORDER BY 1`, activityParams)).rows;
    const step = bounds.period === 'daily' ? 3600000 : 86400000;
    const salesByDate = new Map(trend.map(row => [row.date,row])), activityByDate = new Map(activityTrend.map(row => [row.date,row]));
    const salesBuckets = [], collectionBuckets = [];
    for (let time = Date.parse(bounds.start) + 19800000; time < Date.parse(bounds.end) + 19800000; time += step) {
      const iso = new Date(time).toISOString(); const date = bounds.period === 'daily' ? `${iso.slice(0,10)} ${iso.slice(11,13)}:00` : iso.slice(0,10);
      salesBuckets.push(salesByDate.get(date) || { date, gross:'0.00', commission:'0.00', seller_net:'0.00', quantity:'0.00', auction_count:0 });
      collectionBuckets.push(activityByDate.get(date) || { date, receipts:'0.00', adjustments:'0.00', net:'0.00' });
    }
    const { rows: [time] } = await c.query('SELECT NOW() AS evaluated_at');
    return { type:'financial',scope:'harbor',...bounds,evaluated_at:time.evaluated_at,summary,activity,activity_by_method:activityByMethod,activity_trend:collectionBuckets,activity_rows:activityRows,activity_pagination:{page,limit,total:activity.event_count},rows,species:speciesRows,species_report:speciesReport,recorded_catch:recordedCatch,sellers,trend:salesBuckets,pagination:{page,limit,total:summary.auction_count} };
  });
}
