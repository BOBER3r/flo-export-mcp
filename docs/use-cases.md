# Use cases and automations

Things people can do once their Flo export is connected, and how to automate them. Everything
here uses calendar estimates from logged data: not medical advice, and never a method of
contraception.

## What to ask

| You want             | Ask Claude                                                          | Uses                                     |
| -------------------- | ------------------------------------------------------------------- | ---------------------------------------- |
| Where you are today  | "Where am I in my cycle?"                                           | `flo_get_cycle_status`                   |
| A morning brief      | the `daily_brief` prompt, or "Give me my daily cycle brief"         | status + your patterns                   |
| Plan training        | "Plan my next four weeks of running around my cycle"                | `flo_forecast_periods`, patterns         |
| Plan a trip or event | "Will my period clash with my trip Jan 18–25?"                      | the `plan_around_my_cycle` prompt        |
| Understand symptoms  | "When do my headaches happen?"                                      | `flo_get_symptom_patterns`               |
| See a doctor         | "Prep me for my gyn appointment"                                    | the `doctor_visit_brief` prompt          |
| Check regularity     | "Is my cycle regular?"                                              | `flo_get_cycle_stats` (FIGO 2018 ranges) |
| Tell a partner       | Make a partner calendar on the website or with `--partner-calendar` | expected dates only                      |

Tips in the daily brief stay general: water, sleep, iron-rich food with vitamin C during and
after a period, a heat pack, lighter or harder training depending on what _your_ logs show. No
supplement doses, nothing about fertility, and the phase is never used to explain your mood.

## A daily brief every morning

### Claude Desktop

If your Claude app offers scheduled tasks, create one for 8:00 every day with the prompt:

> Use my Flo data to give me my daily cycle brief.

With the [`daily-cycle-brief`](../skills/daily-cycle-brief/SKILL.md) skill installed, Claude
follows the same rules every time.

### Claude Code on a Mac, as a notification

Claude Code can run headless from `cron` or `launchd`. This script asks for the brief and shows
it as a notification. It runs on your computer, where the server and your export are.

```bash
#!/bin/zsh
# ~/bin/cycle-brief.sh — needs the server added as "flo" (see the README)
brief=$(claude -p "Use the flo tools to write my daily cycle brief: cycle day, next period, \
up to three general wellness tips from my own logged patterns, under 60 words, \
end with 'Not medical advice.'" --allowedTools mcp__flo)
osascript -e 'on run argv' -e 'display notification (item 1 of argv) with title "Cycle brief"' \
  -e 'end run' "$brief"
```

Then `chmod +x ~/bin/cycle-brief.sh` and add a line with `crontab -e` (cron has a short `PATH`,
so use full paths):

```
0 8 * * * /bin/zsh -lc ~/bin/cycle-brief.sh
```

Cloud-scheduled agents (for example Claude Code's `/schedule`) run on Anthropic's servers and
cannot reach a server on your computer, so use a local schedule like this one.

## Gmail and other connectors

Connectors such as Gmail or Google Calendar run in the cloud; this server runs on your computer
and reads a file there. They work together in the same conversation, which allows:

- **Send yourself the brief.** "Write my daily cycle brief and save it as a draft email to me."
  (Claude asks before sending anything.)
- **Put it on your calendar.** "Add my next three expected periods to my Google Calendar as
  all-day events." Or skip the connector and import the partner calendar file yourself.
- **Find the password.** "Find the email from Flo with the password for my data export." Handy
  when it's months later and you need to reopen the archive.

What a connector can't do is hand the export to this server: the server only reads the file
you set in its config. Save Flo's `.zip` once (to Downloads, say), point the server at it, and
that's it.

Flo doesn't sync: an export is a snapshot. Forecasts keep working for months, and the server
says when it is projecting from old data. For fresh data, request a new export from Flo every
few months and save it over the old file; the server picks it up on the next question.

**ChatGPT** only connects to remote MCP servers, so it can't use this local one, Gmail
connector or not. The [website](../site) works in any browser.

## For a partner

She makes a calendar file from her own export (website: **Download calendar file**; CLI:
`--partner-calendar partner.ics --name Anna`) and sends it. It holds only expected dates with a
reminder two days before; no history, symptoms or notes.

His Claude, with the [`partner-heads-up`](../skills/partner-heads-up/SKILL.md) skill and
calendar access, gives him a short heads-up each week: when it's expected, a couple of
practical ideas that fit his schedule (keep that evening free, pick up something she likes,
take a chore off her list), and a reminder to ask her what she'd like. The skill won't help use
the dates to dismiss her, share them on, or monitor her.
