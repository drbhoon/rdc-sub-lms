# Kaushal automation: audit notes (2027-01-01)

Source: "Kaushal Model -2025.pptx" (Training\Kaushal\Scheme), Dr Bhoon's message of 2027-01-01, and the LMS as it stands.

## The model, as the slides state it

- **Objective:** multiskill plant staff (Batching, Materials, Technical) for productivity, growth, work-life balance
  in a 24x7 plant, a service culture, and succession planning.
- **Who (slide 3):** mandatory for all ON-ROLL PLANT employees in an operational role: PM, Operations, Production,
  Logistics, Material, Technical, BPO, PQI, and all trainees. Kaushal applies to RDC plants only.
  Added by Dr Bhoon: Batching Plant Operators on third party (TP) are included too.
- **Targets:**
  - everyone: Kaushal score 3.5 or more, otherwise confirmation and growth suffer;
  - everyone: turn Green in at least two functions in one year;
  - Cubs (campus batch GET/DET, not Sales): Green in all three within one year of joining;
  - Sales trainees (Cub or not): Green in Technical within one year.
- **Cub:** a trainee who joined in a campus batch, so several trainees share the same date of joining.
  **Colt:** Dr Bhoon's rule: any trainee on third party; or an on-roll trainee whose date of joining is shared by
  no more than 2 trainees (not campus). The slides name "COLT and COLT-T" but give no separate targets for them.
- **Colour per function (slide 5)**, on a score out of 30:
  - Green: 23-30, i.e. 76.7% or more, 5 marks (he confirmed 23 of 30 on 2027-01-01, not a strict 77%);
  - Yellow: 63% to under 76.7% (19-22), 3 marks;
  - Red: under 62% (0-18), 1 mark. Not taken counts as Red, 0/30 (the example sheet).
- **Kaushal score of a person** = average of the three marks (e.g. 5, 3, 1 gives 3.0).
  **Kaushal index of a plant/location/company** = average of its people's scores. Targets are set in DISHA
  workshops; the plant index feeds SARTAJ.
- **Old process (slide 4):** enrolled a month after joining, on the 1st of the month; before a test, mail the
  Kaushal SPOC, who runs a Google Meet supervised by the plant accounts person; certificate to SPOC; viva within a
  week; the viva score goes to SARTAJ.

## What the LMS already has

- Three Kaushal courses, each marked by `Course.kaushalType` (kaushal_mm / kaushal_batching / kaushal_tech).
- "Kaushal Score Module" after the course content: Set A 30 MCQs (80% to go on, weight 40%), Set B 10 written
  answers scored by AI (60%, weight 60%); final = 0.4A + 0.6B; pass = both; a pass cannot be retested.
- Supervised sittings: HR books a time and a manager from another plant starts the test. Kaushal tests are NOT
  behind the proctoring service today (only normal LMS tests and campus/SRT are).
- Kaushal results page, questions page, PDFs, Excel.
- Enrolment is manual (admin), plus the roster file. Reminders are daily (course reminders job, 09:00).

## What the employee master can give (hr.rdcc.ai/master)

- `source`: hris = on roll (ZingHR), truein = third party.
- `doj` (date of joining), `designation`, `location`, `company`, `plant_code` (on roll only; none = not a plant).
- `role` (ZingHR Role / Truein staff_function): was being filled in at the vendors; may still be empty.
- LMS copies only name, e-mail, company, designation, location, manager, mobile. It does NOT copy doj, plant code,
  role or on-roll/TP today: these would be added to the LMS sync.

## Gaps to close

1. Who is eligible: needs doj, plant code, on-roll/TP and an operational-role test (role or designation words).
2. Cub/Colt: needs doj + "trainee" test on designation, then count trainees per doj.
3. Colour from the LMS test: which percentage maps to Green/Yellow/Red (final 0.4A+0.6B?), and retests to improve.
4. Proctoring on the Kaushal test instead of supervised sittings.
5. Enrolment choice e-mail (one, two or all), weekly Monday reminders, Monday score e-mail, plant index for SARTAJ.
6. Super Admin add/remove with reason; everything else automatic.
7. Starting status from Dr Bhoon's upload file.

## Stage 1 built (2027-01-01, committed 9813cbe)

- Master sync now copies date of joining, plant code, Role and on roll / third party (`Employee.dateOfJoining`, `plantCode`, `masterRole`, `rollType`). The portal API already sent them. Members appear only after the first sync following deploy.
- Rules: `src/lib/kaushal-scheme.ts` (pure, tested). Roster, colours, plant index: `src/lib/kaushal-standing.ts`.
- Pages: Kaushal members (`/admin/kaushal-members`) and Kaushal plant index (`/admin/kaushal-index`), with Excel downloads. Super Admin can add or remove someone (with a reason), upload the starting status file (template download), and choose the companies.
- Run over the master CSV of 2026-11-28: about 745 in Kaushal (360 plant staff, about 250 TP Batching Plant Operators, 67 Cubs in three campus batches, about 70 Colts, 17 of them Sales trainees on Technical only); 76 people close to the rules are listed as "Left out: check these".
- Third-party staff at ROBO-/ULT- locations (sister companies) are left out and listed. ZingHR and Truein spell some plants differently; the plant index matches names allowing two letters' difference.
- Nothing is enrolled or e-mailed yet. Stage 2 (auto-enrolment, choice e-mail, Monday reminders and score mail, retake after 30 days, proctoring) waits until he has checked the lists.

## Stage 2 built (2027-01-01, not committed)

- Accounts and Head Office are always out (`barredWhy`), even when a Super Admin added them; the add button refuses them.
- Automation switch on Kaushal members (OFF after deploy until a Super Admin switches it on), with a preview and Run now. Worker job "kaushal automation" daily at `KAUSHAL_TIME_IST` (08:00):
  - enrols each member in the first non-Green function (own function first) and e-mails the choice of the other non-Green courses (one, two or all, from "My Kaushal");
  - opens a new attempt 30 days after a test that was not Green (Yellow may retake, Green never), with an e-mail;
  - every Monday (IST) e-mails each member only their own score and what is left;
  - every mail is logged once (`KaushalMailLog`), so a rerun sends nothing twice; at most 1,500 mails a run.
- Kaushal courses: newest PUBLISHED and active course per `kaushalType`. Kaushal courses get no daily course reminders while the automation is on.
- Supervised sittings are gone: the test is self-paced and proctored. A test the proctor stops closes with no result; the next attempt opens 30 days later. "Kaushal sittings" / "Supervise tests" menus removed; learners get "My Kaushal".
- Green line: 23 of 30 = 76.7% (he confirmed 2027-01-01, as on the slide and in HR's sheet), not a strict 77%.
- HR's Kaushal Index workbook (e.g. "Kaushal 2026-Sept 26.xlsx") uploads as it is on the status-file card (`src/lib/kaushal-index-import.ts`):
  - colour from the Viva Score (out of 30): 23+ Green, 19-22 Yellow, below 19 or "Failed" Red; blank, Pending, Not Joined, Reappear, NA = not taken;
  - visible sheets only: his published index is built (pivot) from the visible "Main" sheet. The hidden "Original Main" and "Trainees as of June" are older copies that disagree with Main (60 people) and with each other (48 trainees), so trainees load only once HR unhides the right sheet.
  - His answers: Yellow = 3 (the sheet's formula gives 1, a slip); not taken = 1 and every member counts (the sheet gives 0 and leaves untested people out).
  - Local run: 459 colours for 191 people; 7 codes not in LMS; 179 of them are members (average 3.75); 12 are outside the rules (mostly Area Office staff with no plant code) and show under "Left out".
- Verified locally end to end: switch on, run (743 enrolled, 743 mails), Monday run (743 score mails), rerun the same week (nothing sent), learner My Kaushal and Add all, proctored test start, proctor stop (no result, retake date), retake opening on day 30 with its mail. 548 tests pass.

## Stage 3 correction (2027-01-01, his words): everyone does all three

He: "anyone covered by Kaushal is to multiskill in all ... if 10 people in a plant covered by Kaushal, to get 5/5, all have to be green in all three. That is why Company Target is kept at 3.5/5." Cub and Colt targets are for absorption only.

- Required: all three for everyone; Sales trainees Technical only, and Sales trainees are NOT in the plant/company index.
- Target column: staff "Green in all three"; Cubs/Colts/Sales trainees show their absorption target.
- Enrolment: a new member is e-mailed to choose one, two or all (kind INVITED); with nothing chosen 7 days later, the LMS enrols them in the first non-Green course in their order. That is the only automatic enrolment: after a Green the weekly mail asks them to add the next course.
- Order (his): Technical staff (Technical, PQI, QC) Batching, Technical, Materials; Operations / PM / Plant Head / Logistics / BPO / trainees Batching, Materials, Technical; Sales trainees Technical. A course not yet published is skipped (the next in order is used).
- Weekly (Monday) mail only, until Green in everything required; not on the invitation day.
- Why the first preview showed Materials 0: no published Materials course on hr.rdcc.ai, and the master has no Materials role ("Executive Materials" carry Role = Operations), so everyone without an own function fell to Batching by a tie-break.
- Local run (master CSV of 2026-11-28 + the Sept-26 workbook): 674 invited, 69 already Green in all; a week later the LMS would enrol Batching 597, Materials 34, Technical 43 (Materials/Technical are people already Green in Batching).
