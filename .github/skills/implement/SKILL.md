---
name: implement
description: "Implement a piece of work from a spec or a set of tickets in the current context. Use when the user says to build, implement, or work a ticket; drives tdd at pre-agreed seams and closes out with code-review before committing."
---

Implement the work described by the user in the spec or tickets.

If the user passes a ticket reference, fetch it from the issue tracker and state its title before starting. If the reference is ambiguous, ask.

Call the Skill tool with "tdd" where possible, at pre-agreed seams.

Run typechecking regularly, single test files regularly, and the full test suite once at the end.

Once done, call the Skill tool with "code-review" to review the work.

Commit your work to the current branch.
