# ADR 0015. Share the manifest writer lock across desktop and processing

- Status: Accepted for the audit fixes, 23 Dec 2026
- Scope: Project builder and processing runtime

## Context

The desktop queue serialized its own saves. Processing jobs used a separate byte lock. Both could read the same manifest, change different fields and atomically replace the file. The later replacement could lose the earlier edit.

## Decision

Keep the desktop queue and reserve the writer with SQLite `BEGIN IMMEDIATE` on `jobs/.manifest.sqlite` before reading the manifest for an update. Hold the reservation through the final rename. Both runtimes open the same empty file and close the connection on success or failure. The file holds no project data and stays in place. The operating system releases a dead writer's lock.

Both runtimes have SQLite built in. The desktop retries contention asynchronously with a deadline so the main thread stays responsive. Processing also takes the existing job byte lock to preserve ordering with older jobs. Retain atomic replacement, backups and Windows rename retries.

## Consequences

Ship both updates together. An older desktop or an older processing pack cannot coordinate its changes with the other runtime. Wait for outstanding jobs before editing with mixed versions. Exclude lock files from packages and demo builds. The lock depends on local filesystem locking and does not coordinate separate project copies.

Test with independent processes in both orders, an interrupted writer, timeout and recovery. A writer that times out must leave the previous manifest intact.
