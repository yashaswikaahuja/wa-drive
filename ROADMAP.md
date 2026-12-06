# CyberControl — Build Roadmap

Updated 6 December 2026. Detail, audit and done-when checks:
[docs/operator-needs-roadmap.md](docs/operator-needs-roadmap.md).

Phases 0, 1 and 2 are the current priority. Each item is one pull request.

## Phase 0: Quick safety fixes (now)
- 0.1 Agent `list_files` returns only the chosen person's files.
- 0.2 Current SSC upload specs in the `forms` table (photo is live, 10-20 KB signature).

## Phase 1: Uploads that pass first time
- 1.1 Read each upload box's size and type rule from the page or the form's specs.
- 1.2 Resize or compress the file to that rule at upload time.
- 1.3 Photo Editor presets and tools: part of the owner's Photo Editor redesign.

## Phase 2: Safer filling
- 2.1 Warn when a person's documents disagree on name, father's name or DOB.
- 2.2 Highlight low-confidence fields before the operator submits.
- 2.3 Pause for OTP or CAPTCHA and continue after the operator enters it.

## Phase 3: Application tracking
- 3.1 `applications` table and contract.
- 3.2 Save the confirmation page and application number after submit.
- 3.3 Applications screen in the Hub.
- 3.4 Operator task list: admit cards, correction windows, pending fees, refunds.

## Phase 4: Billing
- 4.1 Rate card per service.
- 4.2 Bill, receipt and UPI QR on each job.
- 4.3 Udhaar list and daily cash summary.
- 4.4 Send the receipt from the operator's own number.

## Phase 5: Company number and reminders
- 5.1 WhatsApp Cloud API for the company number.
- 5.2 Customer opt-in link and consent record.
- 5.3 Tracking reminders within WhatsApp's daily limit.
- 5.4 Replies routed back to the operator.

## Phase 6: Wider reach
- 6.1 Portal templates (SSC, UP scholarship, UP e-District, RRB, NTA).
- 6.2 Walk-in entry and customer QR upload.
- 6.3 Hindi interface.
- 6.4 Vacancy feed with eligibility matching.
- 6.5 Operator statistics.

## Before launch
Encryption of tokens, WhatsApp keys and identity numbers; AI provider training off;
AGPL licence fix and repo licence; logs in India; privacy notice and operator agreement;
MCP `snapshot` privacy gate (operator approval and redaction before screenshot pixels
leave the browser, refused when redaction can't be guaranteed, per ADR-0006).

## Dependency Graph
```mermaid
flowchart LR
    P0[Phase 0 safety] --> P1[Phase 1 uploads]
    P11[1.1 upload rule] --> P12[1.2 fit at upload]
    P0 --> P2[Phase 2 safer filling]
    P31[3.1 applications table] --> P32[3.2 capture]
    P31 --> P33[3.3 screen]
    P31 --> P34[3.4 task list]
    P34 --> P53[5.3 reminders]
    P44[4.4 receipt from operator] --> P52[5.2 opt-in link]
    P51[5.1 Cloud API] --> P53
```
