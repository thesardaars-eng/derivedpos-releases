// Runs on a Windows machine: install an old version, add shop records, upgrade silently,
// and check the new version starts with every record still there.
// MODE=running leaves the old app open while the new installer runs.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const [oldSetup, newSetup, newVersion] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const step = (m) => console.log('step ' + new Date().toISOString().slice(11, 19) + ' ' + m);
// If anything hangs, say what is running and stop instead of waiting for ever.
const limit = async (name, promise, ms = 240000) => {
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('timed out: ' + name)), ms); });
  try {
    return await Promise.race([promise, late]);
  } catch (e) {
    console.log('FAIL ' + e.message);
    console.log(execFileSync('powershell', ['-ExecutionPolicy', 'Bypass', '-File', 'windows-look.ps1']).toString());
    process.exit(1);
  } finally {
    clearTimeout(timer);
  }
};
const run = (file, args) => new Promise((ok, no) => spawn(file, args, { stdio: 'inherit' }).on('error', no).on('exit', (c) => (c ? no(new Error('installer exit ' + c)) : ok())));
// SCOPE=allusers: the old version was installed for everyone on the computer.
// HISTORY=failed: a newer installer already got stuck and was closed (BLOCKED_SETUP).
// HISTORY=damaged: an earlier attempt left the old program half removed.
const roots = [path.join(process.env.LOCALAPPDATA, 'Programs'), process.env.ProgramFiles];
const appExe = () => roots.flatMap((r) => ['derivedpos', 'DerivedPOS'].map((d) => path.join(r, d, 'DerivedPOS.exe'))).find((p) => fs.existsSync(p));
const everyone = process.env.SCOPE === 'allusers' ? ['/allusers'] : [];
let port = 9222;

async function open() {
  const p = port++;
  const app = spawn(appExe(), [`--remote-debugging-port=${p}`], { stdio: 'ignore' });
  await sleep(20000);
  let br;
  for (let i = 0; i < 60; i++) { try { br = await chromium.connectOverCDP(`http://127.0.0.1:${p}`); break; } catch { await sleep(1000); } }
  const page = br.contexts()[0].pages().find((x) => /index\.html|^http:\/\/127\.0\.0\.1:\d+\/$/.test(x.url()));
  if (!page) throw new Error('app window not found: ' + br.contexts()[0].pages().map((x) => x.url()).join(' '));
  return { page, close: async () => { await br.close().catch(() => {}); app.kill(); await sleep(5000); } };
}

const SEED = async () => {
  const done = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  const db = await done(indexedDB.open('dairypos'));
  const put = (s, v) => done(db.transaction(s, 'readwrite').objectStore(s).put(v));
  const prods = await done(db.transaction('products').objectStore('products').getAll());
  await put('products', { ...prods[0], price_per_unit: 12345 });
  await put('customers', { id: 'c1', name: 'Ali علی', phone: '0300', balance_paisa: 5000, created_at: new Date().toISOString() });
  await put('payments', { id: 'p1', customer_id: 'c1', amount_paisa: 2500, created_at: new Date().toISOString() });
  await put('settings', { key: 'shop_name', value: 'Upgrade Test Shop' });
  for (let i = 1; i <= 300; i++) {
    const p = prods[i % prods.length];
    await put('sales', { id: 's' + i, receipt_no: 'R-' + i, created_at: new Date(Date.now() - i * 3600000).toISOString(), status: 'completed', total_paisa: i * 100, synced: false });
    await put('sale_items', { id: 'i' + i, sale_id: 's' + i, product_id: p.id, product_name_ur: p.name_ur, qty: 2, unit_price: p.price_per_unit });
  }
  db.close();
  return prods[0].id;
};
const READ = async () => {
  const done = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  const db = await done(indexedDB.open('dairypos'));
  const out = {};
  for (const s of ['products', 'customers', 'payments', 'sales', 'sale_items']) out[s] = (await done(db.transaction(s).objectStore(s).getAll())).sort((a, b) => String(a.id).localeCompare(String(b.id)));
  out.shop = (await done(db.transaction('settings').objectStore('settings').get('shop_name')))?.value;
  db.close();
  return out;
};

for (let attempt = 1; ; attempt++) {
  try { execFileSync(oldSetup, ['/S', ...everyone], { stdio: 'inherit', timeout: 240000 }); break; }
  catch (e) { console.log(`old installer attempt ${attempt}: ${e.message}`); if (attempt === 3) throw e; await sleep(10000); }
}
await sleep(8000);
check(!!appExe(), 'old version installed');
console.log('installed in: ' + path.dirname(appExe()));
let x = await open();
console.log('old app address:', x.page.url().slice(0, 40));
const fromFile = x.page.url().startsWith('file:');
step('adding records');
const firstId = await limit('adding records', x.page.evaluate(SEED));
step('reading records');
const before = await limit('reading records', x.page.evaluate(READ));
await sleep(3000);
if (process.env.MODE !== 'running') { step('closing old app'); await limit('closing old app', x.close()); }
if (process.env.HISTORY === 'failed') {
  step('an earlier upgrade attempt, closed while stuck');
  const blocked = spawn(process.env.BLOCKED_SETUP, ['/S'], { stdio: 'ignore' });
  await sleep(90000);
  console.log('note: earlier attempt ' + (blocked.exitCode === null ? 'was still stuck, closing it' : 'ended with code ' + blocked.exitCode));
  try { execFileSync('taskkill', ['/PID', String(blocked.pid), '/F', '/T']); } catch { /* already gone */ }
  await sleep(5000);
}
if (process.env.HISTORY === 'damaged') {
  step('damaging the old program files');
  const dir = path.dirname(appExe());
  fs.rmSync(path.join(dir, 'resources'), { recursive: true, force: true });
  fs.rmSync(path.join(dir, 'DerivedPOS.exe'), { force: true });
}
step('running new installer');

if (process.env.MODE === 'clicked') {
  execFileSync('powershell', ['-ExecutionPolicy', 'Bypass', '-File', 'windows-click.ps1', newSetup], { stdio: 'inherit', timeout: 300000 });
  await sleep(10000);
  // The last page starts the app; close it so the test can open it itself.
  try { execFileSync('taskkill', ['/IM', 'DerivedPOS.exe', '/F', '/T']); check(true, 'app opened by itself after installing'); } catch { console.log('note: app was not started by the installer'); }
} else await limit('new installer', run(newSetup, ['--updated', '/S', ...everyone]));
step('new installer finished');
await sleep(15000);
if (process.env.MODE === 'running') {
  const running = execFileSync('tasklist', ['/FI', 'IMAGENAME eq DerivedPOS.exe']).toString();
  check(!running.includes('DerivedPOS.exe'), 'installer closed the old app');
}

for (const round of [1, 2]) {
  step('starting new app ' + round);
  x = await limit('starting new app', open());
  const version = await x.page.evaluate(() => window.derivedDesktop.getVersion());
  check(version === newVersion, `start ${round}: version ${version}`);
  const after = await limit('reading upgraded records', x.page.evaluate(READ));
  check(after.sales.length === 300 && after.sale_items.length === 300, `start ${round}: sales ${after.sales.length}, lines ${after.sale_items.length}`);
  for (const s of ['sales', 'sale_items', 'customers', 'payments']) check(JSON.stringify(after[s]) === JSON.stringify(before[s]), `start ${round}: ${s} identical`);
  check(after.products.length === before.products.length && after.products.find((p) => p.id === firstId).price_per_unit === 12345, `start ${round}: products and changed price kept`);
  check(after.shop === 'Upgrade Test Shop', `start ${round}: shop name kept`);
  const text = await x.page.evaluate(() => document.body.innerText);
  check(/license|Sign in|company/i.test(text), `start ${round}: app screen is showing`);
  await x.close();
}
if (fromFile) {
  const dir = path.join(process.env.USERPROFILE, 'DerivedPOS Backups');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.startsWith('DerivedPOS_before_upgrade')) : [];
  check(files.length === 1 && JSON.parse(fs.readFileSync(path.join(dir, files[0]), 'utf8')).sales.length === 300, `safety copy saved once (${files.length})`);
}
