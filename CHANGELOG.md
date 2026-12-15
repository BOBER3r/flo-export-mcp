# Changelog

## 0.1.0 — 2026-12-15

First release.

- Eight read-only tools: cycle status, upcoming periods, cycle stats (FIGO 2018 comparison),
  cycle list, symptom/mood patterns by phase, log search, note search, data overview
- Opens the password-protected `.zip` Flo emails directly (`FLO_EXPORT_PASSWORD`, or the
  archive password setting in Claude Desktop); no unzipping needed
- Partner calendar (`--partner-calendar`): expected period dates only, as an `.ics` file
- `--check` prints a structural report of an export without its data
- Website with an in-browser chat: drop the `.zip` anywhere on the page, enter the password,
  and it is read in the tab without being uploaded; optional "Remember on this device" keeps
  the export (never the password) in the browser until unticked
- Resources `flo://status/today` and `flo://overview`
- Prompts `daily_brief`, `plan_around_my_cycle`, `cycle_aware_checkin`, `doctor_visit_brief`,
  `symptom_pattern_review`
- Claude skills: `daily-cycle-brief`, `cycle-aware-planner`, `partner-heads-up`
- Reads all three known layouts of Flo's JSON export
- `--demo` mode with synthetic data
- MCP 2026-07-28 via the official TypeScript SDK v2, with 2025-era client support
- MCP Registry `server.json` and MCPB bundle
