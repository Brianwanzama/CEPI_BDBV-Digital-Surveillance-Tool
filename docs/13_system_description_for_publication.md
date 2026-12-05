# 13. System description for publication

This document describes the system in the form a methods section needs: what it is for, how it was designed, what data it collects, how the risk score and the alert workflow work, how access and privacy are handled, how it works without a network, and what has and has not been tested. It summarises the detailed documents (01 to 12) and points to them for each part. Text in square brackets marks information only the project team can supply.

A Word version, with a reference list and the full scoring table, is `docs/BDBV_system_description_for_publication.docx` (rebuilt with `node tools/build_publication_docx.js docs/BDBV_system_description_for_publication.docx`).

It describes the system as it stands in November 2026 (build v15), on synthetic data. Nothing here reports field results. The system has not yet been used with patients.

## 13.1 Purpose and setting

The Democratic Republic of the Congo declared an outbreak of Ebola disease caused by Bundibugyo virus (BDBV) on 15 May 2026, with Ituri as the epicentre (WHO Disease Outbreak News, 2026). A field assessment in Ituri reported that 66.7% of deaths in one 24-hour period occurred in the community, that 64.4% of contacts were followed, and that detection and referral were delayed (Muambangu Milambo et al., 2026). Early detection therefore depends on clinicians suspecting Ebola at first contact and on community signals (deaths, burials, clusters of illness) reaching surveillance teams quickly. See [01 §1.1](01_system_requirements.md).

The system is a decision-support and surveillance tool with two linked parts:

- **Facility triage (module A).** A nurse or clinician records the patient's symptoms and exposures. The tool returns a risk level (high, medium or low) with recommended actions. A high-risk result raises an alert to the facility and to zone surveillance.
- **Community surveillance (module B).** Community health workers (relais communautaires, RECO) report deaths, burials and illness. Any member of the public can report a rumour without an account. Each report goes to a verification list worked by surveillance officers.

Objectives and the measures proposed for each are in [01 §1.2](01_system_requirements.md). Diagnosis, an electronic medical record, case management in treatment centres and a laboratory information system are out of scope.

## 13.2 Design approach

Requirements came from the project brief and from review rounds with the project team. Each round produced a written assessment, a list of changes and a test run before deployment. [Describe who took part in the reviews (roles, number of people, institutions) and whether Ministry of Health staff reviewed the workflows.]

Four principles guided the design:

1. **Transparency over fitted models.** No triage score has been derived or validated for BDBV, so the score is a rule set whose points follow the strength of published evidence. It is not a statistical model ([03 §3.2](03_risk_scoring_framework.md)).
2. **The tool supports and the person decides.** The clinician can override the risk level. Lowering it needs a written reason. Surveillance officers decide on every community signal. AI output, where used, is a suggestion that is labelled as such.
3. **Work without a network.** Facilities and villages in Ituri often have no mobile data, so every frontline task works offline and is sent later.
4. **Collect the minimum.** Age is recorded as a range, not a date of birth. Names are seen only by clinical staff of the patient's facility.

Only synthetic data has been used. The server refuses to start in any data mode other than synthetic ([11 §11.2](11_backend_and_deployment.md)).

## 13.3 Users and roles

Ten roles are defined: RECO, nurse, clinician, surveillance officer, zone officer, laboratory staff, laboratory manager, facility head, decision-maker and system administrator. Each role sees its own menu and only the records within its scope: its own reports, its facility, its health zone, or everything with names removed. The full matrix is in [09 §9.4](09_v2_gap_analysis_and_design.md), and the path of each piece of information is in [12](12_information_flow_and_roles.md).

## 13.4 Data collected

The data dictionary is in [02](02_data_collection_framework.md). In summary:

- **Triage.** Identity and place: surname, first name, **age range** (0–9, 10–19 and so on up to 70+), sex, phone, occupation, addresses and the place down to village and facility. Clinical: onset date, measured temperature and 23 symptoms. Exposures in the 21 days before onset: 9 items, each with a date. Clinical judgement: the clinician's own risk level and the reason. Each item is answered yes, no or unknown, and unknown never counts as no.
- **Community report (RECO).** Counts for the period: deaths, unexplained deaths, burials, sick people and clusters. Each event is recorded with type, date, place and the deceased's age range, sex and occupation where known.
- **Public rumour.** Type of event, place, number ill or dead, and an optional name and phone number. The reporter may stay anonymous.
- **Laboratory.** Request, sample (type, collection, custody, referral laboratory), result and method, and approval by the laboratory manager.
- **Contacts.** Index case, exposure, daily follow-up for 21 days and referral for clinical assessment.

Age is collected as a range because an exact age or date of birth adds little to triage. Age carries no points in the score ([03 §3.6](03_risk_scoring_framework.md)). Ranges also make records harder to re-identify, and they match the age groups used on the dashboards. When the optional voice capture hears an age in years, it proposes the matching range.

## 13.5 Risk score

The score runs from 0 to 100 and has three capped domains: clinical (cap 45), exposure (cap 60) and geography (cap 10). Points follow four evidence tiers:

- **Tier A:** part of the WHO case or contact definition.
- **Tier B:** an independent predictor in at least two derivation studies, one of them in the DRC.
- **Tier C:** a single study or conflicting findings.
- **Tier D:** expert judgement.

A score of 70 or more is high risk, 50 to 69 medium and below 50 low. Both thresholds can be configured. Three minimum-category rules ("floors") can raise the level but never lower it:

- **F1, case definition.** Fever, bleeding or three or more compatible symptoms, together with a high-risk exposure within 21 days, gives high risk.
- **F2, haemorrhagic syndrome.** Fever with unexplained bleeding gives at least medium risk.
- **F3, unexplained death.** A death in an affected area, or after contact with a case or a sick person, gives high risk.

An exposure counts only if it is dated within the 21 days before onset. Community signals are shown beside the result but never added to the score. The rule set is versioned (currently 0.2.0-provisional) and stored with each assessment.

The derivation studies behind the tiers concern Zaire ebolavirus. The point values are an ordinal translation of evidence, not coefficients, and **must be calibrated on DRC BDBV data before any performance claim** ([03 §3.2–3.8](03_risk_scoring_framework.md), [08 phase 1](08_implementation_roadmap.md)). The server recomputes every score it receives and does not trust the value sent by the device.

## 13.6 Alerts, verification and laboratory

A high-risk result creates an alert for the facility's responsible clinician and the zone surveillance focal point. Medium-risk results go to a clinician review list. Every community report, public rumour and high-risk triage enters the **verification list**.

Each item on that list passes through recorded stages: received, acknowledged, assigned, verification started, outcome recorded and approved for the dashboard. Each stage stores who acted and when. Turnaround is measured against configurable targets. The provisional defaults are acknowledgement within 1 hour, the start of verification within 4 hours, verification within 24 hours and approval within 12 hours ([10](10_v2_implementation_status.md)). A 2-hour target for assignment was agreed but is not yet a separate measure.

Only approved items reach the public-health dashboard. Every figure on the dashboard opens the list of records it counts.

A clinician or a nurse can request a laboratory test, and so can the laboratory. Laboratory staff record the sample and enter the result. Only the laboratory manager approves and releases it. A positive or negative result then sets the case classification, and only laboratory roles can change that classification ([09](09_v2_gap_analysis_and_design.md), [12](12_information_flow_and_roles.md)).

## 13.7 Access, privacy and audit

- **Scope.** The server filters records by role, facility, zone and author before they leave it. Names, phone numbers and addresses are removed for roles that do not need them. Surveillance officers can reveal identities for an investigation only by giving a reason, and the reason is logged.
- **Passwords.** Passwords are stored as bcrypt hashes. Sign-in gives a time-limited token. A temporary password must be changed at first use.
- **Audit.** The audit log is append-only and enforced by the database. It records who viewed, changed, revealed or deleted what, and includes actions taken on the device while offline.
- **History.** Every change keeps the previous version of the record.
- **Corrections and deletion.** An entry can be deleted by its author, or by a supervisor within their scope:
  - surveillance and zone officers for community reports, rumours, verification items and contacts;
  - the facility head for assessments and alerts;
  - the laboratory manager for samples.

  A reason is always required. The record becomes a short marker on the server (who, when, why). Its previous version stays in the history, and every device removes it at its next update. Entries that only exist because of the deleted one go with it, such as a case's alert and its line on the verification list. A case with a laboratory result cannot be deleted.
- **Resetting the pilot.** The system administrator can erase all records, keeping accounts, configuration and the audit log. This needs their password and the word ERASE, and devices empty their copies at their next update.

## 13.8 Working without a network

The application is a web app installed through the browser. It keeps a full copy of the program on the device, so it opens without a network. It keeps the user's records on the device and sends unsent entries to the server as soon as it can, with no button to press. On the deployed system, open screens update every 30 seconds.

Text being typed is kept as a draft. It is not overwritten when new data arrive, and it survives a reload of the page. If two people change the same record, the first change sent wins and the second person is shown the server's version.

**Offline sign-in.** After someone has signed in once with a network on a device, they can sign in on that device without a network. The device stores a salted PBKDF2 hash of the password (150,000 iterations), never the password itself, for a configurable period (30 days by default; 0 turns offline sign-in off).

Entries made offline wait on the device. When the server answers again, the session is renewed with the password held in memory, or the person is asked for it again if the page was closed. The entries are then sent. A disabled account cannot be detected while offline, and this is a limitation.

**Other safeguards:**

- The screen locks after 30 minutes without use and unlocks with the account password, offline as well.
- Unsent entries are kept for their author when someone else signs in on a shared phone.
- A new version of the program reaches phones at the next opening, and the version number is shown on every page.

## 13.9 AI support

AI support is optional and switched on only when the server holds an API key. During testing it uses Google's Gemini API on its free tier, which is acceptable only because the data are synthetic: on that tier Google may use what is sent to improve its products. It is labelled as a suggestion wherever it appears, and it changes no record or decision.

- **Voice capture at triage.** A spoken or typed note is turned into proposed answers. The health worker checks and accepts each one, and AI-proposed answers are highlighted until confirmed. The questions the note did not answer are listed so that they can be asked. Without a network, a basic keyword extraction runs on the phone instead.
- **Community reports and rumours.** The AI gives a summary, possible duplicates, questions to ask the reporter and a suggested priority. The suggested priority is shown beside the rule-based priority.
- **Situation brief.** A short note is written from aggregated counts only.
- **Laboratory check.** Before approval, the AI checks a pseudonymised sample record (age range, sex, risk level, onset and signs) and reports possible issues.

Names, phone numbers and contact fields are removed before anything is sent, and phone numbers inside free text are scrubbed. The prompts and answer formats are in `prototype/ai-prompts.js`. The Ministry of Health will decide whether AI is used beyond testing.

**The AI functions have not been evaluated for accuracy or usefulness.** Automated tests use a fixed mock provider.

## 13.10 Technical implementation

| Part | Technology |
|---|---|
| Application | HTML, CSS and plain JavaScript with no framework, so the same files run offline, in the browser and in tests. The program is cached on the device for offline use, and data are kept in browser storage. |
| Languages | French, English and Kiswahili. The Kiswahili is a working translation that needs review by Congolese Kiswahili speakers. |
| Server | Node.js 20, Express 4.21, PostgreSQL (tested on 16), records stored as JSON documents with columns for scope and versioning |
| Geography | OCHA COD-AB boundaries: 26 provinces and 26 health zones of the pilot list, all matched by name ([boundaries report](boundaries_import_report.md)) |
| AI | Google Gemini API (testing phase, free tier, synthetic data only) or Anthropic Claude API, chosen by a server setting and called from the server only |
| Deployment | One Docker image serving the API and the app. Piloted on Render (free tier) from the project's GitHub repository. |
| Quality | Automated tests in GitHub Actions on every change |

The source code is in the project repository. [State the licence and whether the repository or an archived release (for example with a DOI) will be public for the paper.]

## 13.11 Testing done so far

These tests check that the software does what it was designed to do (verification). They are not an evaluation of accuracy, usability or effect on detection.

| Test suite | What it checks | Result (29 November 2026) |
|---|---|---|
| `backend` (27 tests) | Sign-in, scope by role, removal of names, server recomputing the score, write permissions, laboratory release by the manager only, verification stages, versions and conflicts, incremental sync, accounts, AI by role, deleting entries, erasing all records, voice capture on the server | 27/27 pass |
| `scoring` | Floors, the 21-day window, domain caps, overrides, community signals kept apart, early-warning signals | 16/16 pass |
| `voice` | Keyword extraction in three languages, negation, dates, checking AI replies | 9/9 pass |
| `i18n` | Every frontline screen has Kiswahili text | pass |
| `e2e`, `e2e_v2` | All roles in the browser: triage, alerts, RECO reports offline then sent, public rumour through to dashboard approval, contacts, laboratory | pass (19 checks in v2) |
| `e2e_server`, `e2e_flow` | Several people at once on a running server: information reaches the next person without anyone pressing Sync | pass (10 and 11 checks) |
| `e2e_phase1` | Phone use: refresh keeps the session and typed text, the 30-minute lock, unsent entries kept on a shared phone | 8/8 pass |
| `e2e_dashboard_ai` | Dashboard figures open exactly the records counted, the actions menu on each alert, AI functions with the mock provider | 9/9 pass |
| `e2e_offline_flow` | Every sender works with the network cut (public reporter, RECO, nurse, clinician, laboratory, surveillance); when it returns, each entry reaches the intended people without anyone pressing Sync | 12/12 pass |
| `e2e_v3` | Phone Back button, age range at triage, deleting entries, offline sign-in with mobile data off, erasing all records | 8/8 pass |
| `boundaries`, `version` | Boundary import, matching version names | pass |

All tests use synthetic data. Commands are listed in [11 §11.7](11_backend_and_deployment.md).

## 13.12 Limitations

- The score has not been calibrated or validated, and its thresholds and points are provisional. Performance figures from Zaire ebolavirus studies should not be quoted as if they applied to this score.
- Only synthetic data has been used. Hosting for real data needs approval of the data protection arrangements, a server in an approved location, encrypted storage on devices and a data-sharing agreement with the Ministry.
- SMS and telephone reporting are not built yet. Reporting needs a smartphone, or a computer for the public form.
- The Kiswahili translation and the national case definition used in floor F1 need confirmation by the Ministry and Congolese Kiswahili speakers.
- Offline sign-in cannot know whether an account was disabled since the last connection. The configurable period limits this risk.
- The AI functions have not been evaluated.
- The free hosting tier sleeps when unused, so the first visit after a quiet period can take about a minute.

## 13.13 Before and during a field evaluation

The roadmap ([08](08_implementation_roadmap.md)) proposes four steps:

1. Governance and alignment with the Ministry of Health and national platforms (DHIS2, Go.Data, INRB).
2. Retrospective calibration of the score on line lists of suspected and confirmed BDBV cases.
3. Usability testing with nurses, RECO and surveillance officers.
4. A pilot in selected health zones.

The measures in [01 §1.2](01_system_requirements.md) can serve as outcome measures:

- the share of eligible patients triaged;
- the share of laboratory-confirmed cases classified high or medium risk at first contact;
- the time from a high-risk result to acknowledgement;
- RECO reporting completeness and timeliness;
- the share of signals verified within 24 hours.

The system already records the timestamps these measures need.

Reporting guidelines that may apply:

- **iCHECK-DH** (Guidelines and Checklist for the Reporting on Digital Health Implementations), for describing the implementation;
- **TRIPOD+AI**, once the score is calibrated or validated as a prediction rule;
- **CONSORT-EHEALTH**, if the pilot is a trial.

[Add ethics approval, data protection approval and funding statements.]

## 13.14 Where things are in the repository

| Topic | File |
|---|---|
| Requirements, objectives, roles | `docs/01_system_requirements.md` |
| Data dictionary | `docs/02_data_collection_framework.md` |
| Risk score and evidence | `docs/03_risk_scoring_framework.md`, `prototype/rules.js`, `prototype/scoring.js` |
| Alerts and actions | `docs/04_alert_decision_framework.md` |
| Architecture | `docs/05_system_architecture.md`, `docs/09_v2_gap_analysis_and_design.md` |
| Dashboards | `docs/06_dashboard_design.md` |
| Roadmap | `docs/08_implementation_roadmap.md` |
| Status, tests, version history | `docs/10_v2_implementation_status.md` |
| Server, hosting, security settings | `docs/11_backend_and_deployment.md`, `backend/src/` |
| Information flow by role | `docs/12_information_flow_and_roles.md` |
| Assumptions still to confirm | `docs/00_assumptions_and_open_questions.md` |
| References | `docs/references.md` |

## References cited here

- WHO. Disease Outbreak News: Ebola disease caused by Bundibugyo virus, Democratic Republic of the Congo. 2026. https://www.who.int/emergencies/disease-outbreak-news/item/2026-DON602
- Muambangu Milambo et al. 2026. Field assessment in Ituri (full reference in `docs/references.md`).
- Studies behind the score's evidence tiers: see the table in `docs/03_risk_scoring_framework.md` §3.2 and `docs/references.md`.
