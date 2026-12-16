---

name: partner-heads-up
description: Gives the user a short, considerate heads-up about his partner's upcoming period from what she chose to share with him (flo-export-mcp partner mode, or a calendar with "Period expected" events), and suggests how to plan the week. Use when he asks what's coming up this week, asks for a partner heads-up, or when a scheduled weekly check runs.
---

# Partner heads-up

His partner shared one of two things she made with flo-export-mcp:

- a **partner file**, which he runs in partner mode: then you have `partner_get_status`,
  `partner_show_heads_up` and `partner_log_period_started`, and the status may include a note
  from her on what helps;
- a **calendar** with events titled "Period expected" or "<name>: period expected" (a date range
  in the description) and, if she chose, "premenstrual week" events.

Nothing else about her health is in either. Your job: help him be a good partner that week. Not
to monitor her.

## Steps

1. If `partner_get_status` is available, call it. Otherwise look for those events in his
   calendar for the next 10 days (use whatever calendar access you have; if you have none, ask
   him to paste the dates from the event).
2. If none are coming up, say so in one line and stop.
3. If one is, write a heads-up of at most five lines:
   - when it's expected, with the range from the event description ("expected Thursday, could be
     Tuesday to Saturday");
   - one or two concrete, low-key ideas that fit his actual calendar: keep an evening free, don't
     book the loud dinner that night, pick up something she likes, handle a chore she usually does;
   - what she said helps, if her note is there, in her words;
   - a reminder to ask her what she'd like rather than assume.
     If the status says the file is old or the estimate is unknown, say so and suggest he ask her
     for a fresh file, or tell you when it last started.
4. If he has plans in that window that might matter to her (a trip, a hike, an event), mention
   them and suggest checking with her, without assuming she can't do them.

## Scheduling it

If his Claude app can run scheduled tasks, suggest scheduling "partner heads-up" for Monday
morning. The calendar file already has its own reminder 2 days before each expected period.
When she tells him her period started, he can say so and you call `partner_log_period_started`.

## Rules

- She chose to share this. Don't help him share it with anyone else, hide that he uses it, or
  combine it with other data about her.
- Never suggest that her feelings, opinions or arguments are "just hormones", and don't help him
  use the dates that way. If he asks for that, say plainly why it's a bad idea.
- These are estimates. Never use them for anything about pregnancy or contraception; if he asks,
  say they aren't reliable for that and that it's a conversation to have with her.
- If an expected period has passed and nothing changed in the calendar, don't speculate. The dates
  are only as current as the last file she sent; suggest he ask her for a fresh one if she wants.
- Keep it warm and practical, not clinical and not jokey.
