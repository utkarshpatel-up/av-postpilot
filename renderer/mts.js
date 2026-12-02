/* global pilot, $, esc, toast, save, settings */
// MTS Stitch page: joins AVCHD recordings the camera split into several clips.
let mts = { running: false, items: [], counts: {} };
let mtsScan = null;   // last scan, shown until a run starts
const MTS_STATE = { waiting: 'Waiting', running: 'Stitching', done: 'Done', failed: 'Failed', skipped: 'Skipped' };
const gb = (n) => `${(n / 1024 ** 3).toFixed(2)} GB`;

function mtsRenderForm() {
  const m = settings.mtsStitch;
  for (const [k, id] of [['cardDir', 'mts-card'], ['outDir', 'mts-out']]) if (document.activeElement !== $(id)) $(id).value = m[k] || '';
  $('mts-singles').checked = Boolean(m.includeSingles);
  mtsRender();
}
const mtsSave = (mutate) => save((s) => mutate(s.mtsStitch)).then(() => { mtsScan = null; mtsRenderForm(); });

function mtsRow(g) {
  const clips = g.clips.length > 1 ? `${g.clips[0].name} … ${g.clips[g.clips.length - 1].name} (${g.clips.length} clips)` : g.clips[0].name;
  let st = '';
  if (g.state === 'running') st = `<span class="bar"><i style="width:${g.pct || 0}%"></i></span><span class="small">${g.pct || 0}%</span>`;
  else if (g.state) st = `<span class="state ${g.state === 'skipped' ? '' : g.state}">${MTS_STATE[g.state]}</span>`;
  else st = `<span class="muted small">${g.willStitch ? (g.clips.length > 1 ? 'Will stitch' : 'Will copy') : 'Single clip: left as is'}</span>`;
  const err = g.error ? `<div class="err">${esc(g.error)}</div>` : '';
  const out = g.outPath ? `<div class="muted small">→ ${esc(g.outPath)}</div>` : '';
  return `<div class="hb-item"><span class="hb-kind">${g.clips.length > 1 ? 'Join' : 'Single'}</span>
    <div class="m">${esc(g.outName)} <span class="muted small">· ${gb(g.size)}</span><div class="muted small">${esc(clips)}</div>${out}${err}</div><span>${st}</span></div>`;
}

function mtsRender() {
  const showRun = mts.running || (!mtsScan && mts.items.length);
  const items = showRun ? mts.items : mtsScan?.groups || [];
  $('mts-list-label').textContent = showRun ? (mts.running ? 'Stitching' : 'Last run') : mtsScan ? 'On the card' : 'Recordings';
  $('mts-items').innerHTML = items.length ? items.map(mtsRow).join('')
    : `<div class="empty">${mtsScan ? 'No .MTS clips in the STREAM folder.' : 'Click "Scan card" to see the recordings on the card.'}</div>`;
  if (showRun) {
    const c = mts.counts;
    $('mts-summary').textContent = `${c.done} done · ${c.failed} failed${mts.running ? ` · ${c.waiting} waiting` : ''}${mts.error ? ` · ${mts.error}` : ''}`;
  } else if (mtsScan) {
    const joins = mtsScan.groups.filter((g) => g.clips.length > 1).length;
    $('mts-summary').textContent = `${mtsScan.clipCount} clips · ${mtsScan.groups.length} recordings · ${joins} split into several clips`;
  } else $('mts-summary').textContent = '';
  $('mts-how').textContent = mtsScan ? (mtsScan.usedPlaylist
    ? `Grouped from the camera's playlist (${mtsScan.stream}).`
    : `No playlist on the card: clips were grouped by size (a clip of 1.9 GB or more followed by the next number within 2 hours). Check the list before stitching. (${mtsScan.stream})`) : '';
  const cur = mts.running && mts.items.find((i) => i.state === 'running');
  $('mts-progress').classList.toggle('hidden', !mts.running);
  if (mts.running) {
    const work = mts.items.filter((i) => i.state !== 'skipped' || i.error);
    const done = work.filter((i) => ['done', 'failed', 'skipped'].includes(i.state)).length + (cur ? (cur.pct || 0) / 100 : 0);
    $('mts-bar').style.width = `${work.length ? (done / work.length) * 100 : 0}%`;
    $('mts-current').textContent = cur ? `${cur.outName} · ${cur.pct || 0}%` : 'Working…';
  }
  $('mts-start').disabled = mts.running;
  $('mts-scan').disabled = mts.running;
  $('mts-cancel').disabled = !mts.running;
  document.querySelectorAll('#page-mts input, [data-mts-browse]').forEach((el) => { el.disabled = mts.running; });
  const badge = $('nav-mts-badge');
  badge.classList.toggle('hidden', !mts.running);
  badge.textContent = mts.running ? `${mts.counts.done + mts.counts.failed}/${mts.items.filter((i) => i.state !== 'skipped').length}` : '';
}

$('mts-card').addEventListener('change', (e) => mtsSave((m) => { m.cardDir = e.target.value.trim(); }));
$('mts-out').addEventListener('change', (e) => mtsSave((m) => { m.outDir = e.target.value.trim(); }));
$('mts-singles').addEventListener('change', (e) => mtsSave((m) => { m.includeSingles = e.target.checked; }));
document.querySelectorAll('[data-mts-browse]').forEach((b) => b.addEventListener('click', async () => {
  const k = b.dataset.mtsBrowse;
  const p = await pilot.pickFolder(settings.mtsStitch[k] || settings.mtsStitch.cardDir);
  if (p) mtsSave((m) => { m[k] = p; });
}));
$('mts-scan').addEventListener('click', async () => {
  $('mts-scan').disabled = true;
  const r = await pilot.mts('scan');
  $('mts-scan').disabled = mts.running;
  if (!r.ok) return toast(r.error, true);
  mtsScan = r;
  mts.items = [];
  mtsRender();
});
$('mts-start').addEventListener('click', async () => {
  const r = await pilot.mts('start');
  if (!r.ok) toast(r.error, true);
});
$('mts-cancel').addEventListener('click', () => pilot.mts('cancel'));

pilot.onMts((m) => { mts = m; if (m.running) mtsScan = null; mtsRender(); });
pilot.mts('summary').then((r) => { if (r.ok) { mts = r; if (settings) mtsRender(); } });
