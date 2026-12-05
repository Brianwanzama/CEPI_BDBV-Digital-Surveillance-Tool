// Builds docs/BDBV_system_description_for_publication.docx, the Word version of docs/13.
//   node tools/build_publication_docx.js docs/BDBV_system_description_for_publication.docx   (needs the docx npm package)
// The scoring appendix is generated from prototype/rules.js, so it matches the running system.
const fs = require('fs');
const path = require('path');
const {
  Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, ShadingType,
  AlignmentType, LevelFormat, HeadingLevel, Footer, PageNumber, BorderStyle, ExternalHyperlink,
  TableOfContents, PageBreak
} = require('docx');

const ROOT = path.join(__dirname, '..');
global.window = {};
require(path.join(ROOT, 'prototype/rules.js'));
const R = global.window.BDBV_RULES;

const FONT = 'Calibri';
const NAVY = '0E3553';
const CONTENT = 9026; // A4 width 11906 minus two 1-inch margins

// ---- inline text: **bold**, `code`, [placeholder] (highlighted) ----
function runs(text, base) {
  base = base || {};
  const out = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\[[A-Z][^\]]{12,}\])/g;
  let last = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(new TextRun(Object.assign({ text: text.slice(last, m.index) }, base)));
    const t = m[0];
    if (t.startsWith('**')) out.push(new TextRun(Object.assign({ text: t.slice(2, -2) }, base, { bold: true })));
    else if (t.startsWith('`')) out.push(new TextRun(Object.assign({ text: t.slice(1, -1) }, base, { font: 'Consolas', size: (base.size || 22) - 2 })));
    else out.push(new TextRun(Object.assign({ text: t }, base, { shading: { type: ShadingType.CLEAR, color: 'auto', fill: 'FFF2A8' } })));
    last = m.index + t.length;
  }
  if (last < text.length) out.push(new TextRun(Object.assign({ text: text.slice(last) }, base)));
  return out;
}
const P = (text, opts) => new Paragraph(Object.assign({ children: runs(text), spacing: { after: 120, line: 276 } }, opts || {}));
const H1 = (text) => new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun(text)] });
const H2 = (text) => new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun(text)] });
const bullets = (items, level) => items.map((t) => new Paragraph({ numbering: { reference: 'bullets', level: level || 0 }, children: runs(t), spacing: { after: 60, line: 276 } }));
let numInstance = 0;
const numbered = (items) => { numInstance++; return items.map((t) => new Paragraph({ numbering: { reference: 'numbers', level: 0, instance: numInstance }, children: runs(t), spacing: { after: 60, line: 276 } })); };
const caption = (text) => new Paragraph({ children: [new TextRun({ text, bold: true, size: 20, color: NAVY })], spacing: { before: 200, after: 80 }, keepNext: true });
const note = (text) => new Paragraph({ children: runs(text, { size: 18, italics: true, color: '555555' }), spacing: { before: 60, after: 200 } });

const border = { style: BorderStyle.SINGLE, size: 4, color: 'BFC9D4' };
const borders = { top: border, bottom: border, left: border, right: border };
function table(head, rows, widths, opts) {
  opts = opts || {};
  const total = widths.reduce((s, w) => s + w, 0);
  const cell = (text, w, isHead) => new TableCell({
    borders, width: { size: w, type: WidthType.DXA },
    shading: isHead ? { fill: 'E6EEF6', type: ShadingType.CLEAR, color: 'auto' } : undefined,
    margins: { top: 60, bottom: 60, left: 100, right: 100 },
    children: [new Paragraph({ children: runs(String(text), { size: opts.size || 19, bold: isHead || undefined }), spacing: { after: 0 } })]
  });
  return new Table({
    width: { size: total, type: WidthType.DXA }, columnWidths: widths,
    rows: [new TableRow({ tableHeader: true, children: head.map((h, i) => cell(h, widths[i], true)) })]
      .concat(rows.map((r) => new TableRow({ cantSplit: true, children: r.map((c, i) => cell(c, widths[i], false)) })))
  });
}
const spacer = () => new Paragraph({ children: [], spacing: { after: 120 } });

// ---------------- content ----------------
const body = [];
const add = (...x) => x.forEach((y) => Array.isArray(y) ? body.push(...y) : body.push(y));

// Title block
add(
  new Paragraph({ children: [new TextRun({ text: 'BDBV Triage and Surveillance Tool', bold: true, size: 40, color: NAVY, font: FONT })], spacing: { after: 80 } }),
  new Paragraph({ children: [new TextRun({ text: 'System description for publication', size: 30, color: NAVY, font: FONT })], spacing: { after: 240 },
    border: { bottom: { style: BorderStyle.SINGLE, size: 8, color: '8A1C2F', space: 6 } } }),
  P('Version: November 2026 (build v15). Status: draft for the methods section. Data: synthetic only.'),
  P('[Authors, affiliations and corresponding author to be added.]'),
  P('This document describes the system in the form a methods section needs: what it is for, how it was designed, what data it collects, how the risk score and the alert workflow work, how access and privacy are handled, how it works without a network, and what has and has not been tested. Nothing here reports field results. The system has not yet been used with patients.'),
  P('References such as “doc 03 §3.2” point to the detailed documents in the docs folder of the project repository. Text highlighted in yellow marks information only the project team can supply.'),
);

add(H1('1. Purpose and setting'),
  P('The Democratic Republic of the Congo declared an outbreak of Ebola disease caused by Bundibugyo virus (BDBV) on 15 May 2026, with Ituri as the epicentre (World Health Organization, 2026). A field assessment in Ituri reported that 66.7% of deaths in one 24-hour period occurred in the community, that 64.4% of contacts were followed, and that detection and referral were delayed (Muambangu Milambo et al., 2026). Early detection therefore depends on clinicians suspecting Ebola at first contact and on community signals (deaths, burials, clusters of illness) reaching surveillance teams quickly (doc 01 §1.1).'),
  P('The system is a decision-support and surveillance tool with two linked parts:'),
  bullets([
    '**Facility triage (module A).** A nurse or clinician records the patient’s symptoms and exposures. The tool returns a risk level (high, medium or low) with recommended actions. A high-risk result raises an alert to the facility and to zone surveillance.',
    '**Community surveillance (module B).** Community health workers (relais communautaires, RECO) report deaths, burials and illness. Any member of the public can report a rumour without an account. Each report goes to a verification list worked by surveillance officers.'
  ]),
  P('Objectives and the measures proposed for each are in doc 01 §1.2. Diagnosis, an electronic medical record, case management in treatment centres and a laboratory information system are out of scope.'));

add(H1('2. Design approach'),
  P('Requirements came from the project brief and from review rounds with the project team. Each round produced a written assessment, a list of changes and a test run before deployment. [Describe who took part in the reviews (roles, number of people, institutions) and whether Ministry of Health staff reviewed the workflows.]'),
  P('Four principles guided the design:'),
  numbered([
    '**Transparency over fitted models.** No triage score has been derived or validated for BDBV, so the score is a rule set whose points follow the strength of published evidence. It is not a statistical model (doc 03 §3.2).',
    '**The tool supports and the person decides.** The clinician can override the risk level. Lowering it needs a written reason. Surveillance officers decide on every community signal. AI output, where used, is a suggestion that is labelled as such.',
    '**Work without a network.** Facilities and villages in Ituri often have no mobile data, so every frontline task works offline and is sent later.',
    '**Collect the minimum.** Age is recorded as a range, not a date of birth. Names are seen only by clinical staff of the patient’s facility.'
  ]),
  P('Only synthetic data has been used. The server refuses to start in any data mode other than synthetic (doc 11 §11.2).'));

add(H1('3. Users and roles'),
  P('Ten roles are defined. Each role sees its own menu and only the records within its scope. The full matrix is in doc 09 §9.4, and the path of each piece of information is in doc 12.'),
  caption('Table 1. Roles and what each can see'),
  table(['Role', 'Main tasks', 'Records visible'], [
    ['RECO (community health worker)', 'Weekly and immediate community reports; public rumours', 'Own reports and their verification status'],
    ['Nurse, clinician', 'Triage, alerts, laboratory requests, contacts referred for assessment', 'Patients of their facility, with names'],
    ['Facility head', 'Oversight of the facility’s alerts and reviews', 'Facility records'],
    ['Surveillance officer, zone officer', 'Verification list, contacts, dashboards', 'All records (zone officer: own zone), names removed; identities revealed only with a logged reason'],
    ['Laboratory staff, laboratory manager', 'Samples and results; the manager approves and releases results', 'Laboratory requests and the case details needed, names removed'],
    ['Decision-maker', 'Dashboards', 'Approved, aggregated information'],
    ['System administrator', 'Accounts, configuration, audit log', 'No case records']
  ], [2500, 3400, 3126]),
  spacer());

add(H1('4. Data collected'),
  P('The data dictionary is in doc 02. In summary:'),
  bullets([
    '**Triage.** Identity and place: surname, first name, **age range** (0–9, 10–19 and so on up to 70+), sex, phone, occupation, addresses and the place down to village and facility. Clinical: onset date, measured temperature and 23 symptoms. Exposures in the 21 days before onset: 9 items, each with a date. Clinical judgement: the clinician’s own risk level and the reason. Each item is answered yes, no or unknown, and unknown never counts as no.',
    '**Community report (RECO).** Counts for the period: deaths, unexplained deaths, burials, sick people and clusters. Each event is recorded with type, date, place and the deceased’s age range, sex and occupation where known.',
    '**Public rumour.** Type of event, place, number ill or dead, and an optional name and phone number. The reporter may stay anonymous.',
    '**Laboratory.** Request, sample (type, collection, custody, referral laboratory), result and method, and approval by the laboratory manager.',
    '**Contacts.** Index case, exposure, daily follow-up for 21 days and referral for clinical assessment.'
  ]),
  P('Age is collected as a range because an exact age or date of birth adds little to triage. Age carries no points in the score (doc 03 §3.6). Ranges also make records harder to re-identify, and they match the age groups used on the dashboards. When the optional voice capture hears an age in years, it proposes the matching range.'));

add(H1('5. Risk score'),
  P('The score runs from 0 to 100 and has three capped domains. Points follow four evidence tiers (Table 2). The full list of items with their points is in Appendix A.'),
  caption('Table 2. Structure of the score (rule set ' + R.version + ')'),
  table(['Element', 'Rule'], [
    ['Domains and caps', 'Clinical signs (cap ' + R.domains.clinical.cap + '), exposures in the ' + R.exposure_window_days + ' days before onset (cap ' + R.domains.exposure.cap + '), geographical context (cap ' + R.domains.geography.cap + '). Score = sum of the capped domains, at most 100.'],
    ['Evidence tiers', 'A: part of the WHO case or contact definition. B: independent predictor in at least two derivation studies, one of them in the DRC. C: a single study or conflicting findings. D: expert judgement.'],
    ['Risk levels', 'High risk: ' + R.thresholds.red + ' or more. Medium risk: ' + R.thresholds.amber + ' to ' + (R.thresholds.red - 1) + '. Low risk: below ' + R.thresholds.amber + '. Both thresholds can be configured.'],
    ['Floor F1, case definition', 'Fever, bleeding or three or more compatible symptoms, together with a high-risk exposure within 21 days: high risk.'],
    ['Floor F2, haemorrhagic syndrome', 'Fever with unexplained bleeding: at least medium risk.'],
    ['Floor F3, unexplained death', 'A death in an affected area, or after contact with a case or a sick person: high risk.'],
    ['Clinician override', 'Raising the level needs no permission. Lowering it needs a written reason and is flagged for review.'],
    ['Community signals', 'Shown beside the result, never added to the score.']
  ], [2600, 6426]),
  spacer(),
  P('Floors can raise the level but never lower it. An exposure counts only if it is dated within the 21 days before onset. The rule set is versioned and stored with each assessment. The server recomputes every score it receives and does not trust the value sent by the device.'),
  P('The derivation studies behind the tiers concern Zaire ebolavirus (Table 3). The point values are an ordinal translation of that evidence, not coefficients, and **must be calibrated on DRC BDBV data before any performance claim** (doc 03 §3.2–3.8; doc 08, phase 1).'),
  caption('Table 3. Published triage scores used to set the evidence tiers (all Zaire ebolavirus)'),
  table(['Study', 'Setting and size', 'Predictors retained', 'Reported performance'], [
    ['Tshomba et al., 2022', 'DRC (North Kivu and Ituri, 2018–20); 10,432 suspects, 651 cases; GeneXpert', 'Fatigue, difficulty swallowing, red eyes, gingival bleeding, haematemesis, confusion, haemoptysis, contact with a case', 'WHO definition alone: sensitivity 61.6%, specificity 76.4%. Extended score: AUROC 0.88'],
    ['Yango et al., 2024', 'Beni transit centre, DRC; 3,698 patients, 15.4% positive; RT-PCR', 'Asthenia, sore throat, conjunctivitis, bleeding gums, haematemesis, contact with a sick person, traditional healer', 'AUROC 0.764; external validation 0.766'],
    ['Hartley et al., 2017', 'Sierra Leone; 566 patients', 'Sick contact, conjunctivitis, diarrhoea, referral time, pyrexia, dysphagia, haemorrhage', 'Discrimination 89%'],
    ['Levine et al., 2015', 'Liberia; 382 patients', 'Sick contact, diarrhoea, loss of appetite, muscle pain, difficulty swallowing, absence of abdominal pain', 'AUROC 0.75'],
    ['Loubet et al., 2016', 'Guinea; 145 patients', 'Temperature above 38.5 °C, anorexia, epidemiological risk factor', 'AUC 0.85'],
    ['Kebela et al., 2026', 'DRC, 10th outbreak; 450 patients; RT-PCR', 'Vomiting, anorexia, abdominal pain, muscle pain', 'Sensitivity 82.4%, specificity 33.7%']
  ], [1700, 2300, 3000, 2026]),
  note('Figures as summarised in doc 03 §3.2 from abstracts. Check each against the full text before submission.'));

add(H1('6. Alerts, verification and laboratory'),
  P('A high-risk result creates an alert for the facility’s responsible clinician and the zone surveillance focal point. Medium-risk results go to a clinician review list. Every community report, public rumour and high-risk triage enters the **verification list**.'),
  P('Each item on that list passes through recorded stages: received, acknowledged, assigned, verification started, outcome recorded and approved for the dashboard. Each stage stores who acted and when. Turnaround is measured against configurable targets. The provisional defaults are acknowledgement within 1 hour, the start of verification within 4 hours, verification within 24 hours and approval within 12 hours (doc 10). A 2-hour target for assignment was agreed but is not yet a separate measure.'),
  P('Only approved items reach the public-health dashboard. Every figure on the dashboard opens the list of records it counts.'),
  P('A clinician or a nurse can request a laboratory test, and so can the laboratory. Laboratory staff record the sample and enter the result. Only the laboratory manager approves and releases it. A positive or negative result then sets the case classification, and only laboratory roles can change that classification (doc 09; doc 12).'));

add(H1('7. Access, privacy and audit'),
  bullets([
    '**Scope.** The server filters records by role, facility, zone and author before they leave it. Names, phone numbers and addresses are removed for roles that do not need them. Surveillance officers can reveal identities for an investigation only by giving a reason, and the reason is logged.',
    '**Passwords.** Passwords are stored as bcrypt hashes. Sign-in gives a time-limited token (12 hours by default). A temporary password must be changed at first use.',
    '**Audit.** The audit log is append-only and enforced by the database. It records who viewed, changed, revealed or deleted what, and includes actions taken on the device while offline.',
    '**History.** Every change keeps the previous version of the record.',
    '**Corrections and deletion.** An entry can be deleted by its author, or by a supervisor within their scope:'
  ]),
  bullets([
    'surveillance and zone officers for community reports, rumours, verification items and contacts;',
    'the facility head for assessments and alerts;',
    'the laboratory manager for samples.'
  ], 1),
  P('A reason is always required. The record becomes a short marker on the server (who, when, why). Its previous version stays in the history, and every device removes it at its next update. Entries that only exist because of the deleted one go with it, such as a case’s alert and its line on the verification list. A case with a laboratory result cannot be deleted.', { indent: { left: 720 } }),
  bullets(['**Resetting the pilot.** The system administrator can erase all records, keeping accounts, configuration and the audit log. This needs their password and the word ERASE, and devices empty their copies at their next update.']));

add(H1('8. Working without a network'),
  P('The application is a web app installed through the browser. It keeps a full copy of the program on the device, so it opens without a network. It keeps the user’s records on the device and sends unsent entries to the server as soon as it can, with no button to press. On the deployed system, open screens update every 30 seconds.'),
  P('Text being typed is kept as a draft. It is not overwritten when new data arrive, and it survives a reload of the page. If two people change the same record, the first change sent wins and the second person is shown the server’s version.'),
  P('**Offline sign-in.** After someone has signed in once with a network on a device, they can sign in on that device without a network. The device stores a salted PBKDF2 hash of the password (150,000 iterations), never the password itself, for a configurable period (30 days by default; 0 turns offline sign-in off).'),
  P('Entries made offline wait on the device. When the server answers again, the session is renewed with the password held in memory, or the person is asked for it again if the page was closed. The entries are then sent. A disabled account cannot be detected while offline, and this is a limitation.'),
  P('**Other safeguards:**'),
  bullets([
    'The screen locks after 30 minutes without use and unlocks with the account password, offline as well.',
    'Unsent entries are kept for their author when someone else signs in on a shared phone.',
    'A new version of the program reaches phones at the next opening, and the version number is shown on every page.'
  ]));

add(H1('9. AI support'),
  P('AI support is optional and switched on only when the server holds an API key. During testing it uses Google’s Gemini API on its free tier, which is acceptable only because the data are synthetic: on that tier Google may use what is sent to improve its products. It is labelled as a suggestion wherever it appears, and it changes no record or decision.'),
  bullets([
    '**Voice capture at triage.** A spoken or typed note is turned into proposed answers. The health worker checks and accepts each one, and AI-proposed answers are highlighted until confirmed. The questions the note did not answer are listed so that they can be asked. Without a network, a basic keyword extraction runs on the phone instead.',
    '**Community reports and rumours.** The AI gives a summary, possible duplicates, questions to ask the reporter and a suggested priority. The suggested priority is shown beside the rule-based priority.',
    '**Situation brief.** A short note is written from aggregated counts only.',
    '**Laboratory check.** Before approval, the AI checks a pseudonymised sample record (age range, sex, risk level, onset and signs) and reports possible issues.'
  ]),
  P('Names, phone numbers and contact fields are removed before anything is sent, and phone numbers inside free text are scrubbed. The prompts and answer formats are in `prototype/ai-prompts.js`. The Ministry of Health will decide whether AI is used beyond testing.'),
  P('**The AI functions have not been evaluated for accuracy or usefulness.** Automated tests use a fixed mock provider.'));

add(H1('10. Technical implementation'),
  caption('Table 4. Components'),
  table(['Part', 'Technology'], [
    ['Application', 'HTML, CSS and plain JavaScript with no framework, so the same files run offline, in the browser and in tests. The program is cached on the device for offline use, and data are kept in browser storage.'],
    ['Languages', 'French, English and Kiswahili. The Kiswahili is a working translation that needs review by Congolese Kiswahili speakers.'],
    ['Server', 'Node.js 20, Express 4.21, PostgreSQL (tested on 16); records stored as JSON documents with columns for scope and versioning'],
    ['Geography', 'OCHA COD-AB boundaries: 26 provinces and 26 health zones of the pilot list, all matched by name (boundary import report)'],
    ['AI', 'Google Gemini API (testing phase, free tier, synthetic data only) or Anthropic Claude API, chosen by a server setting and called from the server only'],
    ['Deployment', 'One Docker image serving the API and the app. Piloted on Render (free tier) from the project’s GitHub repository.'],
    ['Quality', 'Automated tests in GitHub Actions on every change']
  ], [2000, 7026]),
  spacer(),
  P('The source code is in the project repository. [State the licence and whether the repository or an archived release (for example with a DOI) will be public for the paper.]'));

add(H1('11. Testing done so far'),
  P('These tests check that the software does what it was designed to do (verification). They are not an evaluation of accuracy, usability or effect on detection. All tests use synthetic data; commands are listed in doc 11 §11.7.'),
  caption('Table 5. Automated tests (results of 29 November 2026)'),
  table(['Test suite', 'What it checks', 'Result'], [
    ['Server API (27 tests)', 'Sign-in, scope by role, removal of names, server recomputing the score, write permissions, laboratory release by the manager only, verification stages, versions and conflicts, incremental sync, accounts, AI by role, deleting entries, erasing all records', '27/27 pass'],
    ['Scoring engine', 'Floors, the 21-day window, domain caps, overrides, community signals kept apart, early-warning signals', '16/16 pass'],
    ['Voice extraction', 'Keyword extraction in three languages, negation, dates, checking AI replies', '9/9 pass'],
    ['Translation coverage', 'Every frontline screen has Kiswahili text', 'Pass'],
    ['Browser, offline app', 'All roles: triage, alerts, RECO reports offline then sent, public rumour through to dashboard approval, contacts, laboratory', 'Pass (19 checks in version 2)'],
    ['Browser, several users on a server', 'Information reaches the next person without anyone pressing Sync', 'Pass (10 and 11 checks)'],
    ['Browser, phone use', 'Refresh keeps the session and typed text, the 30-minute lock, unsent entries kept on a shared phone', '8/8 pass'],
    ['Browser, dashboards and AI', 'Dashboard figures open exactly the records counted, the actions menu on each alert, AI functions with the mock provider', '9/9 pass'],
    ['Browser, offline end to end', 'Every sender works with the network cut (public reporter, RECO, nurse, clinician, laboratory, surveillance); when it returns, each entry reaches the intended people without anyone pressing Sync', '12/12 pass'],
    ['Browser, latest changes', 'Phone Back button, age range at triage, deleting entries, offline sign-in with mobile data off, erasing all records', '8/8 pass'],
    ['Boundaries, version', 'Boundary import, matching version names', 'Pass']
  ], [2300, 5126, 1600]),
  spacer());

add(H1('12. Limitations'),
  bullets([
    'The score has not been calibrated or validated, and its thresholds and points are provisional. Performance figures from Zaire ebolavirus studies should not be quoted as if they applied to this score.',
    'Only synthetic data has been used. Hosting for real data needs approval of the data protection arrangements, a server in an approved location, encrypted storage on devices and a data-sharing agreement with the Ministry.',
    'SMS and telephone reporting are not built yet. Reporting needs a smartphone, or a computer for the public form.',
    'The Kiswahili translation and the national case definition used in floor F1 need confirmation by the Ministry and Congolese Kiswahili speakers.',
    'Offline sign-in cannot know whether an account was disabled since the last connection. The configurable period limits this risk.',
    'The AI functions have not been evaluated.',
    'The free hosting tier sleeps when unused, so the first visit after a quiet period can take about a minute.'
  ]));

add(H1('13. Before and during a field evaluation'),
  P('The roadmap (doc 08) proposes four steps:'),
  numbered([
    'Governance and alignment with the Ministry of Health and national platforms (DHIS2, Go.Data, INRB).',
    'Retrospective calibration of the score on line lists of suspected and confirmed BDBV cases.',
    'Usability testing with nurses, RECO and surveillance officers.',
    'A pilot in selected health zones.'
  ]),
  P('The measures in doc 01 §1.2 can serve as outcome measures:'),
  bullets([
    'the share of eligible patients triaged;',
    'the share of laboratory-confirmed cases classified high or medium risk at first contact;',
    'the time from a high-risk result to acknowledgement;',
    'RECO reporting completeness and timeliness;',
    'the share of signals verified within 24 hours.'
  ]),
  P('The system already records the timestamps these measures need.'),
  P('Reporting guidelines that may apply:'),
  bullets([
    '**iCHECK-DH** (Perrin Franck et al., 2023), for describing the implementation;',
    '**TRIPOD+AI** (Collins et al., 2024), once the score is calibrated or validated as a prediction rule;',
    '**CONSORT-EHEALTH** (Eysenbach, 2011), if the pilot is a trial.'
  ]),
  P('[Add ethics approval, data protection approval and funding statements.]'));

add(H1('14. Where things are in the repository'),
  table(['Topic', 'File'], [
    ['Requirements, objectives, roles', '`docs/01_system_requirements.md`'],
    ['Data dictionary', '`docs/02_data_collection_framework.md`'],
    ['Risk score and evidence', '`docs/03_risk_scoring_framework.md`, `prototype/rules.js`, `prototype/scoring.js`'],
    ['Alerts and actions', '`docs/04_alert_decision_framework.md`'],
    ['Architecture', '`docs/05_system_architecture.md`, `docs/09_v2_gap_analysis_and_design.md`'],
    ['Dashboards', '`docs/06_dashboard_design.md`'],
    ['Roadmap', '`docs/08_implementation_roadmap.md`'],
    ['Status, tests, version history', '`docs/10_v2_implementation_status.md`'],
    ['Server, hosting, security settings', '`docs/11_backend_and_deployment.md`, `backend/src/`'],
    ['Information flow by role, deletion rights', '`docs/12_information_flow_and_roles.md`'],
    ['Assumptions still to confirm', '`docs/00_assumptions_and_open_questions.md`'],
    ['References', '`docs/references.md`']
  ], [3200, 5826]),
  spacer());

// References
const refs = [
  'Collins GS, Moons KGM, Dhiman P, et al. TRIPOD+AI statement: updated guidance for reporting clinical prediction models that use regression or machine learning methods. BMJ. 2024;385:e078378.',
  'Eysenbach G; CONSORT-EHEALTH Group. CONSORT-EHEALTH: improving and standardizing evaluation reports of web-based and mobile health interventions. J Med Internet Res. 2011;13(4):e126.',
  'Hartley MA, et al. Predicting Ebola infection: a malaria-sensitive triage score for Ebola virus disease. PLoS Negl Trop Dis. 2017.',
  'Kebela JK, et al. Validation of a Bayesian Ebola diagnostic model using data from the tenth epidemic of 2018 to 2020 in the DRC. Diagnostics. 2026.',
  'Levine AC, et al. Derivation and internal validation of the Ebola Prediction Score for risk stratification of patients with suspected Ebola virus disease. Ann Emerg Med. 2015.',
  'Loubet P, et al. Development of a prediction model for Ebola virus disease: a retrospective study in Nzérékoré Ebola Treatment Center, Guinea. Am J Trop Med Hyg. 2016.',
  'Muambangu Milambo JP, et al. Field investigation of the Bundibugyo Ebola virus disease outbreak in Ituri Province, DRC. Infectious Disease Reports. 2026.',
  'Perrin Franck C, Babington-Ashaye A, Dietrich D, et al. iCHECK-DH: Guidelines and Checklist for the Reporting on Digital Health Implementations. J Med Internet Res. 2023;25:e46694.',
  'Tshomba AO, et al. Development of Ebola virus disease prediction scores: screening tools for Ebola suspects at the triage-point during an outbreak. PLoS ONE. 2022.',
  'World Health Organization. Disease Outbreak News: Ebola disease caused by Bundibugyo virus, Democratic Republic of the Congo. 2026. https://www.who.int/emergencies/disease-outbreak-news/item/2026-DON602',
  'Yango J, et al. Development of a clinical prediction score for Ebola virus disease screening at triage centers in the Democratic Republic of the Congo. PLOS Glob Public Health. 2024.'
];
add(H1('References'),
  ...refs.map((r) => new Paragraph({ children: runs(r, { size: 20 }), spacing: { after: 100 }, indent: { left: 360, hanging: 360 } })),
  note('[Complete author lists, volumes, pages and DOIs, and check every quoted figure against the full text, before submission. Use the journal’s reference style.]'));

// Appendix A: scoring items, generated from the rule set
const DOM = { clinical: 'Clinical', exposure: 'Exposure', geography: 'Geography' };
const groupNote = Object.keys(R.groups).map((k) => R.groups[k].label_en + ': together at most ' + R.groups[k].cap + ' points').join('; ') + '.';
add(new Paragraph({ children: [new PageBreak()] }),
  H1('Appendix A. Items of the risk score (rule set ' + R.version + ')'),
  P('Generated from `prototype/rules.js`, the rule set the system runs. Items marked “proposed addition” are supported by the literature but were not in the original field list, and are flagged for the technical committee. Items with 0 points are collected for description or differential diagnosis.'),
  P('Groups of correlated symptoms are capped: ' + groupNote),
  table(['Domain', 'Item', 'Points', 'Tier', 'Rationale'],
    R.items.slice().sort((a, b) => ['clinical', 'exposure', 'geography'].indexOf(a.domain) - ['clinical', 'exposure', 'geography'].indexOf(b.domain) || b.points - a.points)
      .map((i) => [DOM[i.domain] || i.domain, i.label_en + (i.group ? ' (group: ' + i.group + ')' : ''), i.points, i.tier, i.rationale || '']),
    [1100, 2400, 700, 600, 4226], { size: 17 }));

// ---------------- document ----------------
const doc = new Document({
  creator: 'BDBV project',
  title: 'BDBV Triage and Surveillance Tool: system description for publication',
  styles: {
    default: { document: { run: { font: FONT, size: 22 } } },
    paragraphStyles: [
      { id: 'Heading1', name: 'Heading 1', basedOn: 'Normal', next: 'Normal', quickFormat: true,
        run: { font: FONT, size: 30, bold: true, color: NAVY }, paragraph: { spacing: { before: 320, after: 140 }, keepNext: true, outlineLevel: 0 } },
      { id: 'Heading2', name: 'Heading 2', basedOn: 'Normal', next: 'Normal', quickFormat: true,
        run: { font: FONT, size: 25, bold: true, color: NAVY }, paragraph: { spacing: { before: 240, after: 100 }, keepNext: true, outlineLevel: 1 } }
    ]
  },
  numbering: {
    config: [
      { reference: 'bullets', levels: [
        { level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 720, hanging: 360 } } } },
        { level: 1, format: LevelFormat.BULLET, text: '–', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 1440, hanging: 360 } } } }] },
      { reference: 'numbers', levels: [
        { level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 720, hanging: 360 } } } }] }
    ]
  },
  sections: [{
    properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1440, right: 1440, bottom: 1440, left: 1440 } } },
    footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [
      new TextRun({ text: 'BDBV Triage and Surveillance Tool: system description · page ', size: 16, color: '777777' }),
      new TextRun({ children: [PageNumber.CURRENT], size: 16, color: '777777' })] })] }) },
    children: body
  }]
});

Packer.toBuffer(doc).then((buf) => { fs.writeFileSync(process.argv[2], buf); console.log('written', process.argv[2], buf.length); });
