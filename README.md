# flo-export-mcp

**Talk to your own Flo data.** An unofficial [MCP](https://modelcontextprotocol.io) server that
lets Claude, Cursor, VS Code and other MCP-capable assistants read the data export from the
[Flo](https://flo.health) period-tracking app — locally, read-only, with no network access.

[![CI](https://github.com/BOBER3r/flo-export-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/BOBER3r/flo-export-mcp/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/flo-export-mcp)](https://www.npmjs.com/package/flo-export-mcp)
[![MCP 2026-07-28](https://img.shields.io/badge/MCP-2026--07--28-blue)](https://modelcontextprotocol.io/specification/2026-07-28)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

> Not affiliated with or endorsed by Flo Health, Inc. Not medical advice, and never a method of
> contraception.

Flo has no public API and no AI-assistant integration. What it does have is a data export you
can request under GDPR. This server turns that file into tools your assistant can use:

- _"Where am I in my cycle, and when should my next period start?"_
- _"When in my cycle do my headaches happen?"_ → `Headache: logged in 92% of cycles, 2.2× more
  often per day in the 7 days before a period` (demo data)
- _"Make me a one-page summary of the last 12 months for my gynecologist."_
- _"Is my cycle regular?"_ → compared with the FIGO 2018 adult reference ranges
- _"Plan my training for the next two weeks around my cycle."_

## Try it in 10 seconds

No export yet? Run it on synthetic demo data:

```bash
npx -y flo-export-mcp --demo
```

and add it to your client with `--demo` instead of `--export` (see below).

## Setup

### 1. Get your data from Flo

In the Flo app: **Profile → My data → Request my data**, or **Profile → Help → Contact us** and
ask for a data export. Flo emails a password-protected `.zip`, with the password in a separate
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

## What it provides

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

### Resources

- `flo://status/today` — today's cycle context, to attach to any conversation
- `flo://overview` — coverage and contents of the export

### Prompts

- `cycle_aware_checkin` — a short daily check-in adapted to your phase (energy, training, food,
  work). It treats the phase as context, and is told not to explain your feelings away with
  hormones.
- `doctor_visit_brief` — a one-page, clinician-friendly summary to bring to an appointment
- `symptom_pattern_review` — the five strongest symptom/phase links in plain language

## For your partner

You can send a partner a calendar with the expected dates of your next six periods. Each is an
all-day event ("Anna: period expected") with a reminder two days before. The file holds nothing
else: no history, symptoms, moods, sex logs, notes or fertile window. You make it, and you choose
who gets it.

- On the website: open your export, then **Download calendar file**.
- From the command line:
  `npx -y flo-export-mcp --export ~/flo.json --partner-calendar partner.ics --name Anna`
  (add `--pms` to mark the premenstrual week too).

Your partner imports it into Google or Apple Calendar. Send a new one after your next export to
keep the dates current.

### Claude skills

[`skills/`](skills/) has two optional Claude skills that build on this:

- **cycle-aware-planner**, for you: plans workouts, trips and big events around your own
  cycle and your own logged patterns.
- **partner-heads-up**, for your partner: reads the shared calendar and gives a short,
  considerate heads-up for the week, with practical ideas, never "it's just hormones".

## Privacy

Cycle data is among the most sensitive data there is. This server is built accordingly:

- **Local only.** It runs on your computer over stdio. It opens no ports and makes no network
  requests.
- **Read-only.** It never writes to, moves or deletes your export.
- **You choose the file.** The path comes only from your own config, never from the model, so the
  assistant cannot use this server to read other files.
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

[MIT](LICENSE). "Flo" is a trademark of Flo Health, Inc., used here only to describe
compatibility with its data export.
