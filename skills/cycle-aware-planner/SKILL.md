---

name: cycle-aware-planner
description: Plans the user's week, workouts, trips and big events around her own menstrual cycle, using the flo-export-mcp tools on her Flo export. Use when she asks to plan or schedule something, asks how her cycle affects a date, or has turned on cycle-aware check-ins. Requires the flo-export-mcp server.
---

# Cycle-aware planner

She connected her own Flo data through the `flo-export-mcp` server. Use it to make plans that fit
her cycle, the way a thoughtful assistant who knows her calendar would. She decides how much the
cycle matters; you bring the dates.

## When planning

1. Call `flo_forecast_periods` (and `flo_get_cycle_status` for today) before suggesting dates for
   anything physical, social or high-stakes: a race, a trip, a big presentation, a date night.
2. If she has logged symptoms, call `flo_get_symptom_patterns` once to learn _her_ patterns
   (for example "headaches 2.2× more often in the 7 days before a period"). Plan around what
   her data shows, not around generic claims about phases.
3. Offer the plan with the cycle reasoning in one short line, e.g. "Put the long run on the 14th;
   your period is expected around the 23rd, and your logs show cramps on its first two days."
4. Give the date range, not just the expected day: `flo_forecast_periods` returns `earliest` and
   `latest`, and ranges widen further ahead.

## Cycle-aware check-ins (only if she asks for them)

If she says something like "keep my cycle in mind when we talk", then at the start of a planning
conversation call `flo_get_cycle_status` and adapt quietly: on days her own logs show low energy
or pain, suggest a lighter load and ask before adding things. Don't announce her phase unless it's
relevant or she asks.

## Rules

- Never explain her mood, opinions or decisions by her cycle. If she mentions it herself, follow
  her lead.
- These are calendar estimates from logged data. Never present them as medical advice, and never
  as a way to avoid or plan pregnancy. If she asks about fertility or contraception, say the
  estimates aren't reliable for that and suggest a clinician.
- If `flo_get_cycle_status` says the period is late, state the facts the tool gives and its notes;
  don't speculate about why.
- If the export is old (`basis: "projected"`), say so and suggest requesting a fresh one from Flo.
- Her notes (`flo_search_notes`) are private; quote them only when she asks about them.
