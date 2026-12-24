---
type: session
date: 2026-12-24-1809
branch: codex/audit-fixes
status: complete
related: [2026-12-24-1724-confined-space-elevation]
---

# Confined space delivery and revisions

## What changed

- Reports keeps draft exports available. Prepare delivery selects approved findings by space, checks evidence, records the reviewer and the reason for issue, and saves the numbered PDFs and CSV files together. Shared projects also check their sign-off policy.
- A revision records its scope, decisions, source fingerprint and attachment digests. A changed selection, changed evidence, or lapsed approval blocks delivery of the old issue. A later issue supersedes the earlier one without replacing its files.
- The package preview and writer use the same file selection. The recipient can see the revision and omissions. Read-only exports leave private revision folders behind. Whole flights and whole room scans can still show details beyond the selected finding.

## Why

A recipient needs a reproducible copy of what was reviewed. Rebuilding each attachment from a live project can mix revisions or expose another space.

## How to test

1. Use a disposable project copy. Save a draft. Review and approve one rated finding with a saved location and a measurement. In Reports choose Prepare delivery, confirm its scope, enter test names and issue a revision.
2. Preview all evidence, then exclude video. The first preview clears. Preview again, check omissions, export and open in a clean Player profile. Check both PDFs, the CSV, the saved view, the linked measurement and the absence of other findings.
3. Change the finding and reopen report history. The old issue should be out of date. Review and approve again, revise under the same report ID and check that the earlier issue is superseded.

## Verification

A fresh import and a separate installed-project copy each contained two spaces and 192 findings. The import produced 24 video copies. All 192 video links were opened and checked against the recorded times across 12 flights. The 221-page draft project report and 200-page draft register each contained all 192 finding codes. A reverse-order reimport retained the test edits. An issued single-space package matched its file preview and reopened with the saved camera, pictures, measurement and recording. A second copy required a passphrase and identified the omitted flight media. A fresh two-space selection produced a separate package. Each selected finding opened in its own space at the correct recording time. Restoring an attachment and a photo on the isolated copy cleared the missing-file and stale-revision checks. All approval names and decisions used for these checks were for testing on isolated copies.

The real-project dialog originally clipped the bottom of its controls. It now fits inside the available screen area. Issue, Preview and Export were fully visible at 1100 by 720 and 1440 by 900.

## Open threads

Private approval names are entered by the issuer. They do not verify identity. Keep the project and its revision folders together in backups. The field checks verify software behaviour and do not constitute acceptance of any inspection findings.

## Next session entry point

Review the example delivery with the owner before starting Phase 5.
