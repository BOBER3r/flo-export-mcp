<div align="center">

<img src="docs/assets/demo.gif" alt="Claude answering questions about a Flo export: cycle day, symptom patterns, a partner calendar reminder" width="720">

# flo-export-mcp

### Ask Claude about your cycle. Your Flo data stays on your computer.

[![CI](https://github.com/BOBER3r/flo-export-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/BOBER3r/flo-export-mcp/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/flo-export-mcp)](https://www.npmjs.com/package/flo-export-mcp)
[![MCP 2026-07-28](https://img.shields.io/badge/MCP-2026--07--28-blue)](https://modelcontextprotocol.io/specification/2026-07-28)
[![Local only](https://img.shields.io/badge/data-local%20only-a3122a)](#-privacy)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

[Website](https://bober3r.github.io/flo-export-mcp/) · [Quick start](#-quick-start) · [What you can ask](#-what-you-can-ask) ·
[Just tell it](#-just-tell-it) · [Automate it](docs/use-cases.md) ·
[For your partner](#-for-your-partner) · [Privacy](#-privacy)

</div>

Flo has 80M+ users and no API. But it will email you a copy of everything you've logged.
**flo-export-mcp** is an open-source [MCP](https://modelcontextprotocol.io) server that turns
that file into tools for Claude, Cursor, VS Code and any other MCP client. After that you
don't need Flo's emails again: tell your assistant "my period started today" and it keeps track
in a journal on your computer, and shows your cycle as a card right in the chat.
It runs on your machine, opens Flo's password-protected `.zip` as is, and makes no network
requests.

> [!NOTE]
> Unofficial: not affiliated with or endorsed by Flo Health, Inc. or Anthropic. Calendar estimates from your
> own logs. Not medical advice, and never a method of contraception.

## ✨ What you can ask

| Ask                                            | Get                                                                                                                  |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| "Where am I in my cycle?"                      | Day 22, luteal. Next period expected Wed Dec 23 (Dec 21–25).                                                         |
| "My period started today"                      | Saved. Next one expected around Jan 20.                                                                              |
| "When do my headaches happen?"                 | Logged in 92% of cycles, 2.2× more often per day in the week before a period.                                        |
| "Give me my daily brief"                       | Day 2 of your period: drink more water, have something iron-rich, maybe a lighter gym day.                           |
| "Will my period clash with my trip Jan 18–25?" | Expected Jan 21, could be Jan 18–24. Pack for it.                                                                    |
| "Plan my training around my cycle"             | Long run on Saturday the 19th; your period's expected around the 23rd. Easy days around it if your logs show cramps. |
| "Prep me for my gyn appointment"               | A one-page summary: cycle stats vs. FIGO ranges, notable cycles, symptoms, questions to ask.                         |
| "Is my cycle regular?"                         | Median, spread and range, compared with FIGO 2018 adult reference ranges.                                            |

<sub>Dates and numbers come from the built-in demo data; the wording is up to your assistant.</sub>

More, including a daily brief as a scheduled task, Gmail and Calendar connectors, and a
notification every morning on a Mac: **[docs/use-cases.md](docs/use-cases.md)**.

## ⚡ Quick start

**1. Get your data.** In the Flo app: tap your avatar → **Help** → **Contact us**, and ask for a
copy of your data. Flo emails a
password-protected `.zip` and sends the password separately. Keep both emails, no unzipping.

**2. Connect it.**

|                                 |                                                                                                                                                                                                       |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Claude Desktop**              | Download [`flo-export-mcp.mcpb`](https://github.com/BOBER3r/flo-export-mcp/releases/latest/download/flo-export-mcp.mcpb), double-click, pick the `.zip`, paste the password. No terminal, no API key. |
| **Claude Code**                 | `claude mcp add flo --scope user -e FLO_EXPORT_PASSWORD='…' -- npx -y flo-export-mcp --export ~/Downloads/flo-export.zip`                                                                             |
| **Cursor / VS Code / Windsurf** | [JSON config below](#2-add-the-server-to-your-assistant)                                                                                                                                              |
| **Just looking**                | `npx -y flo-export-mcp --demo` runs on synthetic data                                                                                                                                                 |

**3. Ask.** "Where am I in my cycle?" or "Show me my cycle".

No export yet? Skip step 1. It starts with an empty journal, and the estimates begin once you've
told it about two periods.

The [website](https://bober3r.github.io/flo-export-mcp/) does the same in your browser tab: drop the `.zip`, type the password, and chat
with your data without installing anything. Nothing is uploaded.

## 📝 Just tell it

Flo only hands out your data when you email support, so the export is a starting point, not a
feed. From there, talk to your assistant:

- _"My period started today"_, _"it ended yesterday"_ → `flo_log_period`
- _"Bad cramps and a headache today, feeling tired"_ → `flo_log_day`
- _"Show me my cycle"_ → `flo_show_cycle`, an interactive card in the chat (in apps that support
  [MCP Apps](https://modelcontextprotocol.io/extensions/apps), such as Claude), with a
  **My period started today** button
- _"What have I logged?"_, _"delete that last one"_ → `flo_list_journal`,
  `flo_remove_journal_entry`

Entries go to `~/.flo-export-mcp/journal.json` (readable only by you) and are merged over the
export on every read; the export itself is never changed. Have Flo's PDF health report? Attach it
and use the `import_flo_report` prompt: your assistant reads the period dates from it and logs
them. Turn the journal off with `--no-journal`, or move it with `--journal <file>`.

## 🔔 It can speak first

MCP servers usually wait to be asked. This one can also tell your assistant when something is
due, without you asking:

- _"Your period is expected in 2 days, around Fri, Dec 18 (likely Wed – Sun)."_ Two days ahead.
- _"Your period was expected around Dec 18, 3 days ago, and no new one is logged."_ If it started,
  you say so and it's logged.
- Partner mode: _"Anna's period could start in 2 days… What she says helps: tea and a quiet
  evening."_, plus a Monday summary.
- Optional: a short daily brief (`--channel-daily`).

**In Claude Code**, add `--channel` to the server and start Claude Code with the flag for
development channels, naming the server:

```json
{
  "mcpServers": {
    "flo": {
      "command": "npx",
      "args": [
        "-y",
        "flo-export-mcp",
        "--export",
        "/Users/you/Downloads/flo-export.zip",
        "--channel"
      ],
      "env": { "FLO_EXPORT_PASSWORD": "password from Flo" }
    }
  }
}
```

```bash
claude --dangerously-load-development-channels server:flo
```

Reminders go out at 9:00 your time (`--channel-hour 20` for the evening) into the open session,
even when it's idle, and each goes out once: what was sent is remembered in
`~/.flo-export-mcp/channel-state.json`, and nothing from earlier days is sent late. Channels are a
Claude Code [research preview](https://code.claude.com/docs/en/channels): a channel you add yourself
needs that flag and a one-time "I am using this for local development" at startup, works in
interactive sessions, needs a claude.ai login or a Console API key, and on Team and Enterprise
plans an admin has to allow channels.

**Any MCP client: Events.** The server also implements the MCP Events extension
([SEP-3415](https://github.com/modelcontextprotocol/ext-events),
`io.modelcontextprotocol/events`): `events/list`, `events/poll` with cursors, and
`events/stream`, which pushes over stdio with heartbeats. Event types: `cycle.period_expected_soon`,
`cycle.period_late`, `cycle.daily_brief`, and in partner mode `partner.heads_up` and
`partner.weekly`, each with arguments such as `daysBefore` and `hour`. As of December 2026
Claude Code does not subscribe to MCP events itself; the channel is the bridge until it does.
Webhook delivery isn't offered: a server on your computer has no public HTTPS address.

## 💞 For your partner

Two ways for her to give a partner a heads-up. Both are files she makes and sends; he can't pull
anything, and neither holds her history, symptoms, moods, sex logs, notes or fertile window.

**A calendar.** On the [website](https://bober3r.github.io/flo-export-mcp/), **Download calendar file**: the expected dates of her next six
periods with a reminder two days before each. He adds it to Google or Apple Calendar. From the
command line: `npx -y flo-export-mcp --export ~/flo-export.zip --partner-calendar partner.ics --name Anna`
(add `--pms` to mark the premenstrual week too).

**Partner mode, for his AI.** On the [website](https://bober3r.github.io/flo-export-mcp/), **File for your partner's AI**, or
`npx -y flo-export-mcp --export ~/flo-export.zip --partner-share for-him.json --name Anna --wishes "Hot water bottle, quiet evenings"`.
The file holds her typical cycle, last start, the next expected dates and, if she wants, a note
in her own words on what helps. He picks it as the file in Claude Desktop (or runs
`npx -y flo-export-mcp --partner for-him.json`), and his assistant gets three tools:
`partner_get_status`, `partner_show_heads_up` (the card) and `partner_log_period_started` for
when she tells him. Then he asks _"anything I should know this week?"_ and gets: _"Anna's period
could start any day now. She says a hot water bottle and quiet evenings help. Maybe keep Thursday
free, and ask her rather than assume."_

Partner mode refuses a full Flo export, and its instructions tell the assistant never to explain
her mood away as "hormones", never to bring the dates up in an argument, and not to help share
them. The [`partner-heads-up`](skills/partner-heads-up/SKILL.md) skill turns it into a weekly
Monday heads-up.

## 🛠️ Setup in detail

### 1. Get your data from Flo

In the Flo app: tap your avatar → **Help** → scroll down → **Contact us**, and send a message
asking for a full copy of your data. Flo's help article "How do I get a full copy of my data?"
describes the same steps. Flo emails a password-protected `.zip`, with the password in a separate
email; it can take a few days or up to a month. Keep both emails. You don't need to unzip
anything: the server and the website open the archive with the password, in memory.

> Using Anonymous Mode? Flo can only export data for a registered account.

### 2. Add the server to your assistant

**Claude Desktop** (no terminal, no API key): download `flo-export-mcp.mcpb` from the
[latest release](https://github.com/BOBER3r/flo-export-mcp/releases/latest) and double-click it.
Claude Desktop asks for the `.zip` Flo emailed you and the password from the second email.

**Claude Code**

```bash
claude mcp add flo --scope user -e FLO_EXPORT_PASSWORD='password from Flo' -- npx -y flo-export-mcp --export ~/Downloads/flo-export.zip
```

**Cursor** (`~/.cursor/mcp.json`), **Windsurf**, and **VS Code** (under `"servers"` in
`.vscode/mcp.json`):

```json
{
  "mcpServers": {
    "flo": {
      "command": "npx",
      "args": ["-y", "flo-export-mcp", "--export", "/Users/you/Downloads/flo-export.zip"],
      "env": { "FLO_EXPORT_PASSWORD": "password from Flo" }
    }
  }
}
```

Already unzipped it? Point `--export` at the `.json` file (or its folder) and leave out the
password.

ChatGPT only connects to remote MCP servers, so this local server does not work there.

Options: `--no-notes` (or `FLO_INCLUDE_NOTES=false`) hides the free-text notes you wrote in Flo.
`FLO_EXPORT_PATH` can be used instead of `--export`.

### Check that it reads correctly

```bash
FLO_EXPORT_PASSWORD='password from Flo' npx -y flo-export-mcp --check ~/Downloads/flo-export.zip
```

This prints how the file is structured (key names, how dates look, counts, and whether every
tool works on it), never its dates, values or notes. If something is off, that report is what to
attach to an issue.

## 🧰 What's inside

### Tools

All tools are read-only (`readOnlyHint: true`, `openWorldHint: false`) and return structured
output with a JSON schema.

| Tool                       | What it answers                                                                                 |
| -------------------------- | ----------------------------------------------------------------------------------------------- |
| `flo_get_cycle_status`     | Cycle day, estimated phase, premenstrual week, next period with a range — for today or any date |
| `flo_forecast_periods`     | Expected dates of the next periods (up to 13), each with a widening range, for planning ahead   |
| `flo_get_cycle_stats`      | Mean/median/spread of cycle and period length; regularity vs. FIGO 2018 ranges                  |
| `flo_list_cycles`          | Cycle history with lengths and, optionally, daily flow                                          |
| `flo_get_symptom_patterns` | Which symptoms/moods cluster in which phase, normalised per day                                 |
| `flo_search_logs`          | Daily logs by category/text/date, each placed in its cycle                                      |
| `flo_search_notes`         | Your Flo notes (disabled with `--no-notes`)                                                     |
| `flo_get_data_overview`    | What the export contains and anything that could not be parsed                                  |
| `flo_show_cycle`           | The cycle as an interactive card in the chat (MCP Apps), with a log button                      |
| `flo_log_period`           | Saves a period start or end to your journal                                                     |
| `flo_log_day`              | Saves symptoms and moods for a day                                                              |
| `flo_list_journal`         | What you've logged through the assistant                                                        |
| `flo_remove_journal_entry` | Removes a journal entry                                                                         |

In partner mode (`--partner`) the server offers only `partner_get_status`,
`partner_show_heads_up` and `partner_log_period_started`.

### Resources

- `flo://status/today` — today's cycle context, to attach to any conversation
- `flo://overview` — coverage and contents of the export

### Prompts

- `daily_brief` — your morning brief: cycle day, next period, up to three general wellness tips
  from your own logged patterns. Made for scheduled tasks.
- `plan_around_my_cycle` — checks a trip, race or event against your expected periods
- `cycle_aware_checkin` — a short check-in adapted to your phase (energy, training, food,
  work). It treats the phase as context, and is told not to explain your feelings away with
  hormones.
- `doctor_visit_brief` — a one-page, clinician-friendly summary to bring to an appointment
- `symptom_pattern_review` — the five strongest symptom/phase links in plain language
- `import_flo_report` — logs the period dates from Flo's PDF health report you attach
- Partner mode: `weekly_heads_up` (checks his plans against her expected dates) and
  `what_can_i_do_today`

### Claude skills

[`skills/`](skills/) has three optional skills: **daily-cycle-brief** and
**cycle-aware-planner** for her, and **partner-heads-up** for a partner she shares a calendar
with. Copy a folder to `~/.claude/skills/` in Claude Code, or upload it as a skill in the Claude
apps.

## 🔒 Privacy

Cycle data is among the most sensitive data there is. This server is built accordingly:

- **Local only.** It runs on your computer over stdio. It opens no ports and makes no network
  requests.
- **Your export stays as it is.** It never writes to, moves or deletes it. What you log goes to
  `~/.flo-export-mcp/journal.json`, created readable only by you.
- **You choose the file.** The path comes only from your own config, never from the model, so the
  assistant cannot use this server to read other files.
- **Partner mode is opt-in by her.** It runs only on the small file she makes, and refuses a full
  export.
- **Reminders are computed locally.** Events and the channel are worked out on your computer from
  the same data, and only go to the assistant that started the server.
- **Nothing is logged.** Diagnostics go to stderr and never include your data.
- **Notes are optional.** Turn off the most personal part with `--no-notes`.

**What it cannot control:** when your assistant calls a tool, the result goes to whichever model
the assistant uses, as with any MCP server. If that matters to you, use a client running a local
model, and check your AI provider's data settings.

## How the estimates work

- **Cycles** are counted from one logged period start to the next. Cycles marked as pregnancy,
  shorter than 15 days or longer than 90 days (usually logging gaps) are left out of averages and
  listed.
- **Prediction** uses the median of the last 6 usable cycles; the range widens with their spread.
- **Phases** are calendar estimates: menstrual = logged period days, ovulation assumed 14 days
  before the next period (±2 days = "ovulatory"), follicular before it, luteal after.
- **Stale exports**: an export is a snapshot. If you ask about a date after it ends, results are
  marked `projected` with low confidence, and beyond three cycles the server declines to guess.
- **Patterns** compare how often something is logged per day in each phase with an average day,
  because phases differ in length. Days without logs count as absent.
- **Reference ranges** follow FIGO 2018 (Munro et al., _Int J Gynaecol Obstet_ 143:393): cycle
  length 24–38 days, variation of up to 7–9 days, bleeding up to 8 days. They are descriptive,
  not a diagnosis.

## The Flo export format

Flo has not published its export format. The parser follows the structure that several
independent open-source projects read
([SparkyFitness](https://github.com/CodeWithCJ/SparkyFitness),
[Mensinator](https://github.com/EmmaTellblom/Mensinator),
[flo-to-drip](https://github.com/SaraVieira/flo-to-drip)): `operationalData.cycles[]`,
`operationalData.notes[]` and `point_events_manual_v2[]`, which appears in three different places
depending on the export version. Anything it cannot read is counted and reported by
`flo_get_data_overview` instead of failing.

If your export does not load, please [open an issue](https://github.com/BOBER3r/flo-export-mcp/issues)
describing its **structure** (key names), **never** with your actual data.

## Compatibility

Built on the official TypeScript SDK v2 and the
[MCP 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28) specification
(stateless requests, `server/discover`, structured output, cache hints). Clients that still speak
the 2025 protocol are served too; both are covered by the test suite. Node.js 20 or newer.

## Development

```bash
npm install
npm run check     # typecheck, lint, build, tests (unit + end-to-end over stdio)
npm run dev       # run from source with demo data
./scripts/bundle.sh   # build flo-export-mcp.mcpb
npm run site:dev  # the website, at http://localhost:5178
```

The website in `site/` is static: it runs the same tool code in the browser on demo data or on an
export the visitor opens (never uploaded). Its optional Claude chat calls the Claude API straight
from the visitor's browser with their own API key, so there is no backend.

The tests use only synthetic data. Please never commit a real export.

## License

[MIT](LICENSE). "Flo" is a trademark of Flo Health, Inc. and "Claude" is a trademark of
Anthropic, PBC. Both are used here only to describe compatibility. Other product names belong to
their owners.
