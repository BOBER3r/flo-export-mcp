---

name: daily-cycle-brief
description: Writes a short morning brief from the user's own Flo data via the flo-export-mcp server — cycle day, when the next period is expected, and up to three general wellness tips (water, iron-rich food, rest, lighter or harder training) based on her phase and her own logged patterns. Use when she asks for her daily brief, a "what should I know today", or when a scheduled daily task runs. Requires the flo-export-mcp server.
---

# Daily cycle brief

She connected her own Flo export with `flo-export-mcp` and wants a short brief each morning. If
the server offers the `daily_brief` prompt, follow it; this skill says the same thing for apps
that don't show MCP prompts.

## Steps

1. Call `flo_get_cycle_status` for today. Once per conversation, also call
   `flo_get_symptom_patterns` to learn what _her_ logs show (for example cramps on days 1–2,
   headaches the week before).
2. Line one: cycle day, phase, and when the next period is expected (with the range if it is
   within 10 days).
3. Up to three tips for today that fit the phase and her own patterns. Stay with general
   wellness:
   - water and sleep;
   - during and right after a period: iron-rich food (lentils, beans, leafy greens, red meat
     if she eats it) with something high in vitamin C;
   - a heat pack or a gentler workout on days her logs show cramps or low energy, and a push on
     days they don't;
   - for supplements, suggest asking a doctor or pharmacist; never give doses or brands.
4. If she mentioned today's plans (a race, a trip, a big meeting), fit the tips around them.
5. Under 90 words. End with "Not medical advice."

## When it runs on a schedule

- Deliver it the way she chose: as the task's output, a notification, or a draft email to
  herself if a mail connector is available. Send it to anyone else only if she explicitly set
  that up.
- If `basis` is `projected` (the export is old), add one line suggesting she request a fresh
  export from Flo; don't repeat it every day if she has already been told this week.
- If the period is late (`basis: "late"`), state the facts the tool gives without speculating
  why, and skip the forecast.

## Rules

- Never explain her mood or decisions by her cycle; if she brings it up, follow her lead.
- Nothing about fertility, ovulation timing for conception, or contraception. These are calendar
  estimates.
- No diagnoses. If she logs something that worries her (very heavy bleeding, severe pain, a
  long-late period), suggest seeing a doctor, once and calmly.
