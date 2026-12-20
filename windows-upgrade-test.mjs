// Runs on a Windows machine: install the old version, add a sale, upgrade silently the same
// way "Update now" does, and check the new version starts with the sale still there.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const [oldSetup, newSetup, newVersion] = process.argv.slice(2);
const exe = path.join(process.env.LOCALAPPDATA, 'Programs', 'derivedpos', 'DerivedPOS.exe');
const exeAlt = path.join(process.env.LOCALAPPDATA, 'Programs', 'DerivedPOS', 'DerivedPOS.exe');
const appExe = () => (fs.existsSync(exe) ? exe : exeAlt);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };

async function open() {
  const app = spawn(appExe(), ['--remote-debugging-port=9222'], { stdio: 'ignore' });
  let br;
  for (let i = 0; i < 60; i++) { try { br = await chromium.connectOverCDP('http://127.0.0.1:9222'); break; } catch { await sleep(1000); } }
  const page = br.contexts()[0].pages()[0];
  await sleep(8000);
  return { page, close: async () => { await br.close().catch(() => {}); app.kill(); await sleep(4000); } };
}
const withDb = (page, fn) => page.evaluate(fn);

execFileSync(oldSetup, ['/S'], { stdio: 'inherit' });
await sleep(5000);
check(fs.existsSync(appExe()), 'old version installed');
let x = await open();
await withDb(x.page, () => new Promise((res) => { const q = indexedDB.open('dairypos'); q.onsuccess = () => { const tx = q.result.transaction('sales', 'readwrite'); tx.objectStore('sales').put({ id: 'upgrade-test', receipt_no: 'T-1', created_at: new Date().toISOString(), total_paisa: 100 }); tx.oncomplete = () => res(); }; }));
await x.close();

execFileSync(newSetup, ['--updated', '/S'], { stdio: 'inherit' });
await sleep(8000);
x = await open();
const r = await x.page.evaluate(async () => ({
  version: await window.derivedDesktop.getVersion(),
  sale: await new Promise((res) => { const q = indexedDB.open('dairypos'); q.onsuccess = () => { const g = q.result.transaction('sales').objectStore('sales').get('upgrade-test'); g.onsuccess = () => res(!!g.result); }; }),
  printers: (await window.derivedDesktop.printResolve({ fresh: true })).printers.map((p) => p.name),
  deviceId: await window.derivedDesktop.deviceId(),
}));
check(r.version === newVersion, `new version is running: ${r.version}`);
check(r.sale, 'sale from the old version is still there');
check(/^[0-9a-f-]{36}$/.test(r.deviceId), 'Windows computer ID can be read');
check(Array.isArray(r.printers), `printer list works on Windows: ${r.printers.join(', ') || 'none'}`);
await x.close();
