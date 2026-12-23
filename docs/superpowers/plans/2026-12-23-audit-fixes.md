# Desktop audit fixes

Implement the accepted audit recommendations on the current desktop revision. Keep existing project formats, the 3D workspace and working packages compatible. Use synthetic data for regression checks. Vertical acceptance work and new features such as trash recovery are separate.

## Execution DAG

Start A, B, C and D in parallel. They have different owners. E and F can begin independently when a worker becomes available. G needs all six. The critical path is A and B through G. No new network services or installer changes.

- A. Reopen customer packages through the desktop export job with a layer selected and excluded. In the project package planner and desktop package service, restrict customer membership to supported contents and referenced assets. Test private files, conversations, shared dependencies and working archives.
- B. Force a desktop edit between Python read and commit, then verify the two orders after coordinating writers. Update the project manifest builder to participate in the pipeline lock. Test error recovery, concurrent edits and interrupted owners with bounded waits.
- C. Test a missing review file and history-only entries in merge and desktop sync. Report unapplied changes, retry missing files on later refresh, preserve conflict and quarantine counts. Document any additive IPC fields.
- D. Reproduce concurrent resumes in the desktop runner. Reserve by job ID through async startup, keep retries available, and suppress repeat clicks. Test failures and cancellation. Remove recursive size calculation from the initial desktop library request. Bound and label background estimates. Test the cap in one directory, stale results and startup.
- E. Recheck mesh selection on dense geometry. Reduce unnecessary work without changing nearest visible clipped hits. Keep small meshes inexpensive. Compare the same synthetic benchmark, selection tests and memory implications before adopting a change.
- F. Repair evidence labels, video overlays, report scope, date context and import heading order. Test the affected renderer and video components, then inspect the built demo at two sizes. Preserve established UI behaviour and both themes.
- G. Review the changes together. Run formatting, lint, type checks and unit tests, then desktop build and synthetic Playwright checks for packaging, inspections and performance. Apply any contract notes and record residual limits. No real project writes, release, push or merge.

For each part reproduce the defect before the fix and rerun the affected suite afterwards. Use existing end-to-end specs where possible. Additional optimization candidates need evidence of a benefit before changes.
