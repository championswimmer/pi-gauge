# 006 — Subagent history graphs

Status: implemented.

- Discover subagents from the current root branch using the same persisted registry snapshot/deltas as pi-cache-graph. Read only registered, owned child sessions inside the shared session directory (including cache-graph's legacy location where ownership is available). Read the saved child branch after the ownership entry; never open a writable session or mix inherited/alternate history into the chart.
- Open `/gauge graph` on the main agent. Left/right cycle between the main agent and children with gauge samples. Keep model filtering on `f`/`F` (and the optional command argument) and reset the scroll offset when changing agent/filter. Non-TUI summary stays main-only. Reopen the command to see new samples.
- Test registry/checkpoint reconstruction and fail-closed file handling with temporary sessions; exercise navigation with a mocked command UI. Run `npm ci` and `npm test`, commit tracked build output, and open/merge a PR.
