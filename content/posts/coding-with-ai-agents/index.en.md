---
title: "We code with AI, and it says so on the label"
description: "One file of rules, forty-three how-to sheets and a mandatory signature: how we put AI agents to work on BusyPeople, and why we tell you."
date: 2026-12-27
mark: "on the label"
cover: commits
coverCount: 208
coverTotal: 218
coverLabels: ["commits co-signed by an AI", "without a co-signature"]
coverCaption: "The commits of our five public repositories on 27 December 2026: one square per commit, not counting the release bots."
tags: ["ai", "way-of-working", "open-source"]
---

Open the history of BusyPeople and you will often see two names on a commit. One belongs to a human. The other belongs to a colleague who drinks no coffee, takes no holidays and has never asked what the meeting was for.

In our five public repositories, 208 commits out of 218 are co-signed by an AI. That isn't a leak, it's a rule: here, an agent that writes code has to say so. This article is about how we put agents to work, and what we had to write down for it to go well.

## The new hire who starts over every morning

An AI agent is like a very good developer on their first day. Every day. It knows Go, React and SQL better than many of us, but it knows nothing about the house: where a file goes, which command to run, which habit we swore never to fall back into.

You explain these things to a human once, over a coffee. You have to tell an agent again in every conversation. So we might as well write them down.

That's the job of `AGENTS.md`, a file at the root of each repository. [The format is open](https://agents.md), and the idea fits in one sentence: a README, but for agents. The server's is 845 words long. It has the useful commands, then a short list of rules that always apply. Here are three of them, shortened:

> **No `reflect`:** avoid the `reflect` package whenever a typed alternative exists. It is slow and unsafe.

> **Generated files:** never edit or commit `*.gen.go`, `*.sql.go`, `*.enum.go` or `*.pb.go`.

> **Product name:** write it `BusyPeople` in every text, translation, title, label and doc.

The last one comes from the web app. Yes, we have a rule for spelling our own name.

Some tools look for a file named `CLAUDE.md` instead. Ours is a symbolic link to `AGENTS.md`: one truth, two doors.

## Don't say everything at once

It's tempting to put everything in that file. But nobody remembers forty pages of house rules, and neither does an agent: the more you give it to read, the more the important part gets lost.

So we moved the details into *skills*, sheets sorted by topic. There are 43 of them in our five public repositories, 14 of them for the server:

```text
server/
├── AGENTS.md              always read
├── CLAUDE.md              → AGENTS.md
└── skills/
    ├── ai-contributions/  sign your work
    ├── db-migrations/     change the database
    ├── go-testing/        write a test
    ├── i18n/              translate a text
    └── ...                ten more
```

Each sheet starts with a description that says when to use it. The agent reads the descriptions, and only opens a sheet when the day's work calls for it. To fix a translation, it doesn't need to know how we write a migration. Neither do we, come to think of it.

```mermaid
flowchart LR
    T["A task"] --> A["AGENTS.md<br/>845 words"]
    A -->|if it touches the database| M["db-migrations"]
    A -->|if it touches a text| I["i18n"]
    A -->|always, at the end| C["ai-contributions"]
```

## A good rule says why

"Never name a migration by hand" is a rule. You follow it, or you decide you know better. Here is what our sheet really says:

> Never write or rename a migration file by hand, and never pick its timestamp: a guessed one can sort before migrations already applied, or after ones added later.

With the reason, the rule also covers the cases we hadn't thought of. That's true for an agent, and just as true for the person who joins in six months. Our contribution guides say it plainly: these rules are for humans and agents alike.

Our sheets also keep a record of our small embarrassments. The one about translations explains that the word "Title" first meant a person's title. So in French, a calendar event asked for its "Civilité", as in Mr or Mrs. How should one address a Monday meeting? The sheet now explains how to pin down the meaning of a short word before translating it.

## What a machine can check, a machine checks

A written instruction is still only an instruction. It can be forgotten, misread, or interpreted with great creativity. So as soon as a rule is mechanical, we prefer a tool that says no:

| The rule | Who says no |
| --- | --- |
| Never push to the main branch | a Git hook, then GitHub |
| Don't commit generated code | the hook and `make lint` |
| Write migrations in our SQL style | `sqlcheck`, our own tool |
| Declare public code before private code | `funclayout`, our own tool |

The nice part is that the tool answers right away, with a clear message, and the agent fixes the mistake before we even see it. The tool also never gets tired of repeating itself. We do.

## Signing your work

That leaves the rule we care about most. Every commit written by an agent ends with its signature:

```text
docs(tooling): list ai-contributions in the AGENTS.md skills table

Co-authored-by: Claude Opus 5.5 <noreply@anthropic.com>
```

And every pull request asks the question outright:

```markdown
## AI assistance

- [ ] No AI tool wrote any part of this change.
- [ ] AI tools helped. Tool and model:
```

The instruction we give agents is just as direct: *never present your work as purely human*. The agent has to tick the box itself, without waiting for someone to think of it.

Why do we care so much? Not to find someone to blame, but to know where to look. Code written by an AI goes wrong in its own way. A tired human forgets a comma. An AI in great shape calls, with admirable confidence, a function that doesn't exist. It can also miss an edge case, or redo the kitchen when you asked it to change a light bulb. When you know who wrote the code, you know what to read more closely.

It's also a matter of honesty. Our code is public, so is its history, and a tidied-up history is no use to anyone.

## The last box is for a human

One box in the pull request isn't for the agent:

```markdown
- [ ] I read and understand every line of this change, AI-written or not,
      and can contribute it under the MIT license.
```

Our sheet asks the agent to leave it empty, unless the human has told it they reviewed the change. A signature doesn't transfer responsibility: the person who opens the pull request is its author, and they are the one who answers the questions.

So "the AI wrote it" is not an acceptable answer. Neither is "the dog ate my tests".

If you want to contribute to BusyPeople with an AI, you're welcome to. We'd be in no position to object. We only ask you to say so. A pull request where the AI shows but isn't mentioned may be closed.

## What this doesn't guarantee

Nothing technical detects a missing signature. Our hook keeps the ones it finds, it doesn't make up the ones that aren't there. The system relies on agents that follow the instruction, and on humans acting in good faith. That's less solid than a compiler.

Our 208 commits out of 218 don't tell you how much of the code comes from an AI either. A co-signed commit can hold one line from an agent, or a thousand. And among the other ten are the big first commits of the server and the web app, which sum up everything that happened before the code was opened.

Finally, a file of rules ages like any other documentation. A wrong rule is even worse than a missing one: a human shrugs, an agent applies it with enthusiasm.

## This article too

You may have guessed. This article was written with Claude, from our repositories, then reviewed by a human. It would have been awkward to talk to you about transparency for this long and forget that detail.

Everything is public, if you want to borrow from it or catch us out:

- [`AGENTS.md`](https://github.com/busypeopleapp/server/blob/next/AGENTS.md), the server's rules;
- [`skills/`](https://github.com/busypeopleapp/server/tree/next/skills), its fourteen sheets;
- [the sheet about signing](https://github.com/busypeopleapp/server/blob/next/skills/ai-contributions/SKILL.md), yours to copy;
- [the contribution guide](https://github.com/busypeopleapp/server/blob/next/CONTRIBUTING.md), for humans.

Co-authored-by: Claude, obviously.
