# Claude skills

Three optional [Agent Skills](https://docs.claude.com/en/docs/agents-and-tools/agent-skills/overview)
that build on flo-export-mcp:

| Skill                                                 | For                                                                                                                                   | Needs                                                                                       |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| [`daily-cycle-brief`](daily-cycle-brief/SKILL.md)     | Her: a short morning brief (cycle day, next period, up to three wellness tips from her own patterns), made for a scheduled daily task | The flo-export-mcp server with her export                                                   |
| [`cycle-aware-planner`](cycle-aware-planner/SKILL.md) | Her: plans workouts, trips and events around her own cycle, and can keep it in mind in check-ins if she asks                          | The flo-export-mcp server with her export                                                   |
| [`partner-heads-up`](partner-heads-up/SKILL.md)       | Her partner: a short weekly heads-up from the calendar she shared, with practical ideas                                               | The partner calendar file imported into his calendar, and calendar access in his Claude app |

**Install:** in Claude Code, copy a skill folder to `~/.claude/skills/`. In the Claude apps, zip the
folder and upload it as a skill in your settings.

The partner calendar is made by her, from her export, on the website or with
`flo-export-mcp --export <file> --partner-calendar partner.ics`. It contains only expected period
dates for the next six months, and a reminder two days before each.
