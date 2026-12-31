import assert from 'node:assert/strict';
import {readFileSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {PRICE_BASES, summary, stages, rebounds, stageAverages, since2015} from './site/src/data.js';

const read = file => JSON.parse(readFileSync(file));
const save = (file, obj) => writeFileSync(file, JSON.stringify(obj));
const batch = read('quotes.json');
process.chdir('site');
const manifest = read('data/manifest.json'), coverage = read('data/coverage.json');
const audit = read('data/validation.json'), deployment = read('deployment.json');
const ids = read('data/catalog.json').map(a=>a.id).sort();
assert.equal(new Set(ids).size,55);
for (const keys of [Object.keys(manifest.assets), Object.keys(batch.assets),
    coverage.assets.map(a=>a.id), audit.assets.map(a=>a.asset)])
  assert.deepEqual(keys.sort(),ids);
const changed = Object.values(batch.assets).some(a=>a.points.length);
const now = changed ? new Date().toISOString() : manifest.generated_at;
const start = Object.values(manifest.assets).map(m=>m.last).sort()[0];
let total = 0, added = 0, summaries = 0, intervals = 0;
for (const id of ids) {
  const file = 'data/history/'+id+'.json';
  const history = read(file), meta = manifest.assets[id], old = history.points;
  const {points: extra, url, through} = batch.assets[id];
  assert(through <= batch.end && extra.every(p=>p.date<=through),id);
  assert.equal(history.asset_id,id);
  assert.equal(old.length,meta.count);
  assert.equal(old[0].date,meta.first);
  assert.equal(old.at(-1).date,meta.last);
  if (id==='gold' || id==='silver')
    assert.equal(meta.first,id==='gold'?'1968-04-01':'1968-01-02');
  const points = old.concat(extra);
  const index = new Map();
  for (const [i,p] of points.entries()) {
    assert.equal(new Date(p.date).toISOString().slice(0,10),p.date);
    assert(p.date > (points[i-1]?.date ?? '') && p.date <= batch.end, id+' '+p.date);
    assert(Number.isFinite(p.value));
    index.set(p.date,i);
    if(i < old.length) continue;
    assert(p.value > 0 || id==='wti');
    if(id==='china-internet50' && p.high===null && p.low===null && p.open===null) {
      meta.ohlc_missing_count++;
      continue;
    }
    assert([p.open,p.low,p.high].every(Number.isFinite));
    assert(p.low<=p.value && p.value<=p.high, id+' '+JSON.stringify(p));
  }
  if(extra.length) {
    meta.source.url=url;
    meta.source_segments.push({...meta.source,first:extra[0].date,last:points.at(-1).date});
    Object.assign(meta,{last:points.at(-1).date,count:points.length,updated_at:now,
      requested_start:extra[0].date,requested_end:through});
  }
  for(const basis of PRICE_BASES) {
    for(const mode of ['all','2015']) {
      const s = summary(points,mode,basis);
      if (s===null) {
        assert.equal(meta.summaries_by_basis[basis][mode],null);
        summaries++;
        continue;
      }
      assert(s && s.latest.date===meta.last && s.latest.value===points.at(-1).value,id+' '+basis);
      const window = mode==='all'?points:since2015(points,basis).points;
      const down = stages(window,.15,.2,basis), up = rebounds(window,.15,.2,basis);
      for(const move of [s.mdd,...down,...up].filter(Boolean)) {
        const days = Math.abs(index.get(move.peak.date)-index.get(move.trough.date));
        assert.equal(move.days,days);
        intervals++;
      }
      s.stageStats={decline:stageAverages(down,'drawdown'),rebound:stageAverages(up,'gain')};
      meta.summaries_by_basis[basis][mode]=s;
      summaries++;
    }
  }
  meta.summaries=meta.summaries_by_basis.close;
  Object.assign(coverage.assets.find(a=>a.id===id),{last:meta.last,count:meta.count});
  Object.assign(audit.assets.find(a=>a.asset===id),{daily_rows:meta.count,
    intraday_excluded:meta.summaries_by_basis.intraday.all.excludedOhlcCount});
  save(file,{...history,points,metadata:meta});
  assert.deepEqual(read(file).points.slice(0,old.length),old);
  total+=points.length;
  added+=extra.length;
}
assert.equal(total,coverage.daily_records+added);
assert.equal(summaries,440);
console.log({total,added,summaries,intervals});
Object.assign(coverage,{generated_at:now,daily_records:total});
if (changed) Object.assign(manifest,{generated_at:now,requested_start:start,requested_end:batch.end});
Object.assign(manifest.validation,{checked_at:now,latest_cross_checks:[],
  summary:'已校验55个标的的历史保留、日期、统计摘要及交易日数。新增行情未作独立来源复核。'});
audit.checked_at=now;
if(audit.latest_cross_checks.length) audit.previous_cross_checks=audit.latest_cross_checks;
audit.latest_cross_checks=[];
Object.assign(audit.duration_check,{summary_count:summaries,interval_count:intervals});
save('data/coverage.json',coverage);
save('data/manifest.json',manifest);
save('data/validation.json',audit);
const header=readFileSync('data/coverage.csv','utf8').split(/\r?\n/)[0];
const rows=coverage.assets.map(a=>[a.name,a.code,a.unit,a.status,a.first,a.last,a.count,
  a.provider,a.reference_start,a.early_gap?'是':'否'].join(','));
writeFileSync('data/coverage.csv',[header,...rows,''].join('\r\n'));
deployment.daily_records=total;
for(const entry of deployment.files) {
  const bytes=readFileSync(entry.path);
  const hash=createHash('sha256').update(bytes).digest('hex');
  if(!/^data\/(history\/|manifest\.|coverage\.|validation\.)/.test(entry.path))
    assert.equal(hash,entry.sha256,entry.path);
  Object.assign(entry,{bytes:bytes.length,sha256:hash});
}
writeFileSync('deployment.json',JSON.stringify(deployment,null,2)+'\n');
