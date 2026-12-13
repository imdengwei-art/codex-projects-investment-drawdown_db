// Rows come from the 150-unit plan's adjustment dates, not individual executions.
// Match a date against the raw daily series before grouping into plotted periods.
export function groupSignals(plan, { assetId, scope, buy, sell, start, end, raw, points }) {
  const days = new Map(raw.map((p) => [p.date, p]));
  const groups = new Map();
  const rows = [];
  let index = 0,
    missing = 0;
  for (const order of plan.orders) {
    if (order.date < start || order.date > end) continue;
    if (order.side === 'buy' ? !buy : !sell) continue;
    const fund = plan.funds[order.code];
    if (scope === 'matched' && fund.asset !== assetId) continue;
    const day = days.get(order.date);
    const row = { ...order, name: fund.name, day };
    rows.push(row);
    if (!day) {
      missing++;
      continue;
    }
    // Both orders and period closing dates are sorted in ascending order.
    while (points[index].date < order.date) index++;
    const point = points[index];
    if (!groups.has(point.date)) groups.set(point.date, { point, rows: [] });
    groups.get(point.date).rows.push(row);
  }
  return { groups, rows, missing };
}

export function signalDots(groups, x, y) {
  if (!groups.size) return '';
  let svg =
    '<defs><linearGradient id="both-sides"><stop offset="50%" stop-color="var(--buy)"/><stop offset="50%" stop-color="var(--sell)"/></linearGradient></defs>';
  for (const { point, rows } of groups.values()) {
    const purchases = rows.filter((row) => row.side === 'buy').length;
    const sales = rows.length - purchases;
    const side = purchases && sales ? 'both' : purchases ? 'buy' : 'sell';
    svg += `<circle class="signal-dot ${side}" data-date="${point.date}" cx="${x(point)}" cy="${y(point)}" r="5" aria-label="${point.date} 买入 ${purchases} 笔，卖出 ${sales} 笔"/>`;
  }
  return svg;
}
