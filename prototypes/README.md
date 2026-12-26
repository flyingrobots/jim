---
title: Jim prototypes
summary: Find a runnable interaction study and the issue behind it.
type: reference
created: 2026-12-20T12:08:00-08:00
---

# Jim prototypes

Keep each runnable prototype in its own directory under `prototypes/`. Give it a README with the question it explores, a link to the GitHub issue when available, and instructions for starting, trying and exiting it. Keep supporting fixtures and checks beside the prototype. Use synthetic data and leave participant records out of the repository.

| Prototype | Question | Issue |
| --- | --- | --- |
| [History drawer](history-drawer/README.md) | Can you judge a past edit from the drawer alone? | [#743](https://github.com/flyingrobots/jim/issues/743) |
| [History preview](history-preview/README.md) | Can you tell what restoring a revision will change? | [#743](https://github.com/flyingrobots/jim/issues/743) |
| [Native History probe](history-provider/README.md) | Can a cursor split two decisions at the same tick? | [#744](https://github.com/flyingrobots/jim/issues/744) |
| [History qualification](history-qualification/README.md) | Do three callers receive the same authorized edit history? | [#758](https://github.com/flyingrobots/jim/issues/758) |

_Table 1. History interaction studies and provider qualification._

For a fresh usability session, give the participant only the [reader exercise](../docs/design/0165-history-reader.md) before showing the controls or discussing the design.
