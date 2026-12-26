# Launch v1: 1 January 2027

Target: the extension is public on the Chrome Web Store and cafes can use app.cybercontrol.fun.
Every piece of work until then is either a **launch blocker** on this page or waits until after
launch. Anything not listed here is after launch.

## Dates

| Dates | Work |
|---|---|
| 9-11 Dec | This scope. Store rules check of the extension. First live test of every v1 site. |
| 12-18 Dec | Fix blockers only: store compliance, privacy and security, failures on v1 sites. |
| 19-20 Dec | Submit to the Chrome Web Store as **unlisted** (trusted testers). |
| 20-31 Dec | Pilot cafes use it daily. Fix only what breaks a v1 site. Updates are reviewed too, so no large changes. |
| 1 Jan | Listing goes public. |

Store review is usually a few days but can take weeks
([Chrome docs](https://developer.chrome.com/docs/webstore/review-process)). Broad host access and
personal data make a longer manual review likely, so submission cannot slip past 20 December.

## v1 sites

"Works" means, on a real form with a test profile:
1. Every field the profile has a value for is filled correctly in each part of the form that is open.
2. No wrong value is typed (no DOB in a declaration box, no 12th roll number in a 10th box).
3. OTP, CAPTCHA, Submit, payment and Send OTP are never touched; the fill pauses at a code and continues after it.
4. Uploads go to the right box, fitted to the printed size rule where there is one.
5. On multi-step forms, the operator presses Next and presses Fill again; the second Fill fills only empty fields.

### Tier 1: must work at launch (owner list)

| Site | Portal | Status from live tests |
|---|---|---|
| RRB exam application | rrbapply.gov.in | Not tested yet (needs login) |
| SSC one-time registration and exam form | ssc.gov.in | Not tested yet (needs login) |
| IRCTC sign-up and ticket booking | irctc.co.in | Sign-up works; booking not retested |
| ECI voter forms (Form 6, Form 8) | voters.eci.gov.in | Form 6: State, District, DOB work after #451; later sections need Fill per section |
| Bihar Residence (Niwas) certificate | serviceonline.bihar.gov.in | Fills; OTP pause fixed in #449, live recheck pending |
| Bihar domicile, caste and income certificates | serviceonline.bihar.gov.in | Same portal as Residence; not tested per form |
| Patliputra University admission | ppupadm.samarth.edu.in (Samarth) | Not tested yet. Samarth is used by many universities, so this covers more than one. |
| PAN application | onlineservices.proteantech.in, UTIITSL | Protean: names, DOB, mobile fill; category and type dropdowns do not |

"Domicile" is taken here to mean the Bihar RTPS certificates; to confirm with the owner whether
another state's domicile portal is meant.

### Tier 2: if Tier 1 is done by 18 Dec

Common in Bihar cafes (owner to confirm the order):
- BPSC, BSSC and Bihar Police (CSBC) job applications
- OFSS Bihar (class 11 admission)
- National Scholarship Portal and Bihar post-matric scholarship
- e-Shram and PM Kisan (registration works up to the OTP today)

### After launch

Passport Seva (the page is not readable today), the form-understanding engine (Phase 2B),
the operator chat, the context profile (10th vs 12th records, every value with its source
document and conflicts), embeddings, and learning from corrections.

## Launch checklist

### A. Chrome Web Store

- [ ] **Host access.** Today the extension asks for every website. Decide: keep it with a written
      reason (a form filler for any government portal), or list the v1 portals and ask for others at
      run time (`optional_host_permissions`). The second reviews faster.
- [ ] **No remote code.** The server sends data (fill plans), never code to run.
- [ ] **Single purpose** stated in the listing: fill government and exam forms for cyber cafe operators.
- [ ] **Privacy policy URL** and the store's data disclosure form (personal data, identity numbers, files).
- [ ] **Permission reasons** for each permission in the manifest.
- [ ] Listing text in English and Hindi, icons, at least one screenshot, support email.
- [ ] Remove developer-only code paths and test hosts (localhost) from the store build.

### B. Privacy and security (from the roadmap's "Before launch" list)

- [ ] Encrypt Drive tokens, WhatsApp keys and identity numbers at rest.
- [ ] Turn off AI provider training on customer data.
- [ ] MCP `snapshot` privacy gate (operator approval and redaction, ADR-0006).
- [ ] Privacy notice and operator data processing agreement.
- [ ] AGPL licence issue (`@imgly/background-removal`) and a repo licence.
- [ ] Logs kept in India.

### C. Product

- [ ] Every Tier 1 site passes the "works" check above, recorded in the live test report.
- [ ] "Fill again" fills only empty fields (needed for multi-step forms such as Form 6 and SSC).
- [ ] Rebuild the stale extractor bundle and check the custom-select changes it brings in.
- [ ] Live rechecks: OTP pause on Bihar (F0), new-tab click (F3), radio check (F4).
- [ ] Web app: sign-up, login, customer profiles, documents and Drive work for a new cafe.

## Rules until launch

- One PR per blocker, each with a "done" check, in the order of this page.
- New findings go into the live test report first and are sorted: blocker for a Tier 1 site, or after launch.
- No new features.
