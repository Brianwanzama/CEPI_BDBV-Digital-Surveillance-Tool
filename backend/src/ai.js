'use strict';
/* AI support on the server (Claude API or Google Gemini API): community reports and rumours for surveillance staff,
 * situation briefs from counts, and a check of laboratory results before approval.
 * Instructions, answer formats and what is sent are shared with the app (prototype/ai-prompts.js).
 *
 * Suggestions only: they never change a record, confirm or rule out a case, or close an alert.
 * Available when the server has a provider:
 *   AI_PROVIDER=gemini + GEMINI_API_KEY (model GEMINI_MODEL, default gemini-flash-latest; Google's free
 *     tier is acceptable for synthetic test data only: unpaid traffic may be used by Google and read by reviewers),
 *   AI_PROVIDER=anthropic or ANTHROPIC_API_KEY (model AI_MODEL, default claude-opus-5-5),
 *   AI_PROVIDER=mock for tests.
 * With no AI_PROVIDER, an Anthropic key is used if present, otherwise a Gemini key.
 * For the testing phase it is on as soon as a key is present; the system administrator can switch
 * it off in Configuration (ai_enabled = false). Reporter names and phone numbers are never sent.
 */
const path = require('path');
const Anthropic = require('@anthropic-ai/sdk');
const SH = require(path.join(__dirname, '..', '..', 'prototype', 'ai-prompts.js'));

const MODEL = process.env.AI_MODEL || 'claude-opus-5-5';
const SOURCES = ['rumour', 'reco']; // facility triage alerts are already scored by the triage rules

function provider() {
  const p = (process.env.AI_PROVIDER || '').toLowerCase();
  if (p === 'mock') return 'mock';
  if (p === 'gemini') return process.env.GEMINI_API_KEY ? 'gemini' : null;
  if (p === 'anthropic') return process.env.ANTHROPIC_API_KEY ? 'anthropic' : null;
  if (process.env.ANTHROPIC_API_KEY) return 'anthropic';
  if (process.env.GEMINI_API_KEY) return 'gemini';
  return null;
}
function model() {
  const p = provider();
  return p === 'mock' ? 'mock' : (p === 'gemini' ? (process.env.GEMINI_MODEL || 'gemini-flash-latest') : MODEL);
}
function enabled(cfg) { return !!(provider() && !(cfg && cfg.ai_enabled === false)); }

// spec = { system, user, schema, inPrompt }: inPrompt is the same request as one text with the schema
// written in (used when an API refuses the schema).
function taskSpec(task, payload, lang) {
  return { system: SH.TASKS[task].system, user: SH.userMessage(task, payload, lang), schema: SH.TASKS[task].schema, inPrompt: SH.pagePrompt(task, payload, lang) };
}
let client = null;
async function callClaude(spec) {
  if (!client) client = new Anthropic(); // reads ANTHROPIC_API_KEY
  const response = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 4000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: spec.schema } },
    system: spec.system,
    messages: [{ role: 'user', content: spec.user }]
  });
  if (response.stop_reason === 'refusal') throw Object.assign(new Error('refused'), { code: 'refused' });
  if (response.stop_reason === 'max_tokens') throw Object.assign(new Error('truncated'), { code: 'truncated' });
  const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  return { result: JSON.parse(text), model: response.model };
}
// Google Gemini API (REST, no extra library). Structured output with the same JSON schema; if the
// API refuses the schema, one retry asks for JSON with the schema written into the prompt instead.
async function callGemini(spec, inPrompt) {
  const base = (process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com').replace(/\/$/, '');
  const url = base + '/v1beta/models/' + encodeURIComponent(model()) + ':generateContent';
  const gen = { responseMimeType: 'application/json', maxOutputTokens: 8192, temperature: 0.2 };
  if (!inPrompt) gen.responseJsonSchema = spec.schema;
  const body = inPrompt
    ? { contents: [{ role: 'user', parts: [{ text: spec.inPrompt }] }], generationConfig: gen }
    : { systemInstruction: { parts: [{ text: spec.system }] }, contents: [{ role: 'user', parts: [{ text: spec.user }] }], generationConfig: gen };
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 90000);
  let r, b;
  try {
    r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY }, body: JSON.stringify(body), signal: ctl.signal });
    b = await r.json().catch(() => ({}));
  } catch (e) { throw Object.assign(new Error('network'), { code: e.name === 'AbortError' ? 'timeout' : 'network_error' }); } finally { clearTimeout(timer); }
  if (!r.ok) {
    const msg = String((b.error && b.error.message) || '');
    if (r.status === 400 && !inPrompt && /schema|response_?json_?schema|Unknown name|Invalid JSON payload/i.test(msg) && !/API key/i.test(msg)) return callGemini(spec, true);
    const code = /API key/i.test(msg) || r.status === 401 || r.status === 403 ? 'not_authorised' : r.status === 429 ? 'rate_limited' : r.status === 404 ? 'model_not_found' : 'api_error_' + r.status;
    throw Object.assign(new Error(msg || code), { code });
  }
  if (b.promptFeedback && b.promptFeedback.blockReason) throw Object.assign(new Error('refused'), { code: 'refused' });
  const c = (b.candidates || [])[0] || {};
  if (c.finishReason === 'MAX_TOKENS') throw Object.assign(new Error('truncated'), { code: 'truncated' });
  if (['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII', 'RECITATION'].includes(c.finishReason)) throw Object.assign(new Error('refused'), { code: 'refused' });
  const text = ((c.content && c.content.parts) || []).filter((p) => !p.thought && typeof p.text === 'string').map((p) => p.text).join('').trim()
    .replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  if (!text) throw Object.assign(new Error('empty'), { code: 'bad_output' });
  return { result: JSON.parse(text), model: b.modelVersion || model() };
}
function complete(spec) { return provider() === 'gemini' ? callGemini(spec) : callClaude(spec); }

// Voice capture at triage: the note is turned into proposed answers (the health worker checks each one).
// Phone numbers are removed first; the app asks health workers not to say names in the note.
const V = require(path.join(__dirname, '..', '..', 'prototype', 'voice.js'));
function rules() { return require('./shared').BASE_RULES; }
async function voice(transcript, assessedYmd) {
  const note = SH.scrub(String(transcript || ''), 12000);
  const day = /^\d{4}-\d{2}-\d{2}$/.test(assessedYmd || '') ? assessedYmd : new Date().toISOString().slice(0, 10);
  const R = rules();
  try {
    let raw;
    if (provider() === 'mock') raw = V.mockAI(note, R, day);
    else {
      const prompt = V.buildPrompt(note, R, day);
      raw = (await complete({ system: 'You extract triage form answers from a clinical note and reply with JSON only.', user: prompt, schema: V.schema(R), inPrompt: prompt })).result;
    }
    return Object.assign({ status: 'ok', model: model(), at: new Date().toISOString() }, V.validate(raw, R));
  } catch (e) {
    if (provider() === 'gemini') console.error('Gemini: ' + (e.code || '') + ' ' + e.message);
    return { status: 'error', model: model(), error: errorCode(e), at: new Date().toISOString() };
  }
}

function errorCode(e) {
  if (e instanceof Anthropic.RateLimitError) return 'rate_limited';
  if (e instanceof Anthropic.AuthenticationError) return 'not_authorised';
  if (e instanceof Anthropic.APIError) return 'api_error_' + (e.status || '');
  if (e instanceof SyntaxError) return 'bad_output';
  return e.code || 'error';
}
// One task, one answer: { status: 'ok', model, ...result } or { status: 'error', error }.
async function run(task, payload, lang, ctx) {
  try {
    const p = provider();
    const out = p === 'mock' ? { result: SH.mock(task, payload), model: 'mock' } : await complete(taskSpec(task, payload, lang));
    return Object.assign({ status: 'ok', model: out.model, at: new Date().toISOString() }, SH.clean(task, out.result, ctx));
  } catch (e) {
    if (provider() === 'gemini') console.error('Gemini: ' + (e.code || '') + ' ' + e.message);
    return { status: 'error', model: model(), error: errorCode(e), at: new Date().toISOString() };
  }
}

async function loadSource(pool, alert) {
  const col = alert.source === 'rumour' ? 'rumours' : (alert.source === 'reco' ? 'reports' : null);
  if (!col || !alert.source_ref) return null;
  const r = await pool.query('SELECT data FROM records WHERE collection = $1 AND id = $2', [col, alert.source_ref]);
  return r.rows[0] ? r.rows[0].data : null;
}

// Analyse one community report or rumour and store the suggestion.
async function analyse(pool, alertId, lang) {
  const r = await pool.query("SELECT data FROM records WHERE collection = 'queue' AND id = $1", [alertId]);
  const alert = r.rows[0] && r.rows[0].data;
  if (!alert) throw Object.assign(new Error('not_found'), { status: 404 });
  if (!SOURCES.includes(alert.source)) throw Object.assign(new Error('not_applicable'), { status: 400 });
  const item = SH.describeAlert(alert, await loadSource(pool, alert));
  const zone = alert.geo && alert.geo.zone;
  const rec = zone ? (await pool.query(
    "SELECT data FROM records WHERE collection = 'queue' AND id <> $1 AND zone = $2 AND data->>'source' = ANY($3) AND (data->>'submitted_at')::timestamptz > now() - interval '14 days' ORDER BY data->>'submitted_at' DESC LIMIT 30",
    [alertId, zone, SOURCES])).rows : [];
  const recent = [];
  for (const row of rec) recent.push(SH.describeAlert(row.data, await loadSource(pool, row.data)));
  const ids = {}; recent.forEach((x) => { ids[x.id] = true; });
  const s = await run('rumour', { item, recent }, lang, { recentIds: ids });
  const row = await pool.query(
    `INSERT INTO ai_suggestions (queue_id, zone, status, model, result, error, created_at) VALUES ($1,$2,$3,$4,$5,$6, now())
     ON CONFLICT (queue_id) DO UPDATE SET status = $3, model = $4, result = $5, error = $6, created_at = now(), feedback = NULL, feedback_by = NULL, feedback_at = NULL
     RETURNING queue_id, status, model, result, error, created_at, feedback`,
    [alertId, zone || null, s.status, s.model, s.status === 'ok' ? s : null, s.error || null]);
  return toClient(row.rows[0]);
}

function toClient(row) {
  return Object.assign({ queue_id: row.queue_id, status: row.status, model: row.model, at: row.created_at, error: row.error || null, feedback: row.feedback || null }, row.result || {});
}

// Background: new community reports and rumours are analysed one at a time after they arrive.
const pending = []; let busy = false;
function schedule(pool, cfg, alerts) {
  if (!enabled(cfg)) return;
  alerts.filter((a) => a && SOURCES.includes(a.source)).forEach((a) => { if (!pending.includes(a.id)) pending.push(a.id); });
  if (busy) return;
  busy = true;
  (async () => {
    while (pending.length) {
      const id = pending.shift();
      try {
        const done = await pool.query("SELECT 1 FROM ai_suggestions WHERE queue_id = $1 AND status = 'ok'", [id]);
        if (!done.rowCount) await analyse(pool, id, cfg.ai_language || 'en');
      } catch (e) { console.error('AI analysis failed for ' + id + ': ' + e.message); }
    }
    busy = false;
  })();
}

// Briefs and laboratory checks: the app sends counts or a pseudonymised record; phone numbers inside
// any text are removed again here before anything leaves the server.
function sanitise(v, depth) {
  if (depth > 6) return null;
  if (typeof v === 'string') return SH.scrub(v, 2000);
  if (Array.isArray(v)) return v.slice(0, 200).map((x) => sanitise(x, depth + 1));
  if (v && typeof v === 'object') { const o = {}; Object.keys(v).slice(0, 200).forEach((k) => { if (!/name|phone|contact|email/i.test(k)) o[k] = sanitise(v[k], depth + 1); }); return o; }
  return typeof v === 'number' || typeof v === 'boolean' || v === null ? v : null;
}
async function assist(task, payload, lang) { return run(task, sanitise(payload, 0), lang); }

module.exports = { provider, model, enabled, voice, analyse, schedule, toClient, assist, sanitise, MODEL, SOURCES, describe: SH.describeAlert, scrub: SH.scrub };
