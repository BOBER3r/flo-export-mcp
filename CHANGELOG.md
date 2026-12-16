# Changelog

## 0.3.0 — 2026-12-16

- **MCP Events** (`io.modelcontextprotocol/events`, SEP-3415). `events/list`, `events/poll`
  (cursors, `maxEvents`, `maxAgeMs`, `truncated` for gaps) and `events/stream` (push over stdio
  with heartbeats; stops on `notifications/cancelled`). Event types: `cycle.period_expected_soon`,
  `cycle.period_late`, `cycle.daily_brief`; in partner mode `partner.heads_up` and
  `partner.weekly`. Occurrences are computed from the data, with stable ids
  (`partner.heads_up:2026-12-23`), so replay needs no stored history.
- **Claude Code channel** (research preview). `--channel` pushes the same reminders into a running
  Claude Code session as `notifications/claude/channel`, once each, at 9:00 or `--channel-hour`.
  `--channel-daily` adds a daily brief. Start Claude Code with
  `--dangerously-load-development-channels server:<name>`. Tested with Claude Code 2.1.239: the
  reminder arrives in an idle session and starts a turn.

## 0.2.0 — 2026-12-16

- **Journal.** Tell your assistant "my period started today": `flo_log_period`, `flo_log_day`,
  `flo_list_journal` and `flo_remove_journal_entry` save to `~/.flo-export-mcp/journal.json`
  (mode 0600), merged over the export on every read. The export is never modified. With no
  export at all, the server starts from an empty journal. `--journal <file>`, `--no-journal`,
  `FLO_JOURNAL_PATH`.
- **Cycle card (MCP Apps).** `flo_show_cycle` renders an interactive card in the chat: the
  cycle ring, the next three expected periods, and a "My period started today" button. Hosts
  without MCP Apps get the same content as text.
- **Partner mode.** `--partner-share <file>` (or **File for your partner's AI** on the website)
  makes a small file she gives her partner: typical cycle, last start, next expected dates and
  an optional note on what helps. `--partner <file>`, or picking that file in Claude Desktop,
  runs a server with `partner_get_status`, `partner_show_heads_up` and
  `partner_log_period_started` only. It refuses a full export.
- Prompts `import_flo_report` (reads period dates from Flo's PDF report), and in partner mode
  `weekly_heads_up` and `what_can_i_do_today`.
- Claude Desktop: the export setting is now optional and also accepts a partner file.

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
