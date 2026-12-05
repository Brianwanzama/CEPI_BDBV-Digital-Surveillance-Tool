'use strict';
// Backend API tests against a real PostgreSQL database.
// DATABASE_URL must point to a database whose name ends with "_test" (it is wiped).
//   DATABASE_URL=postgres://postgres:pw@localhost:5432/bdbv_test JWT_SECRET=... npm test
const test = require('node:test');
const assert = require('node:assert');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-0123456789-0123456789-0123';
process.env.SEED_USER_PASSWORD = 'Test-Password-1';
process.env.LOGIN_RATE_LIMIT = '1000';
process.env.PUBLIC_RATE_LIMIT = '3';
const { createPool, migrate } = require('../src/db');
const { createApp } = require('../src/app');
const { seedUsers, seedData, resetDemoPasswords } = require('../src/seed');

const url = process.env.DATABASE_URL || '';
if (!/_test(\?|$)/.test(url)) { console.error('Refusing to run: DATABASE_URL must point to a *_test database.'); process.exit(1); }

let pool, server, base;
const call = async (method, path, body, token) => {
  const r = await fetch(base + path, { method, headers: Object.assign({ 'content-type': 'application/json' }, token ? { authorization: 'Bearer ' + token } : {}), body: body ? JSON.stringify(body) : undefined });
  let b = null; try { b = await r.json(); } catch (e) { /* empty */ }
  return { status: r.status, body: b, headers: r.headers };
};
const login = async (u) => (await call('POST', '/auth/login', { username: u, password: 'Test-Password-1' })).body.token;
const pull = async (token, since) => (await call('POST', '/sync', { since }, token)).body;
const push = async (token, changes) => (await call('POST', '/sync', { changes }, token)).body;
const T = {};

test.before(async () => {
  pool = createPool(url);
  await pool.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
  await migrate(pool);
  await seedUsers(pool, () => {});
  await seedData(pool, () => {});
  server = createApp(pool, { serveApp: false }).listen(0);
  base = 'http://127.0.0.1:' + server.address().port + '/api/v1';
  for (const u of ['reco.aru', 'nurse.aru', 'clinician.aru', 'surveillance', 'lab', 'labmgr', 'head.aru', 'zone.aru', 'admin.ph', 'sysadmin']) T[u] = await login(u);
});
test.after(async () => { server.close(); await pool.end(); });

test('health reports synthetic data mode', async () => {
  const r = await call('GET', '/health');
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.data_mode, 'synthetic');
  assert.strictEqual(r.headers.get('x-bdbv-data-mode'), 'synthetic');
  assert.ok(r.headers.get('content-security-policy'));
});

test('authentication: wrong password, missing token, inactive account', async () => {
  assert.strictEqual((await call('POST', '/auth/login', { username: 'lab', password: 'nope' })).status, 401);
  assert.strictEqual((await call('POST', '/auth/login', { username: 'ghost', password: 'nope' })).status, 401);
  assert.strictEqual((await call('GET', '/records/assessments')).status, 401);
  assert.strictEqual((await call('GET', '/auth/me', null, 'garbage')).status, 401);
  const me = await call('GET', '/auth/me', null, T['nurse.aru']);
  assert.strictEqual(me.body.role, 'soignant');
  await pool.query("UPDATE users SET active = false WHERE username = 'head.aru'");
  assert.strictEqual((await call('GET', '/auth/me', null, T['head.aru'])).status, 401);
  await pool.query("UPDATE users SET active = true WHERE username = 'head.aru'");
});

test('scoping: facility, zone and ownership', async () => {
  const n = await pull(T['nurse.aru']);
  assert.ok(n.records.assessments.length > 0);
  assert.ok(n.records.assessments.every((a) => a.geo.facility === 'Z-aru-A1-F'));
  assert.strictEqual(n.records.rumours.length, 0);
  const z = await pull(T['zone.aru']);
  assert.ok(z.records.assessments.every((a) => a.geo.zone === 'Z-aru'));
  const r = await pull(T['reco.aru']);
  assert.strictEqual(r.records.assessments.length, 0);
  assert.ok(r.records.reports.length > 0 && r.records.reports.every((x) => x.reco_id === 'RECO-ARU1-001'));
  assert.strictEqual((await call('GET', '/records/assessments', null, T['reco.aru'])).status, 403);
  const s = await pull(T.surveillance);
  assert.ok(s.records.assessments.length > n.records.assessments.length);
});

test('redaction: names only for clinical staff of the facility', async () => {
  const n = await pull(T['nurse.aru']);
  assert.ok(n.records.assessments.some((a) => a.person.first && a.person.first.startsWith('Patient')));
  for (const u of ['surveillance', 'lab', 'admin.ph', 'zone.aru', 'head.aru']) {
    const p = await pull(T[u]);
    assert.ok(p.records.assessments.every((a) => !a.person.first && !a.person.last), u + ' must not see names');
  }
  const c = await pull(T['nurse.aru']);
  assert.ok(c.records.contacts.every((x) => !x.first && !x.phone), 'nurse does not see contact identities');
  const sv = await pull(T.surveillance);
  assert.ok(sv.records.contacts.some((x) => x.last && x.last.startsWith('DÉMO')), 'surveillance sees contact identities');
  assert.ok((await pull(T['admin.ph'])).records.rumours.every((x) => !x.phone));
});

test('server recomputes the triage score (client value is not trusted)', async () => {
  const sym = (s) => ({ s, date: null });
  const a = { id: 'BDB-TEST-0001', assessed_at: new Date().toISOString(), geo: { province: 'P-ituri', zone: 'Z-aru', area: 'Z-aru-A1', village: 'Z-aru-A1-V1', facility: 'Z-aru-A1-F' },
    person: { last: 'TEST', first: 'Score', age: '30', sex: 'F' }, clinical: { onset_date: new Date().toISOString().slice(0, 10), symptoms: { fever: sym('yes') } },
    exposures: { contact_case: { s: 'yes', date: new Date(Date.now() - 5 * 864e5).toISOString().slice(0, 10) } }, clinician: {},
    result: { score: 0, category: 'GREEN' }, classification: { status: 'suspected' }, care: { status: 'initial_assessment', history: [] }, lab: { status: 'none' } };
  const r = await push(T['nurse.aru'], { assessments: [a] });
  assert.deepStrictEqual(r.accepted.assessments, ['BDB-TEST-0001']);
  const row = (await pool.query("SELECT data, zone, facility FROM records WHERE id = 'BDB-TEST-0001'")).rows[0];
  assert.strictEqual(row.data.result.category, 'RED');
  assert.ok(row.data.result.floors_applied.includes('F1_CASE_DEFINITION'));
  assert.strictEqual(row.data.result_note, 'score recomputed by server');
  assert.strictEqual(row.facility, 'Z-aru-A1-F');
});

test('permissions on writes: wrong role, wrong owner, protected fields', async () => {
  const r1 = await push(T['reco.aru'], { assessments: [{ id: 'BDB-TEST-0002', geo: {} }] });
  assert.strictEqual(r1.rejected[0].reason, 'forbidden');
  const r2 = await push(T['admin.ph'], { queue: [{ id: 'ALT-TEST-0001', source: 'rumour', stages: {} }] });
  assert.strictEqual(r2.rejected[0].reason, 'forbidden');
  // nurse may not set a lab-only classification
  const cur = (await pull(T['nurse.aru'])).records.assessments.find((x) => x.id === 'BDB-TEST-0001');
  const r3 = await push(T['nurse.aru'], { assessments: [Object.assign({}, cur, { classification: { status: 'confirmed' } })] });
  assert.strictEqual(r3.rejected[0].reason, 'only_lab_can_set_lab_classification');
});

test('laboratory: request by clinician, result entered by lab, released only by the lab manager', async () => {
  const s = { id: 'SMP-TEST-0001', lab_id: '', case_id: 'BDB-TEST-0001', status: 'requested', request: { by: 'nurse', at: new Date().toISOString(), note: '', priority: 'urgent' }, type: '', collected_at: null, collection_place: 'CS Aru 1', collector: '', testing_site: { kind: '', name: '' }, received_at: null, method: '', ct: '', result: null, result_note: '', tested_by: null, tested_at: null, approved_by: null, approved_at: null, released_at: null, released_by: null, custody: [] };
  assert.deepStrictEqual((await push(T['nurse.aru'], { samples: [s] })).accepted.samples, ['SMP-TEST-0001']);
  const pulled = (await pull(T['nurse.aru'])).records.samples.find((x) => x.id === 'SMP-TEST-0001');
  const bad = await push(T['nurse.aru'], { samples: [Object.assign({}, pulled, { status: 'result_entered', result: 'positive', tested_by: 'nurse' })] });
  assert.strictEqual(bad.rejected[0].reason, 'only_lab_can_enter_results');
  // the lab sees the request (no names), records the sample and enters the result
  const forLab = (await pull(T.lab)).records;
  const ls = forLab.samples.find((x) => x.id === 'SMP-TEST-0001'), la = forLab.assessments.find((x) => x.id === 'BDB-TEST-0001');
  assert.ok(ls && ls.status === 'requested', 'request reaches the laboratory');
  assert.ok(la.person.redacted, 'lab sees no names');
  const entered = Object.assign({}, ls, { lab_id: 'BUN-2026-0001', type: 'whole_blood', collected_at: new Date().toISOString(), testing_site: { kind: 'external', name: 'INRB Goma' }, status: 'result_entered', result: 'positive', method: 'RT-PCR (GeneXpert)', tested_by: 'P. Ndjoli', tested_at: new Date().toISOString() });
  assert.deepStrictEqual((await push(T.lab, { samples: [entered] })).rejected, []);
  // the tester cannot release it
  const ls2 = (await pull(T.lab)).records.samples.find((x) => x.id === 'SMP-TEST-0001');
  const selfRelease = await push(T.lab, { samples: [Object.assign({}, ls2, { status: 'result_released', released_at: new Date().toISOString(), released_by: 'lab', approved_by: 'lab', approved_at: new Date().toISOString() })] });
  assert.strictEqual(selfRelease.rejected[0].reason, 'only_lab_manager_can_release_results');
  // the laboratory manager approves: released, case confirmed
  const forMgr = (await pull(T.labmgr)).records;
  const ms = forMgr.samples.find((x) => x.id === 'SMP-TEST-0001'), ma = forMgr.assessments.find((x) => x.id === 'BDB-TEST-0001');
  assert.strictEqual(ms.status, 'result_entered');
  const now = new Date().toISOString();
  const ok = await push(T.labmgr, { samples: [Object.assign({}, ms, { status: 'result_released', approved_by: 'B. Kasongo', approved_at: now, released_by: 'B. Kasongo', released_at: now })], assessments: [Object.assign({}, ma, { classification: { status: 'confirmed', by: 'labmgr' }, lab: { status: 'pos' } })] });
  assert.deepStrictEqual(ok.rejected, []);
  const row = (await pool.query("SELECT data FROM records WHERE id = 'BDB-TEST-0001'")).rows[0].data;
  assert.strictEqual(row.classification.status, 'confirmed');
  assert.strictEqual(row.person.first, 'Score', 'redacted copy from the lab did not erase the name');
  // the clinician gets the released result
  assert.strictEqual((await pull(T['clinician.aru'])).records.samples.find((x) => x.id === 'SMP-TEST-0001').status, 'result_released');
  const lab2 = (await pull(T.lab)).records.assessments.find((x) => x.id === 'BDB-TEST-0001');
  const sneaky = await push(T.lab, { assessments: [Object.assign({}, lab2, { care: { status: 'discharged' } })] });
  assert.match(sneaky.rejected[0].reason, /^lab_may_only_change_lab_fields/);
});

test('verification workflow: only surveillance roles move alert stages', async () => {
  const q = (await pull(T['reco.aru'])).records.queue[0];
  const r1 = await push(T['reco.aru'], { queue: [Object.assign({}, q, { stages: { acknowledged: { at: new Date().toISOString(), by: 'reco' } } })] });
  assert.strictEqual(r1.rejected[0].reason, 'forbidden', 'RECO has no update right on alerts');
  const sq = (await pull(T.surveillance)).records.queue.find((x) => x.id === q.id);
  const r2 = await push(T.surveillance, { queue: [Object.assign({}, sq, { stages: Object.assign({}, sq.stages, { acknowledged: { at: new Date().toISOString(), by: 'surveillance' } }) })] });
  assert.deepStrictEqual(r2.rejected, []);
});

test('optimistic concurrency: stale versions are rejected, history kept', async () => {
  const a = (await pull(T.surveillance)).records.queue.find((x) => x.source === 'rumour');
  const first = await push(T.surveillance, { queue: [Object.assign({}, a, { findings: 'edit 1' })] });
  assert.deepStrictEqual(first.rejected, []);
  const stale = await push(T['zone.aru'], { queue: [Object.assign({}, a, { findings: 'edit 2 (stale)' })] });
  assert.ok(stale.rejected[0] && ['conflict', 'forbidden'].includes(stale.rejected[0].reason));
  const again = await push(T.surveillance, { queue: [Object.assign({}, a, { findings: 'edit 3 (stale)' })] });
  assert.strictEqual(again.rejected[0].reason, 'conflict');
  const h = await call('GET', '/history/queue/' + a.id, null, T.surveillance);
  assert.ok(h.body.length >= 1);
});

test('incremental sync returns only changes since the last pull', async () => {
  const p1 = await pull(T.surveillance);
  const p2 = await pull(T.surveillance, p1.server_time);
  assert.strictEqual(Object.values(p2.records).reduce((s, l) => s + l.length, 0), 0);
});

test('public rumour: no account, becomes unverified alert, rate-limited', async () => {
  const r = await call('POST', '/public/rumours', { type: 'death_unexplained', description: 'Décès soudain', geo: { zone: 'Z-aru' }, n_deaths: 2, anonymous: true, phone: '+243 000' });
  assert.strictEqual(r.status, 201);
  const row = (await pool.query("SELECT data FROM records WHERE collection = 'queue' AND data->>'source_ref' = $1", [r.body.id])).rows[0].data;
  assert.deepStrictEqual(row.stages, {}); assert.strictEqual(row.outcome, 'pending'); assert.strictEqual(row.urgent, true);
  assert.strictEqual(row.reporter.phone, '', 'anonymous report keeps no phone');
  assert.strictEqual((await call('POST', '/public/rumours', { description: '' })).status, 400);
  await call('POST', '/public/rumours', { description: 'x' });
  assert.strictEqual((await call('POST', '/public/rumours', { description: 'y' })).status, 429);
});

test('identifiers: surveillance may reveal names only with a reason (audited)', async () => {
  assert.strictEqual((await call('POST', '/identifiers', { collection: 'assessments', ids: ['BDB-TEST-0001'], reason: 'x' }, T.surveillance)).status, 400);
  assert.strictEqual((await call('POST', '/identifiers', { collection: 'assessments', ids: ['BDB-TEST-0001'], reason: 'Investigation du cas' }, T['admin.ph'])).status, 403);
  const r = await call('POST', '/identifiers', { collection: 'assessments', ids: ['BDB-TEST-0001'], reason: 'Investigation du cas' }, T.surveillance);
  assert.strictEqual(r.body['BDB-TEST-0001'].first, 'Score');
  const a = await pool.query("SELECT 1 FROM audit_log WHERE action = 'reveal_identifiers' AND detail LIKE '%Investigation du cas%'");
  assert.strictEqual(a.rows.length, 1);
});

test('configuration: system administrator only; home care needs a protocol reference', async () => {
  assert.strictEqual((await call('PUT', '/config', { followup_days: 21 }, T.surveillance)).status, 403);
  assert.strictEqual((await call('PUT', '/config', { home_care_permitted: true }, T.sysadmin)).status, 400);
  const ok = await call('PUT', '/config', { home_care_permitted: true, home_care_ref: 'PNLFHV test', tat: { ack: 30, start: 240, complete: 1440, approve: 720 } }, T.sysadmin);
  assert.strictEqual(ok.status, 200);
  assert.strictEqual((await pull(T['nurse.aru'])).config.tat.ack, 30);
});

test('audit log: written for logins, reads and writes; append-only in the database', async () => {
  const r = await call('GET', '/audit?limit=2000', null, T.sysadmin);
  const actions = new Set(r.body.map((x) => x.action));
  ['login', 'login_failed', 'sync_pull', 'sync_push', 'read_identifiable', 'config_update'].forEach((a) => assert.ok(actions.has(a), 'audit has ' + a));
  assert.strictEqual((await call('GET', '/audit', null, T['nurse.aru'])).status, 403);
  await assert.rejects(pool.query('UPDATE audit_log SET detail = $1', ['tampered']), /append-only/);
  await assert.rejects(pool.query('DELETE FROM audit_log'), /append-only/);
  await assert.rejects(pool.query('TRUNCATE audit_log'), /append-only/);
});

test('input validation: bad ids, unknown collections, oversized and malformed bodies', async () => {
  const r = await push(T['nurse.aru'], { assessments: [{ id: 'bad id with spaces' }], users: [{ id: 'x' }] });
  assert.strictEqual(r.rejected[0].reason, 'invalid_id');
  assert.strictEqual((await call('GET', '/records/users', null, T.surveillance)).status, 404);
  const big = await fetch(base + '/sync', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + T.surveillance }, body: '{"x":"' + 'a'.repeat(6 * 1024 * 1024) + '"}' });
  assert.strictEqual(big.status, 413);
  const bad = await fetch(base + '/sync', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + T.surveillance }, body: '{oops' });
  assert.strictEqual(bad.status, 400);
});

test('historical data: counts only, surveillance and administrators import, batches cannot be edited', async () => {
  const batch = { id: 'HIS-TEST-0001', kind: 'weekly', label: 'Sitreps 2025 (synthetic)', source: 'test', file: 'x.csv', uploaded_at: new Date().toISOString(), uploaded_by: 'surveillance', period: ['2025-03-03', '2025-03-10'], totals: [5, 0, 1, 1, 0, 0], rows: [['2025-03-03', 'P-ituri', 'Z-aru', 'CD540904', 4, 0, 1, 1, 0, 0], ['2025-03-10', 'P-ituri', '', '', 1, 0, 0, 0, 0, 0]], deleted: false, geo: {} };
  assert.strictEqual((await push(T['reco.aru'], { history: [batch] })).rejected[0].reason, 'forbidden');
  assert.strictEqual((await push(T['nurse.aru'], { history: [batch] })).rejected[0].reason, 'forbidden');
  const withNames = Object.assign({}, batch, { id: 'HIS-TEST-0002', names: ['KAHINDO Jean'] });
  assert.match((await push(T['surveillance'], { history: [withNames] })).rejected[0].reason, /^history_unexpected_fields/);
  const badRow = Object.assign({}, batch, { id: 'HIS-TEST-0003', rows: [['2025-03-03', 'P-ituri', 'Z-aru', '', 'KAHINDO', 0, 0, 0, 0, 0]] });
  assert.strictEqual((await push(T['surveillance'], { history: [badRow] })).rejected[0].reason, 'history_row_count');
  const ok = await push(T['surveillance'], { history: [batch] });
  assert.strictEqual(ok.rejected.length, 0, JSON.stringify(ok.rejected));
  // zone officer and administrator see it (aggregated, all zones); clinical staff do not
  assert.ok((await pull(T['zone.aru'])).records.history.some((b) => b.id === 'HIS-TEST-0001'));
  assert.ok((await pull(T['admin.ph'])).records.history.some((b) => b.id === 'HIS-TEST-0001'));
  assert.ok(!((await pull(T['nurse.aru'])).records.history || []).length);
  // a batch is withdrawn, never edited
  const cur = (await pull(T['surveillance'])).records.history.find((b) => b.id === 'HIS-TEST-0001');
  const edited = Object.assign({}, cur, { rows: [['2025-03-03', 'P-ituri', 'Z-aru', '', 99, 0, 0, 0, 0, 0]] });
  assert.strictEqual((await push(T['admin.ph'], { history: [edited] })).rejected[0].reason, 'history_rows_are_locked');
  const withdrawn = Object.assign({}, cur, { deleted: true, deleted_at: new Date().toISOString(), deleted_by: 'admin.ph' });
  assert.strictEqual((await push(T['admin.ph'], { history: [withdrawn] })).rejected.length, 0);
});

test('demo passwords can be reset from the environment (lost first-start passwords)', async () => {
  await assert.rejects(resetDemoPasswords(pool, 'short', () => {}));
  assert.strictEqual(await resetDemoPasswords(pool, 'New-Demo-Pass-9', () => {}), 10);
  assert.strictEqual((await call('POST', '/auth/login', { username: 'lab', password: 'Test-Password-1' })).status, 401);
  assert.strictEqual((await call('POST', '/auth/login', { username: 'lab', password: 'New-Demo-Pass-9' })).status, 200);
  assert.ok((await pool.query("SELECT 1 FROM audit_log WHERE action = 'reset_demo_passwords'")).rows.length);
  await resetDemoPasswords(pool, 'Test-Password-1', () => {});
});

test('accounts: request, approval, rejection, forgotten password, temporary password must be changed', async () => {
  // request an account (no sign-in)
  assert.strictEqual((await call('POST', '/auth/signup', { username: 'Bad Name', password: 'abcdefgh12', name: 'X', contact: '+243 000', role: 'lab' })).body.error, 'invalid_username');
  assert.strictEqual((await call('POST', '/auth/signup', { username: 'new.nurse', password: 'short1', name: 'New Nurse', contact: '+243 81 000 0000', role: 'soignant' })).body.error, 'password_too_short');
  assert.strictEqual((await call('POST', '/auth/signup', { username: 'new.nurse', password: 'Good-pass-123', name: 'New Nurse', contact: '+243 81 000 0000', role: 'sysadmin' })).body.error, 'invalid_role');
  const s = await call('POST', '/auth/signup', { username: 'new.nurse', password: 'Good-pass-123', name: 'New Nurse', contact: '+243 81 000 0000', role: 'soignant', workplace: 'CS Aru 1' });
  assert.strictEqual(s.status, 201);
  assert.strictEqual((await call('POST', '/auth/signup', { username: 'new.nurse', password: 'Good-pass-123', name: 'Other', contact: '+243 81 000 0001', role: 'lab' })).status, 409);
  // pending: correct password, refused with a clear reason; wrong password stays generic
  assert.strictEqual((await call('POST', '/auth/login', { username: 'new.nurse', password: 'Good-pass-123' })).body.error, 'account_pending');
  assert.strictEqual((await call('POST', '/auth/login', { username: 'new.nurse', password: 'wrong-pass-1' })).body.error, 'invalid_credentials');
  // only the system administrator manages accounts
  assert.strictEqual((await call('GET', '/admin/users', null, T['surveillance'])).status, 403);
  const list = await call('GET', '/admin/users', null, T['sysadmin']);
  assert.ok(list.body.users.find((u) => u.username === 'new.nurse' && u.status === 'pending' && !('password_hash' in u)));
  assert.strictEqual((await call('POST', '/admin/users/new.nurse/approve', { role: 'soignant' }, T['sysadmin'])).body.error, 'facility_required');
  assert.strictEqual((await call('POST', '/admin/users/new.nurse/approve', { role: 'soignant', facility: 'Z-aru-A1-F', zone: 'Z-aru' }, T['sysadmin'])).status, 200);
  const login = await call('POST', '/auth/login', { username: 'new.nurse', password: 'Good-pass-123' });
  assert.strictEqual(login.status, 200); assert.strictEqual(login.body.user.role, 'soignant');
  // rejection
  await call('POST', '/auth/signup', { username: 'spam.user', password: 'Good-pass-456', name: 'Spam', contact: 'x@example.org', role: 'decideur' });
  assert.strictEqual((await call('POST', '/admin/users/spam.user/reject', {}, T['sysadmin'])).status, 200);
  assert.strictEqual((await call('POST', '/auth/login', { username: 'spam.user', password: 'Good-pass-456' })).body.error, 'account_rejected');
  // forgotten password: same answer for unknown users; administrator issues a temporary password
  assert.strictEqual((await call('POST', '/auth/forgot', { username: 'nobody.here', contact: '1' })).status, 202);
  assert.strictEqual((await call('POST', '/auth/forgot', { username: 'new.nurse', contact: '+243 81 000 0000' })).status, 202);
  assert.ok((await call('GET', '/admin/users', null, T['sysadmin'])).body.resets.some((r) => r.username === 'new.nurse'));
  const temp = (await call('POST', '/admin/users/new.nurse/reset-password', {}, T['sysadmin'])).body.temporary_password;
  assert.ok(temp && temp.length >= 8);
  assert.ok(!(await call('GET', '/admin/users', null, T['sysadmin'])).body.resets.some((r) => r.username === 'new.nurse'), 'request marked handled');
  const tl = await call('POST', '/auth/login', { username: 'new.nurse', password: temp });
  assert.strictEqual(tl.body.user.must_change_password, true);
  assert.strictEqual((await call('POST', '/sync', {}, tl.body.token)).body.error, 'password_change_required', 'nothing else until the password is changed');
  assert.strictEqual((await call('POST', '/auth/change-password', { current: temp, password: 'short' }, tl.body.token)).body.error, 'password_too_short');
  assert.strictEqual((await call('POST', '/auth/change-password', { current: temp, password: 'Brand-new-pass-77' }, tl.body.token)).status, 200);
  assert.strictEqual((await call('POST', '/sync', {}, tl.body.token)).status, 200);
  // disable / enable; the administrator cannot disable their own account
  assert.strictEqual((await call('POST', '/admin/users/sysadmin/active', { active: false }, T['sysadmin'])).body.error, 'cannot_disable_self');
  await call('POST', '/admin/users/new.nurse/active', { active: false }, T['sysadmin']);
  assert.strictEqual((await call('POST', '/auth/login', { username: 'new.nurse', password: 'Brand-new-pass-77' })).body.error, 'account_disabled');
  assert.ok((await pool.query("SELECT count(*)::int AS n FROM audit_log WHERE action IN ('account_request','account_approve','account_reject','password_reset','password_change','account_disable')")).rows[0].n >= 6);
});

test('assignment: surveillance staff receive the list of surveillance accounts; other roles do not', async () => {
  const s = await pull(T.surveillance);
  assert.ok(Array.isArray(s.officers) && s.officers.some((o) => o.username === 'zone.aru' && o.role === 'zone_officer' && o.zone === 'Z-aru'));
  assert.ok(s.officers.every((o) => ['surveillant', 'zone_officer'].includes(o.role)));
  assert.strictEqual((await pull(T['nurse.aru'])).officers, undefined);
});

test('errors seen on phones are recorded for the administrator, with or without a session', async () => {
  const anon = await call('POST', '/client-errors', { errors: [{ msg: 'B.applyAuth is not a function', src: '/api.js', line: 181, tab: 'login', role: 'public', at: new Date().toISOString(), ua: 'test' }] });
  assert.strictEqual(anon.body.recorded, 1);
  await call('POST', '/client-errors', { errors: [{ msg: 'storage_full: QuotaExceededError', src: 'app.js', line: 0 }] }, T['nurse.aru']);
  const rows = (await pool.query("SELECT username, detail, source FROM audit_log WHERE action = 'client_error' ORDER BY seq")).rows;
  assert.strictEqual(rows.length, 2);
  assert.deepStrictEqual([rows[0].username, rows[1].username, rows[0].source], ['public', 'nurse.aru', 'client']);
  assert.match(rows[0].detail, /applyAuth/);
});

test('AI suggestions: on when a key exists (testing), can be switched off, surveillance staff only, never change the alert', async () => {
  process.env.AI_PROVIDER = 'mock';
  const AI = require('../src/ai');
  const now = new Date().toISOString(), day = now.slice(0, 10);
  const mk = (n, desc, deaths) => ({
    rum: { id: 'RUM-ARU-AI' + n, type: 'death_unexplained', geo: { zone: 'Z-aru', area: 'Z-aru-A1', village: 'Z-aru-A1-V1' }, place_text: 'near the market', date_occurred: day, submitted_at: now, description: desc, n_people: 3, n_deaths: deaths, anonymous: false, name: 'Secret Name', phone: '+243 999 888 777', relationship: 'family' },
    alert: { id: 'ALT-ARU-AI' + n, source: 'rumour', source_ref: 'RUM-ARU-AI' + n, type: 'death_unexplained', geo: { zone: 'Z-aru', area: 'Z-aru-A1', village: 'Z-aru-A1-V1' }, submitted_at: now, description: 'Rumour', stages: {}, outcome: 'pending', findings: '', duplicate_of: '', history: [], linked: [] }
  });
  const one = mk(1, 'Two people died after fever and bleeding. Call me on +243 812 345 678', 2), two = mk(2, 'Deaths in the same family near the market', 1);
  for (const x of [one, two]) await pool.query("INSERT INTO records (collection, id, data, zone, owner, updated_by) VALUES ('rumours',$1,$2,'Z-aru','public','public'), ('queue',$3,$4,'Z-aru','public','public')", [x.rum.id, x.rum, x.alert.id, x.alert]);
  // nothing identifying the reporter is sent
  const sent = JSON.stringify(AI.describe(one.alert, one.rum));
  assert.ok(!/Secret Name|999 888|812 345/.test(sent), 'no name or phone number in what is sent: ' + sent);
  // on for the testing phase as soon as a key exists; the system administrator can switch it off
  const st = (await call('GET', '/ai/status', null, T.surveillance)).body;
  assert.deepStrictEqual([st.provider_configured, st.enabled], [true, true]);
  assert.ok(st.tasks.includes('rumour') && st.tasks.includes('brief') && !st.tasks.includes('lab_review'));
  assert.deepStrictEqual((await call('GET', '/ai/status', null, T.labmgr)).body.tasks, ['brief', 'lab_review']);
  assert.strictEqual((await call('GET', '/ai/status', null, T['nurse.aru'])).status, 403);
  const cfg = (await call('GET', '/config', null, T.sysadmin)).body;
  assert.strictEqual((await call('PUT', '/config', Object.assign({}, cfg, { ai_enabled: false }), T['zone.aru'])).status, 403);
  assert.strictEqual((await call('PUT', '/config', Object.assign({}, cfg, { ai_enabled: false, lock_minutes: 1 }), T.sysadmin)).body.lock_minutes, 5, 'lock at least 5 minutes');
  assert.strictEqual((await call('POST', '/ai/analyse', { queue_id: one.alert.id }, T.surveillance)).body.error, 'ai_disabled');
  assert.strictEqual((await call('PUT', '/config', Object.assign({}, cfg, { ai_enabled: true }), T.sysadmin)).status, 200);
  // analysed on request: priority, reasons, duplicates among recent reports of the zone
  const s = (await call('POST', '/ai/analyse', { queue_id: one.alert.id, lang: 'en' }, T.surveillance)).body;
  assert.strictEqual(s.status, 'ok'); assert.strictEqual(s.priority, 'high'); assert.ok(s.priority_reasons.length);
  assert.ok(s.possible_duplicates.some((d) => d.id === two.alert.id), 'the other report from the same village is offered as a possible duplicate');
  assert.strictEqual((await call('POST', '/ai/analyse', { queue_id: one.alert.id }, T['clinician.aru'])).status, 403);
  // the alert itself is unchanged
  const stored = (await pool.query("SELECT data FROM records WHERE collection = 'queue' AND id = $1", [one.alert.id])).rows[0].data;
  assert.deepStrictEqual([stored.outcome, Object.keys(stored.stages).length], ['pending', 0]);
  // suggestions reach surveillance staff by sync, with the officer's feedback
  assert.ok((await pull(T.surveillance)).ai[one.alert.id]);
  assert.ok((await pull(T['zone.aru'])).ai[one.alert.id], 'zone officer of the zone sees it');
  assert.strictEqual((await pull(T['nurse.aru'])).ai, undefined);
  assert.strictEqual((await call('POST', '/ai/feedback', { queue_id: one.alert.id, value: 'wrong' }, T['zone.aru'])).body.feedback, 'wrong');
  // new reports are analysed in the background once switched on
  AI.schedule(pool, Object.assign({}, cfg, { ai_enabled: true }), [two.alert]);
  for (let i = 0; i < 50 && !(await pool.query("SELECT 1 FROM ai_suggestions WHERE queue_id = $1", [two.alert.id])).rowCount; i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok((await pool.query("SELECT 1 FROM ai_suggestions WHERE queue_id = $1 AND status = 'ok'", [two.alert.id])).rowCount, 'background analysis stored');
  assert.ok((await pool.query("SELECT count(*)::int AS n FROM audit_log WHERE action IN ('ai_analyse', 'ai_feedback')")).rows[0].n >= 2);
  delete process.env.AI_PROVIDER;
});

test('AI assist: situation brief from counts and laboratory check, by role; names and phone numbers never sent', async () => {
  process.env.AI_PROVIDER = 'mock';
  const AI = require('../src/ai');
  const clean = AI.sanitise({ counts: { this_week: { high_risk: 3 } }, reporter_name: 'Secret', phone: '+243 999 888 777', note: 'call +243 812 345 678' }, 0);
  assert.ok(!('reporter_name' in clean) && !('phone' in clean), 'name and phone fields dropped');
  assert.match(clean.note, /number removed/);
  const brief = (await call('POST', '/ai/assist', { task: 'brief', payload: { area: 'Aru', counts: { this_week: { high_risk: 3 } } }, lang: 'en' }, T['zone.aru'])).body;
  assert.strictEqual(brief.status, 'ok'); assert.match(brief.headline, /3 high-risk/); assert.ok(brief.points.length);
  assert.strictEqual((await call('POST', '/ai/assist', { task: 'brief', payload: { counts: {} } }, T['nurse.aru'])).status, 403);
  const lr = (await call('POST', '/ai/assist', { task: 'lab_review', payload: { sample: { id: 'SMP-X', result: 'positive', ct: '39', method: 'RT-PCR' }, case: { days_onset_to_collection: 5 } } }, T.labmgr)).body;
  assert.deepStrictEqual([lr.status, lr.recommendation], ['ok', 'repeat']);
  assert.ok(lr.issues.some((i) => /late Ct/.test(i.text)));
  assert.strictEqual((await call('POST', '/ai/assist', { task: 'lab_review', payload: { sample: {} } }, T.surveillance)).status, 403);
  assert.strictEqual((await call('POST', '/ai/assist', { task: 'other', payload: {} }, T.labmgr)).status, 400);
  assert.ok((await pool.query("SELECT count(*)::int AS n FROM audit_log WHERE action IN ('ai_brief', 'ai_lab_review')")).rows[0].n >= 2);
  delete process.env.AI_PROVIDER;
});

test('deleting an entry: author or supervisor, with a reason; linked entries go; history and audit kept', async () => {
  const sym = (s) => ({ s, date: null });
  const mk = (id) => ({ id, assessed_at: new Date().toISOString(), geo: { province: 'P-ituri', zone: 'Z-aru', area: 'Z-aru-A1', village: 'Z-aru-A1-V1', facility: 'Z-aru-A1-F' },
    person: { last: 'DEL', first: 'Test', age_group: '30-39', sex: 'F' }, clinical: { onset_date: new Date().toISOString().slice(0, 10), symptoms: { fever: sym('yes') } },
    exposures: {}, clinician: {}, result: { score: 0, category: 'GREEN' }, classification: { status: 'under_assessment' }, care: { status: 'initial_assessment', history: [] }, lab: { status: 'none' } });
  const t0 = new Date().toISOString();
  const r = await push(T['nurse.aru'], { assessments: [mk('BDB-DEL-0001'), mk('BDB-DEL-0002')], alerts: [{ id: 'ALR-DEL-0001', assessment_id: 'BDB-DEL-0001', facility: 'Z-aru-A1-F', zone: 'Z-aru', actions: [] }],
    queue: [{ id: 'ALT-DEL-0001', source: 'facility', source_ref: 'BDB-DEL-0001', geo: { zone: 'Z-aru', facility: 'Z-aru-A1-F' }, stages: {}, history: [] }] });
  assert.strictEqual(r.rejected.length, 0, JSON.stringify(r.rejected));
  const del = (id, reason) => ({ id, removed: { reason, at: new Date().toISOString() } });
  // no reason; not the author and not a supervisor of assessments
  assert.strictEqual((await push(T['nurse.aru'], { assessments: [del('BDB-DEL-0001', '')] })).rejected[0].reason, 'reason_required');
  assert.strictEqual((await push(T['clinician.aru'], { assessments: [del('BDB-DEL-0001', 'not my entry')] })).rejected[0].reason, 'forbidden');
  assert.strictEqual((await push(T['surveillance'], { assessments: [del('BDB-DEL-0001', 'not my entry')] })).rejected[0].reason, 'forbidden');
  // the author deletes; the alert and the verification line go with it
  const ok = await push(T['nurse.aru'], { assessments: [del('BDB-DEL-0001', 'Entered by mistake')] });
  assert.deepStrictEqual(ok.accepted.assessments, ['BDB-DEL-0001']);
  const rows = (await pool.query("SELECT collection, id, data FROM records WHERE id IN ('BDB-DEL-0001', 'ALR-DEL-0001', 'ALT-DEL-0001') ORDER BY id")).rows;
  assert.ok(rows.every((x) => x.data.removed && x.data.removed.by === 'nurse.aru' && !x.data.person), JSON.stringify(rows));
  assert.strictEqual(rows.find((x) => x.id === 'ALT-DEL-0001').data.removed.with, 'assessments/BDB-DEL-0001');
  assert.ok((await pool.query("SELECT 1 FROM record_history WHERE id = 'BDB-DEL-0001' AND data->'person'->>'last' = 'DEL'")).rows.length, 'previous version kept');
  assert.ok((await pool.query("SELECT 1 FROM audit_log WHERE action = 'record_delete' AND entity_id = 'BDB-DEL-0001' AND detail LIKE 'Entered by mistake%'")).rows.length, 'audited with the reason');
  // other devices: an incremental pull carries the marker; a full pull leaves the entry out; edits are refused
  const inc = await pull(T['surveillance'], t0);
  assert.ok(inc.records.queue.some((q) => q.id === 'ALT-DEL-0001' && q.removed));
  const full = await pull(T['clinician.aru'], null);
  assert.ok(!full.records.assessments.some((a) => a.id === 'BDB-DEL-0001'));
  assert.ok(full.records.assessments.find((a) => a.id === 'BDB-DEL-0002')._owner === 'nurse.aru', 'the author is known to the app');
  assert.strictEqual((await push(T['nurse.aru'], { assessments: [Object.assign(mk('BDB-DEL-0001'), { _v: 2 })] })).rejected[0].reason, 'deleted');
  // the facility head (supervisor) may delete an assessment of the facility; a case with a lab result cannot be deleted
  await push(T['labmgr'], { samples: [{ id: 'SMP-DEL-0001', case_id: 'BDB-DEL-0002', status: 'result_entered', result: 'negative', method: 'RT-PCR' }] });
  assert.strictEqual((await push(T['head.aru'], { assessments: [del('BDB-DEL-0002', 'Duplicate entry')] })).rejected[0].reason, 'case_has_lab_result');
  assert.strictEqual((await push(T['lab'], { samples: [del('SMP-DEL-0001', 'Wrong patient')] })).rejected[0].reason, 'forbidden');
  assert.strictEqual((await push(T['head.aru'], { samples: [del('SMP-DEL-0001', 'Wrong patient')] })).rejected[0].reason, 'sample_with_result_only_lab_manager');
  assert.deepStrictEqual((await push(T['labmgr'], { samples: [del('SMP-DEL-0001', 'Wrong patient')] })).accepted.samples, ['SMP-DEL-0001']);
  assert.deepStrictEqual((await push(T['head.aru'], { assessments: [del('BDB-DEL-0002', 'Duplicate entry')] })).accepted.assessments, ['BDB-DEL-0002']);
});

test('erasing all records: system administrator only, with password and confirmation; devices told by the data epoch', async () => {
  assert.strictEqual((await call('POST', '/admin/erase-records', { password: 'Test-Password-1', confirm: 'ERASE' }, T['surveillance'])).status, 403);
  assert.strictEqual((await call('POST', '/admin/erase-records', { password: 'Test-Password-1' }, T['sysadmin'])).status, 400);
  assert.strictEqual((await call('POST', '/admin/erase-records', { password: 'wrong', confirm: 'ERASE' }, T['sysadmin'])).status, 403);
  const before = (await pull(T['surveillance'], null));
  assert.strictEqual(before.data_epoch, null);
  const n0 = (await pool.query("SELECT count(*)::int AS n FROM records WHERE collection = 'history'")).rows[0].n;
  const r = await call('POST', '/admin/erase-records', { password: 'Test-Password-1', confirm: 'ERASE', keep_history: true }, T['sysadmin']);
  assert.strictEqual(r.status, 200);
  assert.ok(Object.values(r.body.erased).reduce((s, x) => s + x, 0) > 0);
  assert.strictEqual((await pool.query("SELECT count(*)::int AS n FROM records WHERE collection <> 'history'")).rows[0].n, 0);
  assert.strictEqual((await pool.query("SELECT count(*)::int AS n FROM records WHERE collection = 'history'")).rows[0].n, n0, 'historical data kept when asked');
  assert.ok((await pool.query("SELECT count(*)::int AS n FROM users")).rows[0].n >= 10, 'accounts kept');
  assert.ok((await pool.query("SELECT 1 FROM audit_log WHERE action = 'records_erase'")).rows.length, 'audited');
  const after = await pull(T['surveillance'], new Date().toISOString());
  assert.strictEqual(after.data_epoch, r.body.data_epoch, 'devices learn that the records were erased');
  // the configuration keeps the offline sign-in period, within limits
  const c = await call('PUT', '/config', { offline_days: 500 }, T['sysadmin']);
  assert.strictEqual(c.body.offline_days, 90);
});

test('account request keeps the health zone and facility chosen from the lists', async () => {
  const r = await call('POST', '/auth/signup', { username: 'req.place', password: 'Request-pass-2026', name: 'Req Place', contact: '+243 81 000 0001', role: 'soignant', workplace: 'HC Aru 1 · Aru', zone: 'Z-aru', facility: 'Z-aru-A1-F' });
  assert.strictEqual(r.status, 201);
  const bad = await call('POST', '/auth/signup', { username: 'req.place2', password: 'Request-pass-2026', name: 'Req Place', contact: '+243 81 000 0001', role: 'reco', zone: "Z-aru'; drop", facility: '' });
  assert.strictEqual(bad.status, 201);
  const users = (await call('GET', '/admin/users', null, T['sysadmin'])).body.users;
  const u = users.find((x) => x.username === 'req.place'), u2 = users.find((x) => x.username === 'req.place2');
  assert.deepStrictEqual([u.request_zone, u.request_facility, u.request_note], ['Z-aru', 'Z-aru-A1-F', 'HC Aru 1 · Aru']);
  assert.deepStrictEqual([u2.request_zone, u2.request_facility], [null, null], 'only list codes are kept');
});

test('AI with Google Gemini: request format, schema fallback, quota and key errors; nothing identifying sent', async () => {
  const http = require('http');
  const SH = require('../../prototype/ai-prompts.js');
  const seen = []; let mode = 'ok';
  const fake = http.createServer((req, res) => {
    let raw = ''; req.on('data', (c) => { raw += c; }); req.on('end', () => {
      const body = JSON.parse(raw); seen.push({ url: req.url, key: req.headers['x-goog-api-key'], body });
      const send = (s, o) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (mode === 'quota') return send(429, { error: { code: 429, message: 'Resource has been exhausted', status: 'RESOURCE_EXHAUSTED' } });
      if (mode === 'badkey') return send(400, { error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } });
      if (mode === 'noschema' && body.generationConfig.responseJsonSchema) return send(400, { error: { code: 400, message: 'Invalid JSON payload received. Unknown name "responseJsonSchema"', status: 'INVALID_ARGUMENT' } });
      send(200, { modelVersion: 'gemini-test-001', candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '```json\n' + JSON.stringify(SH.mock('brief', {})) + '\n```' }] } }] });
    });
  }).listen(0);
  const saved = { p: process.env.AI_PROVIDER, k: process.env.GEMINI_API_KEY, u: process.env.GEMINI_BASE_URL };
  Object.assign(process.env, { AI_PROVIDER: 'gemini', GEMINI_API_KEY: 'test-key', GEMINI_BASE_URL: 'http://127.0.0.1:' + fake.address().port });
  try {
    const AI = require('../src/ai');
    assert.deepStrictEqual([AI.provider(), AI.model()], ['gemini', 'gemini-flash-latest']);
    const payload = { role: 'zone_officer', counts: { alerts: 3 }, contact_name: 'Amani K', note: 'call +243 81 234 5678' };
    const ok = await AI.assist('brief', payload, 'fr');
    assert.strictEqual(ok.status, 'ok', JSON.stringify(ok)); assert.strictEqual(ok.model, 'gemini-test-001');
    const req1 = seen[0];
    assert.match(req1.url, /\/v1beta\/models\/gemini-flash-latest:generateContent$/);
    assert.strictEqual(req1.key, 'test-key');
    assert.ok(req1.body.systemInstruction && req1.body.generationConfig.responseJsonSchema && req1.body.generationConfig.responseMimeType === 'application/json');
    const sent = JSON.stringify(req1.body);
    assert.ok(!/Amani|234 5678/.test(sent) && /French/.test(sent), 'names and numbers removed; language asked');
    mode = 'noschema'; seen.length = 0;
    assert.strictEqual((await AI.assist('brief', payload, 'en')).status, 'ok');
    assert.ok(seen.length === 2 && !seen[1].body.generationConfig.responseJsonSchema && /JSON schema/.test(seen[1].body.contents[0].parts[0].text), 'retried with the schema in the prompt');
    mode = 'quota'; assert.strictEqual((await AI.assist('brief', payload, 'en')).error, 'rate_limited');
    mode = 'badkey'; assert.strictEqual((await AI.assist('brief', payload, 'en')).error, 'not_authorised');
    const st = await call('GET', '/ai/status', null, T['sysadmin']);
    assert.deepStrictEqual([st.body.provider, st.body.model, st.body.provider_configured], ['gemini', 'gemini-flash-latest', true]);
  } finally {
    fake.close();
    ['AI_PROVIDER', 'GEMINI_API_KEY', 'GEMINI_BASE_URL'].forEach((k, i) => { const v = [saved.p, saved.k, saved.u][i]; if (v === undefined) delete process.env[k]; else process.env[k] = v; });
  }
});

test('voice capture on the server: nurses and clinicians only, proposals checked against the form, phone numbers removed', async () => {
  const note = '45 year old man, trader. Sick for 4 days with high fever and headache, eyes are red, no rash. He helped bury his brother 8 days ago. Temperature 39.2. Phone +243 81 234 5678.';
  process.env.AI_PROVIDER = 'mock';
  try {
    assert.strictEqual((await call('POST', '/ai/voice', { transcript: note }, T['surveillance'])).status, 403);
    assert.strictEqual((await call('POST', '/ai/voice', { transcript: '' }, T['nurse.aru'])).status, 400);
    const r = (await call('POST', '/ai/voice', { transcript: note, assessed: '2026-12-03' }, T['nurse.aru'])).body;
    assert.strictEqual(r.status, 'ok');
    const ids = r.items.map((i) => i.id + ':' + i.status);
    ['fever:yes', 'headache:yes', 'conjunctivitis:yes', 'rash:no', 'funeral:yes'].forEach((x) => assert.ok(ids.includes(x), x + ' in ' + ids.join(',')));
    assert.strictEqual(r.items.find((i) => i.id === 'funeral').date, '2026-11-25');
    assert.deepStrictEqual([r.temperature_c, r.person.age_years, r.person.sex, r.person.phone], [39.2, 45, 'M', undefined], 'phone number removed before the AI');
    const sync = await pull(T['nurse.aru'], new Date().toISOString());
    assert.strictEqual(sync.ai_available, true, 'the app is told AI is available');
  } finally { delete process.env.AI_PROVIDER; }
  assert.strictEqual((await call('POST', '/ai/voice', { transcript: note }, T['nurse.aru'])).status, 503, 'no AI service: the app uses the basic extraction');
  // Gemini receives the answer format with the allowed form fields
  const http = require('http'); let body = null;
  const fake = http.createServer((req, res) => { let raw = ''; req.on('data', (c) => { raw += c; }); req.on('end', () => { body = JSON.parse(raw); res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({ items: [{ id: 'fever', status: 'yes', evidence: 'high fever' }, { id: 'not_a_field', status: 'yes', evidence: 'x' }] }) }] } }] })); }); }).listen(0);
  Object.assign(process.env, { AI_PROVIDER: 'gemini', GEMINI_API_KEY: 'test-key', GEMINI_BASE_URL: 'http://127.0.0.1:' + fake.address().port });
  try {
    const r = (await call('POST', '/ai/voice', { transcript: note }, T['clinician.aru'])).body;
    assert.deepStrictEqual(r.items.map((i) => i.id), ['fever'], 'unknown fields dropped');
    const sch = body.generationConfig.responseJsonSchema;
    assert.ok(sch.properties.items.items.properties.id.enum.includes('contact_case'));
    assert.ok(!/234 5678/.test(JSON.stringify(body)) && /EVERY form field/.test(JSON.stringify(body)));
  } finally { fake.close(); ['AI_PROVIDER', 'GEMINI_API_KEY', 'GEMINI_BASE_URL'].forEach((k) => delete process.env[k]); }
});
