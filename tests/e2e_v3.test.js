// Back navigation, age range at triage, deleting an entry, offline sign-in and erasing all records,
// on a running server (demo accounts, any data):
//   BASE_URL=http://localhost:8080 DEMO_PASSWORD=... node tests/e2e_v3.test.js
// Erases every record on that server at the end: never run it against a server whose records matter.
const { chromium, devices } = require('playwright');
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');

const BASE = (process.env.BASE_URL || 'http://localhost:8080').replace(/\/$/, ''), API = BASE + '/api/v1';
const PW = process.env.DEMO_PASSWORD; if (!PW) { console.error('Set DEMO_PASSWORD.'); process.exit(1); }
const TAG = Date.now().toString(36).toUpperCase();
const call = async (m, p, b, t) => { const r = await fetch(API + p, { method: m, headers: Object.assign({ 'content-type': 'application/json' }, t ? { authorization: 'Bearer ' + t } : {}), body: b ? JSON.stringify(b) : undefined }); return { s: r.status, b: await r.json().catch(() => ({})) }; };
const token = async (u) => (await call('POST', '/auth/login', { username: u, password: PW })).b.token;
let n = 0; const ok = (m) => { n++; console.log('ok -', m); };

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const signIn = async (p, who) => {
    await p.waitForSelector('#loginform');
    await p.fill('#login-user', who); await p.fill('#login-pass', PW); await p.click('#loginform button[type=submit]');
  };
  const open = async (who, opts) => {
    const c = await browser.newContext(Object.assign({ viewport: { width: 1280, height: 900 } }, opts || {})); const p = await c.newPage();
    p.on('pageerror', (e) => errors.push(who + ': ' + e.message));
    await p.goto(BASE + '/'); await signIn(p, who);
    await p.waitForFunction(() => !!BDBV.server.lastSync(), null, { timeout: 30000 });
    return p;
  };
  const triage = async (p, last, red) => {
    await p.click('[data-tab="triage"]');
    await p.fill('[name=last]', last); await p.fill('[name=first]', 'Test'); await p.selectOption('[name=age]', '30-39'); await p.selectOption('[name=sex]', 'F');
    await p.selectOption('[name=g_village]', 'Z-aru-A1-V1'); await p.check('[name=onset_unk]');
    await p.click('[data-item=fever] .o-yes span'); if (red) await p.click('[data-item=contact_case] .o-yes span');
    await p.click('#tf button[type=submit]'); await p.waitForSelector('.result');
    return p.evaluate(() => BDBVApp.state.lastId);
  };

  // 1. Back: the browser / phone Back button returns to the previous screen, never to sign-in
  const nurse = await open('nurse.aru');
  const tab0 = await nurse.evaluate(() => BDBV.st.tab);
  await nurse.click('[data-tab="triage"]'); await nurse.click('[data-tab="patients"]');
  assert.ok(await nurse.isVisible('#navback'), 'Back button shown');
  await nurse.goBack(); await nurse.waitForFunction(() => BDBV.st.tab === 'triage');
  await nurse.click('#navback'); await nurse.waitForFunction((t) => BDBV.st.tab === t, tab0);
  assert.strictEqual(await nurse.$('#navback'), null, 'no Back on the first screen');
  await nurse.goBack(); await nurse.waitForTimeout(400);
  // From the first screen Back leaves the system (like any site); it never shows the sign-in screen again.
  if (nurse.url().indexOf(BASE) === 0) assert.notStrictEqual(await nurse.evaluate(() => window.BDBV && BDBV.st.tab), 'login', 'Back never returns to the sign-in screen');
  ok('Back (phone or browser button, or the Back button in the menu) returns to the previous screen, never to sign-in');

  // 2. Triage asks for an age range, not a date of birth
  await nurse.goto(BASE + '/'); await nurse.waitForFunction(() => !!BDBV.st.auth);
  await nurse.click('[data-tab="triage"]');
  assert.strictEqual(await nurse.$('[name=dob]'), null, 'no date of birth');
  const ranges = await nurse.$$eval('select[name=age] option', (o) => o.map((x) => x.value).filter(Boolean));
  assert.deepStrictEqual(ranges, ['0-9', '10-19', '20-29', '30-39', '40-49', '50-59', '60-69', '70+']);
  const caseId = await triage(nurse, 'DEL' + TAG, true);
  const rec = await nurse.evaluate((id) => BDBVApp.db().assessments.find((a) => a.id === id).person, caseId);
  assert.ok(rec.age_group === '30-39' && rec.age === undefined && rec.dob === undefined, JSON.stringify(rec));
  ok('triage records an age range (no date of birth, no exact age)');

  // 3. Deleting an entry: the author deletes; it disappears for everyone; linked entries go with it
  await nurse.waitForFunction((id) => (BDBVApp.db().assessments.find((a) => a.id === id) || {}).synced === true, caseId, { timeout: 15000 });
  const surv = await open('surveillance');
  await surv.waitForFunction((id) => BDBVApp.db().queue.some((q) => q.source_ref === id), caseId, { timeout: 15000 });
  assert.strictEqual(await surv.evaluate((id) => BDBV.canRemove('assessments', BDBVApp.db().assessments.find((a) => a.id === id)), caseId), false, 'surveillance cannot delete a nurse\'s assessment');
  const reco = await token('reco.aru');
  const refused = (await call('POST', '/sync', { since: new Date().toISOString(), changes: { assessments: [{ id: caseId, removed: { reason: 'not mine to delete' } }] } }, reco)).b;
  assert.ok(refused.rejected.some((r) => r.id === caseId && r.reason === 'forbidden'), JSON.stringify(refused.rejected));
  await nurse.evaluate(() => BDBV.serverSync()); await nurse.waitForTimeout(1500);
  await nurse.evaluate((id) => { BDBVApp.state.lastId = id; BDBV.go('result'); }, caseId);
  await nurse.click('[data-del^="assessments:"]');
  await nurse.waitForSelector('#delwhy');
  await nurse.click('#delyes'); assert.ok(await nurse.isVisible('#delmsg'), 'a reason is required');
  await nurse.click('[data-delq="2"]'); await nurse.click('#delyes');
  await nurse.waitForFunction((id) => !BDBVApp.db().assessments.some((a) => a.id === id) && !(BDBVApp.db().outbox || []).length, caseId, { timeout: 15000 });
  const tomb = (await call('GET', '/records/assessments/' + caseId, null, await token('nurse.aru'))).b;
  assert.ok(tomb.removed && tomb.removed.by === 'nurse.aru' && /test/i.test(tomb.removed.reason) && !tomb.person, JSON.stringify(tomb));
  await surv.evaluate(() => BDBV.serverSync());
  await surv.waitForFunction((id) => !BDBVApp.db().queue.some((q) => q.source_ref === id) && !BDBVApp.db().assessments.some((a) => a.id === id), caseId, { timeout: 15000 });
  ok('author deletes an assessment with a reason; the server keeps who, when and why; its alert and verification line disappear for surveillance; others cannot delete it');

  // Surveillance deletes a duplicate alert from the actions menu
  const id2 = await triage(nurse, 'DUP' + TAG, true);
  await nurse.waitForFunction((id) => (BDBVApp.db().assessments.find((a) => a.id === id) || {}).synced === true, id2, { timeout: 15000 });
  await surv.evaluate(() => BDBV.serverSync());
  await surv.waitForFunction((id) => BDBVApp.db().queue.some((q) => q.source_ref === id), id2, { timeout: 15000 });
  const qid = await surv.evaluate((id) => BDBVApp.db().queue.find((q) => q.source_ref === id).id, id2);
  await surv.click('[data-tab="verify"]'); await surv.selectOption('#qf-b', 'all');
  await surv.click('[data-qmenu="' + qid + '"]'); await surv.click('#qpop [data-qact="delete"]');
  await surv.click('[data-delq="0"]'); await surv.click('#delyes');
  await surv.waitForFunction((q) => !BDBVApp.db().queue.some((x) => x.id === q) && !(BDBVApp.db().outbox || []).length, qid, { timeout: 15000 });
  assert.ok(await nurse.evaluate((id) => BDBVApp.db().assessments.some((a) => a.id === id), id2), 'the assessment itself stays');
  ok('surveillance deletes a duplicate alert from the actions menu; the assessment stays');

  // 4. Offline sign-in: an account used on this phone signs in without a network
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bdbv-phone-'));
  const phoneCtx = await chromium.launchPersistentContext(dir, devices['Pixel 7']);
  const phone = phoneCtx.pages()[0] || await phoneCtx.newPage();
  phone.on('pageerror', (e) => errors.push('phone: ' + e.message));
  await phone.goto(BASE + '/'); await phone.evaluate(() => navigator.serviceWorker.ready);
  await signIn(phone, 'nurse.aru'); await phone.waitForFunction(() => !!BDBV.server.lastSync(), null, { timeout: 30000 });
  await phone.waitForFunction(() => !!localStorage.getItem('bdbv_offline_account:nurse.aru'));
  assert.ok(!/Demo-Pass/.test(await phone.evaluate(() => JSON.stringify(localStorage))), 'the password itself is never stored');
  await phone.evaluate(() => BDBV.serverLogout(true)); await phone.waitForSelector('#loginform');
  await phoneCtx.setOffline(true);
  await phone.reload(); await phone.waitForSelector('#loginform');
  assert.match(await phone.textContent('.signin-main'), /No network/);
  await phone.fill('#login-user', 'clinician.aru'); await phone.fill('#login-pass', PW); await phone.click('#loginform button[type=submit]');
  await phone.waitForSelector('#authmsg .flag'); assert.match(await phone.textContent('#authmsg'), /already used on this phone/);
  await phone.fill('#login-user', 'nurse.aru'); await phone.fill('#login-pass', 'wrong-password-1'); await phone.click('#loginform button[type=submit]');
  await phone.waitForFunction(() => /Wrong username or password/.test(document.querySelector('#authmsg').textContent));
  await signIn(phone, 'nurse.aru'); await phone.waitForFunction(() => !!BDBV.st.auth && BDBV.server.offline());
  const offId = await triage(phone, 'OFF' + TAG, false);
  assert.strictEqual(await phone.evaluate((id) => BDBVApp.db().assessments.find((a) => a.id === id).synced, offId), false);
  ok('no network: an account already used on this phone signs in offline (others are told why not; a wrong password is refused); entries wait on the phone');
  await phoneCtx.setOffline(false);
  await phone.waitForFunction((id) => !BDBV.server.offline() && (BDBVApp.db().assessments.find((a) => a.id === id) || {}).synced === true, offId, { timeout: 60000 });
  ok('network back: the session is renewed with the server by itself and the entries are sent');

  // 5. Erasing all records (system administrator), and every device empties its copy
  const admin = await token('sysadmin');
  assert.strictEqual((await call('POST', '/admin/erase-records', { password: PW }, admin)).s, 400, 'confirmation word required');
  assert.strictEqual((await call('POST', '/admin/erase-records', { password: 'wrong', confirm: 'ERASE' }, admin)).s, 403, 'password required');
  assert.strictEqual((await call('POST', '/admin/erase-records', { password: PW, confirm: 'ERASE' }, await token('surveillance'))).s, 403, 'administrator only');
  const adminPage = await open('sysadmin');
  await adminPage.click('[data-tab="admin"]'); await adminPage.waitForSelector('#erase');
  await adminPage.fill('#erpw', PW); await adminPage.fill('#erconf', 'ERASE'); await adminPage.click('#erase');
  await adminPage.waitForFunction(() => /Erased: /.test((document.querySelector('#ermsg') || {}).textContent || '') || /Erased: /.test((document.getElementById('toast') || document.getElementById('notify') || {}).textContent || ''), null, { timeout: 15000 });
  for (const col of ['assessments', 'queue', 'alerts']) assert.strictEqual((await call('GET', '/records/' + col, null, await token('surveillance'))).b.length, 0, col + ' empty');
  for (const p of [nurse, surv, phone]) {
    await p.evaluate(() => BDBV.serverSync());
    await p.waitForFunction(() => ['assessments', 'queue', 'alerts', 'reports'].every((c) => !(BDBVApp.db()[c] || []).some((x) => x.synced)), null, { timeout: 15000 });
  }
  ok('the system administrator erases all records (password and the word ERASE); every signed-in device empties its copy');

  assert.deepStrictEqual(errors, [], errors.join(' | '));
  ok('no JavaScript errors');
  await phoneCtx.close(); await browser.close();
  console.log('\ne2e v3: ' + n + ' checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
