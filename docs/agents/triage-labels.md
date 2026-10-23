# Triage Labels

The skills speak in terms of five canonical triage roles. This file maps those roles to the actual label strings used in this repo's issue tracker.

| Label in mattpocock/skills | Label in our tracker | Meaning                                  |
| -------------------------- | -------------------- | ---------------------------------------- |
| `needs-triage`             | `needs-triage`       | Maintainer needs to evaluate this issue  |
| `needs-info`               | `needs-info`         | Waiting on reporter for more information |
| `ready-for-agent`          | `ready-for-agent`    | Fully specified, ready for an AFK agent  |
| `ready-for-human`          | `ready-for-human`    | Requires human implementation            |
| `wontfix`                  | `wontfix`            | Will not be actioned                     |

When a skill mentions a role (e.g. "apply the AFK-ready triage label"), use the corresponding label string from this table.

## Wie die Labels hier angewendet werden

Der Tracker ist lokales Markdown (siehe `issue-tracker.md`), nicht GitHub. Die Labels werden deshalb
als `Status:`-Zeile am Kopf der Ticketdatei festgehalten, nicht per `gh label create` gesetzt:

```md
Status: needs-triage
```

Beim Wechsel des Status wird der Wert der Zeile ersetzt, keine zweite Zeile angelegt.
