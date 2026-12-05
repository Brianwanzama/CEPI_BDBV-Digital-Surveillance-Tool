// Information entered with NO network reaches the intended person once the network returns.
// Every sender works offline (the browser's network is cut), then the network comes back; the people
// who should receive it keep their screens open and nobody presses Sync or reloads.
// Accounts are requested and approved the way real users get them.
//   BASE_URL=http://localhost:8080 DEMO_PASSWORD=<sysadmin password> node tests/e2e_offline_flow.test.js
const { chromium, devices } = require('playwright');
const assert = require('assert');

const BASE = (process.env.BASE_URL || 'http://localhost:8080').replace(/\/$/, ''), API = BASE + '/api/v1';
const ADMIN_PW = process.env.DEMO_PASSWORD; if (!ADMIN_PW) { console.error('Set DEMO_PASSWORD (sysadmin password).'); process.exit(1); }
const TAG = Date.now().toString(36), PW = 'Offline-test-' + TAG + '9';
const call = async (m, p, b, t) => { const r = await fetch(API + p, { method: m, headers: Object.assign({ 'content-type': 'application/json' }, t ? { authorization: 'Bearer ' + t } : {}), body: b ? JSON.stringify(b) : undefined }); return { s: r.status, b: await r.json().catch(() => ({})) }; };
let n = 0; const ok = (m) => { n++; console.log('ok -', m); };
const WAIT = 75000; // open screens update every 30 s

(async () => {
  const admin = (await call('POST', '/auth/login', { username: 'sysadmin', password: ADMIN_PW })).b.token;
  assert.ok(admin, 'sysadmin signs in');
  const people = { nurse: ['soignant', { facility: 'Z-aru-A1-F', zone: 'Z-aru' }], clin: ['clinician', { facility: 'Z-aru-A1-F', zone: 'Z-aru' }], surv: ['surveillant', {}], zone: ['zone_officer', { zone: 'Z-aru' }], lab: ['lab', {}], mgr: ['lab_manager', {}], reco: ['reco', { zone: 'Z-aru' }] };
  const U = {};
  for (const k of Object.keys(people)) {
    U[k] = 'off.' + k + '.' + TAG;
    assert.strictEqual((await call('POST', '/auth/signup', { username: U[k], password: PW, name: 'Offline ' + k, contact: '+256 700 000 000', role: people[k][0], workplace: 'offline test' })).s, 201);
    assert.strictEqual((await call('POST', '/admin/users/' + U[k] + '/approve', Object.assign({ role: people[k][0] }, people[k][1]), admin)).s, 200);
  }

  const browser = await chromium.launch();
  const errors = [];
  const ctxs = {};
  const open = async (k, tab, phone) => {
    const c = await browser.newContext(phone ? devices['Pixel 7'] : { viewport: { width: 1280, height: 900 } }); const p = await c.newPage(); ctxs[k] = c;
    p.on('pageerror', (e) => errors.push(k + ': ' + e.message));
    await p.goto(BASE + '/'); await p.waitForSelector('#loginform');
    if (k !== 'public') {
      await p.fill('#login-user', U[k]); await p.fill('#login-pass', PW); await p.click('#loginform button[type=submit]');
      await p.waitForFunction(() => !!BDBV.server.lastSync(), null, { timeout: 30000 });
      await p.evaluate(() => navigator.serviceWorker && navigator.serviceWorker.ready);
      if (tab) await p.click('[data-tab="' + tab + '"]');
    }
    return p;
  };
  const offline = async (k, p) => { await ctxs[k].setOffline(true); await p.waitForFunction(() => BDBV.st.online === false); };
  const online = async (k) => { await ctxs[k].setOffline(false); };
  const unsent = (p, col, id) => p.evaluate(([c, i]) => { const x = BDBVApp.db()[c].find((y) => y.id === i); return !!x && !x.synced; }, [col, id]);

  // Receivers: screens open, nobody touches them
  const clin = await open('clin', 'alerts');
  const surv = await open('surv', 'verify');
  const zone = await open('zone', 'verify');

  // 1. Public reporter with no network (page opened earlier, then reopened offline from the phone's copy)
  const pub = await open('public', null, true);
  await pub.evaluate(() => navigator.serviceWorker.ready); await pub.reload(); await pub.waitForSelector('#go-public');
  await ctxs.public.setOffline(true); await pub.reload(); await pub.waitForSelector('#go-public');
  await pub.click('#go-public');
  await pub.click('input[name=ptype][value=death_unexplained]', { force: true });
  await pub.selectOption('[name=p_zone]', 'Z-aru');
  await pub.fill('[name=pdesc]', 'OFFLINE ' + TAG + ' : deux morts subites dans la même famille');
  await pub.check('[name=panon]'); await pub.click('#pf button[type=submit]');
  await pub.waitForSelector('.card.ok'); assert.match(await pub.textContent('.card.ok'), /kept on this phone/);
  assert.strictEqual(await pub.evaluate(() => BDBV.publicPending()), 1);
  ok('public reporter, no network: the report is kept on the phone and the reporter is told it will be sent');
  await online('public');
  await pub.waitForFunction(() => BDBV.publicPending() === 0, null, { timeout: WAIT });
  await surv.waitForFunction((t) => BDBVApp.db().queue.some((q) => q.source === 'rumour' && (q.description || '').indexOf(t) >= 0), 'OFFLINE ' + TAG, { timeout: WAIT });
  await zone.waitForFunction((t) => BDBVApp.db().queue.some((q) => q.source === 'rumour' && (q.description || '').indexOf(t) >= 0), 'OFFLINE ' + TAG, { timeout: WAIT });
  ok('network back: the public report is sent by itself and reaches the surveillance officer and the zone officer');

  // 2. RECO offline
  const reco = await open('reco', 'reco', true);
  await offline('reco', reco);
  await reco.click('[data-inc="deaths_total"]'); await reco.click('#rf button[type=submit]'); await reco.waitForSelector('.card.ok');
  const rid = await reco.evaluate(() => BDBVApp.db().reports[0].id);
  assert.ok(await unsent(reco, 'reports', rid), 'waits on the phone');
  await online('reco');
  await surv.waitForFunction((id) => BDBVApp.db().queue.some((q) => q.source_ref === id), rid, { timeout: WAIT });
  await zone.waitForFunction((id) => BDBVApp.db().queue.some((q) => q.source_ref === id), rid, { timeout: WAIT });
  ok('RECO report made offline reaches surveillance and the zone officer when the network returns');

  // 3. Nurse offline: a high-risk and a medium-risk patient
  const nurse = await open('nurse', 'triage', true);
  await offline('nurse', nurse);
  const triage = async (last, items) => {
    await nurse.click('[data-tab="triage"]');
    await nurse.fill('[name=last]', last); await nurse.fill('[name=first]', 'Off'); await nurse.selectOption('[name=age]', '30-39'); await nurse.selectOption('[name=sex]', 'F');
    await nurse.selectOption('[name=g_village]', 'Z-aru-A1-V1'); await nurse.check('[name=onset_unk]');
    for (const it of items) await nurse.click('[data-item=' + it + '] .o-yes span');
    await nurse.click('#tf button[type=submit]'); await nurse.waitForSelector('.result');
    return nurse.evaluate(() => BDBVApp.state.lastId);
  };
  const high = await triage('HIGH' + TAG.toUpperCase(), ['fever', 'contact_case']);
  const med = await triage('MED' + TAG.toUpperCase(), ['fever', 'bleeding']);
  const cats = await nurse.evaluate(([a, b]) => [a, b].map((id) => BDBVApp.db().assessments.find((x) => x.id === id).result.category), [high, med]);
  assert.deepStrictEqual(cats, ['RED', 'AMBER']);
  assert.ok(await unsent(nurse, 'assessments', high) && await unsent(nurse, 'assessments', med));
  ok('nurse with no network saves a high-risk and a medium-risk patient on the phone (risk shown at once, offline)');
  await online('nurse');
  await clin.waitForFunction((id) => document.querySelector('#view').textContent.includes(id), high, { timeout: WAIT });
  ok('network back: the clinician\'s open Alerts screen shows the high-risk alert');
  await clin.waitForFunction((id) => BDBVApp.db().assessments.some((a) => a.id === id && a.review && a.review.status === 'pending'), med, { timeout: WAIT });
  await clin.click('[data-tab="home"]'); await clin.click('[data-tab="alerts"]');
  assert.ok((await clin.textContent('#view')).includes(med), 'medium-risk case in the review list');
  ok('the medium-risk patient reaches the clinician\'s review list');
  await surv.waitForFunction((id) => BDBVApp.db().queue.some((q) => q.source_ref === id), high, { timeout: WAIT });
  await zone.waitForFunction((id) => BDBVApp.db().queue.some((q) => q.source_ref === id), high, { timeout: WAIT });
  ok('the high-risk patient reaches the verification list of surveillance and the zone officer');

  // 4. Clinician requests a test with no network
  await offline('clin', clin);
  await clin.click('[data-tab="lab"]'); await clin.fill('[name=rcase]', high); await clin.click('#lreq button[type=submit]');
  await clin.waitForFunction((id) => BDBVApp.db().samples.some((s) => s.case_id === id && !s.synced), high);
  const lab = await open('lab', 'lab');
  await online('clin');
  await lab.waitForFunction((id) => BDBVApp.db().samples.some((s) => s.case_id === id && s.status === 'requested'), high, { timeout: WAIT });
  ok('a test request made offline by the clinician reaches the laboratory');

  // 5. Laboratory enters the result with no network; the manager receives it
  const sid = await lab.evaluate((id) => BDBVApp.db().samples.find((s) => s.case_id === id).id, high);
  await offline('lab', lab);
  await lab.waitForSelector('tr[data-sopen="' + sid + '"]'); await lab.click('tr[data-sopen="' + sid + '"]');
  await lab.fill('[name=lid]', 'OFF-' + TAG); await lab.selectOption('[name=ltype]', 'whole_blood');
  await lab.check('[name=lkind][value=external]'); await lab.selectOption('[name=lref]', { index: 1 });
  await lab.click('#lcoll button[type=submit]'); await lab.click('#lrecv');
  await lab.selectOption('[name=rres]', 'positive'); await lab.click('#lres button[type=submit]'); await lab.click('#askyes');
  assert.ok(await unsent(lab, 'samples', sid));
  const mgr = await open('mgr', 'lab');
  await online('lab');
  await mgr.waitForFunction((id) => BDBVApp.db().samples.some((s) => s.id === id && s.status === 'result_entered'), sid, { timeout: WAIT });
  ok('a result entered offline by the laboratory reaches the laboratory manager for approval');

  // 6. Manager approves while the nurse is offline; the nurse gets it when back online
  await offline('nurse', nurse);
  await mgr.waitForSelector('tr[data-sopen="' + sid + '"]'); await mgr.click('tr[data-sopen="' + sid + '"]');
  await mgr.click('#lappr'); await mgr.click('#askyes');
  await clin.waitForFunction((id) => BDBVApp.db().samples.some((s) => s.id === id && s.status === 'result_released'), sid, { timeout: WAIT });
  await nurse.waitForTimeout(1000);
  assert.ok(!(await nurse.evaluate((id) => BDBVApp.db().samples.some((s) => s.id === id && s.status === 'result_released'), sid)), 'nothing reaches a phone with no network');
  await online('nurse');
  await nurse.waitForFunction((id) => BDBVApp.db().samples.some((s) => s.id === id && s.status === 'result_released'), sid, { timeout: WAIT });
  ok('the approved result reaches the clinician at once and the nurse as soon as their phone is back online');

  // 7. Surveillance acknowledges with no network; the zone officer sees it
  const qid = await surv.evaluate((id) => BDBVApp.db().queue.find((q) => q.source_ref === id).id, rid);
  await offline('surv', surv);
  await surv.click('[data-tab="verify"]'); await surv.selectOption('#qf-b', 'all');
  await surv.click('[data-qmenu="' + qid + '"]'); await surv.click('#qpop [data-qact="acknowledged"]');
  assert.ok(await unsent(surv, 'queue', qid));
  await online('surv');
  await zone.waitForFunction((q) => { const x = BDBVApp.db().queue.find((y) => y.id === q); return x && x.stages && x.stages.acknowledged; }, qid, { timeout: WAIT });
  ok('an acknowledgement made offline by surveillance reaches the zone officer');

  assert.deepStrictEqual(errors, [], errors.join(' | '));
  ok('no JavaScript errors');
  await browser.close();
  console.log('\ne2e offline flow: ' + n + ' checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
