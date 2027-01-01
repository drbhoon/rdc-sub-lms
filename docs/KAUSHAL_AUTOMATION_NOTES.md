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
  - Green: 77% or more (23-30), 5 marks;
  - Yellow: 63% to under 77% (19-22), 3 marks;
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

## Stage 1 built (2027-01-01, not committed)

- Master sync now copies date of joining, plant code, Role and on roll / third party (`Employee.dateOfJoining`, `plantCode`, `masterRole`, `rollType`). The portal API already sent them. Members appear only after the first sync following deploy.
- Rules: `src/lib/kaushal-scheme.ts` (pure, tested). Roster, colours, plant index: `src/lib/kaushal-standing.ts`.
- Pages: Kaushal members (`/admin/kaushal-members`) and Kaushal plant index (`/admin/kaushal-index`), with Excel downloads. Super Admin can add or remove someone (with a reason), upload the starting status file (template download), and choose the companies.
- Run over the master CSV of 2026-11-28: about 745 in Kaushal (360 plant staff, about 250 TP Batching Plant Operators, 67 Cubs in three campus batches, about 70 Colts, 17 of them Sales trainees on Technical only); 76 people close to the rules are listed as "Left out: check these".
- Third-party staff at ROBO-/ULT- locations (sister companies) are left out and listed. ZingHR and Truein spell some plants differently; the plant index matches names allowing two letters' difference.
- Nothing is enrolled or e-mailed yet. Stage 2 (auto-enrolment, choice e-mail, Monday reminders and score mail, retake after 30 days, proctoring) waits until he has checked the lists.
