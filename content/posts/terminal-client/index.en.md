---
title: "Finally, a productivity tool your sysadmin will use"
description: "Completion that asks the server, pictures made of text, and a live chat: how we built a BusyPeople client for people who don't like the mouse."
date: 2027-01-01
mark: "will use"
cover: byname
coverLabels: ["You type", "You get"]
coverCaption: "The start of a last name, one press of Tab, and the shell writes the right email address."
tags: ["go", "terminal", "cli"]
---

Meet Sam. Sam is a sysadmin, and he doesn't exist. If he reminds you of someone at work, that's statistics.

Say "interoperability", and you picture people from two teams having a nice chat. Sam pictures a pipe. Say "errors should be clearly identified", and you see a red sticky note on a kanban board. He sees stderr and an exit code. And having to use the mouse makes him angrier than having to empty the drip tray of the coffee machine.

Then there is Claire, the product owner. Every day for ten years, she has asked him: "Would you please check JIRA and update the board?" Every day, Sam says "yes". That's about 2,200 yeses. In the evening, Claire updates the board.

Sam isn't lazy. He automated the backups, the updates and, some say, the "yes". But the board lives in a browser, behind a login page, three menus and a mouse.

We have a web app and a desktop app. Both have buttons. Sam told us, in detail, what we could do with the buttons.

So we wrote `bp`, the BusyPeople client for the terminal: tasks, pages, calendar, chat. It's in Go, and its first version came out on 24 December 2026. As a Christmas present for a sysadmin, we think it beats the Star Wars socks. (He's wearing them. That's not the point.)

Today, the footer of the website is broken, and Bob Martin is the one who can fix it. We'll follow Sam as he gives Bob the task, looks at a screenshot and waits for an answer, without his hands leaving the keyboard. Snippets come from the repository, some of them shortened.

## First, the pipe

Sam doesn't read the documentation of a new tool. He pipes something into it and watches what happens:

```sh
make test | bp messages send general
```

The result of the tests lands in the general channel. Interoperability, as he understands it.

Then he makes a mistake, on purpose, to see how the tool behaves under pressure:

```sh
$ bp tasks lst > tasks.txt
bp: bp tasks has no command lst: did you mean bp tasks list?
$ echo $?
2
```

The error went to stderr, so it isn't hiding in `tasks.txt`. The exit code is 2, for a wrong command line. It would be 3 if he weren't signed in, and 4 if what he asked for didn't exist. Add `--json`, and the output is ready for the next pipe.

Sam nods, once. From him, that's a standing ovation.

## It adapts to Sam, not the other way round

The same command changes its manners depending on who is asking.

**Sam knows what he wants.** Everything fits on the command line, and `bp` asks nothing:

```sh
bp tasks create "Renew the domain name" --project website --assignee me --due friday
```

**Sam hasn't had his coffee.** He leaves the name out, and `bp` opens a form for what's missing, choices included:

![A form in a terminal: the name Fix the footer, a description, a list of statuses, and a list of members where Bob Martin is selected](form.png "The form of `bp tasks create`, drawn with Bubble Tea. Not a mouse in sight.")

The form only opens when there is someone to fill it in. In a script, a missing argument is an error with exit code 2, because a cron job that waits for an answer at 3 a.m. waits for a long time.

**Sam is asleep.** With `--json`, a command never asks anything and prints JSON, ready for a script, a crontab or a CI pipeline. `--jq` filters it on the way out, even if `jq` isn't installed. This one goes in the crontab, and logs every weekday at 8 how many tasks are waiting for him:

```text
0 8 * * 1-5  bp tasks mine --all --jq length >> ~/tasks.log
```

So far, the curve only goes up. In a CI pipeline, the same idea stops a release while the milestone still has open tasks:

```sh
open=$(bp tasks list --project website --milestone "Version 2" --all --jq length)
[ "$open" = 0 ] || exit 1
```

There, `BP_TOKEN` and `BP_WORKSPACE` stand in for signing in.

**Sam wants things to happen by themselves.** Some commands never end: they follow a chat, your notifications, or what changes in your projects. With `--jsonl`, they print one line of JSON per event, as it happens. Put a loop behind it, and you have your own IFTTT, minus the account, the app and the icons:

```sh
bp notifications watch --jsonl --jq .text |
  while read -r text; do say "$text"; done
```

On a Mac, this reads his notifications out loud. It lasted one morning, in an open-plan office.

**Sam rejects AI.** He says so at lunch, loudly. In the evening, he runs this:

```sh
bp skill add --agent opencode
```

It installs a *skill*: a few pages of Markdown that teach a coding agent to use `bp`, with its commands, its exit codes, and the rule to ask before changing anything. He needs neither Claude Code nor Cursor for that, though both work too, like Codex, Gemini CLI and GitHub Copilot. There is also a shared folder, `.agents`, that several agents read. We won't tell anyone, Sam.

## Tab asks bp

Now the footer. Sam types this:

```sh
bp tasks create "Fix the footer" --assignee mart
```

He presses Tab, and `mart` becomes `b.martin@example.com`. One eyebrow goes up.

A shell knows nothing about Bob. On Tab, the completion script runs `bp` itself, with the words typed so far and one more flag:

```sh
bp tasks create "Fix the footer" --assignee --generate-shell-completion
```

`bp` prints the possible values, one per line, each with a description, and the shell shows them. That part comes from [urfave/cli](https://github.com/urfave/cli), the library we use for commands. For the values, we ask the server, like any other command would.

By default, only values that *start* with what you typed are kept. That works for commands. It doesn't for people: nobody remembers whether it's `bob@`, `b.martin@` or, because he joined early and nobody stopped him, `bobzilla@`. So our scripts also pass the word being typed, in an environment variable, and `bp` does the sorting:

```go {file="internal/complete/complete.go"}
for _, value := range values {
	switch {
	case strings.HasPrefix(value.Value, word):
		prefixed = append(prefixed, value)
	case strings.Contains(strings.ToLower(value.Value), lower),
		strings.Contains(strings.ToLower(value.Description), lower):
		containing = append(containing, value)
	}
}
if len(prefixed) > 0 {
	return prefixed
}
return containing
```

Values that start with the word win. If there are none, we look for it anywhere, description included. `mart` is in the middle of Bob's address, so it finds him. And since his description is his full name, it would find him behind `bobzilla@` too.

Tasks complete too. Type `15`, and you get task 15, then 150 to 159 if they exist. The API finds a task by its exact number, not by its first digits, so `bp` asks for all eleven at once and keeps the ones that answer. It's about as subtle as ringing every doorbell in the building, but somebody always opens.

## You have two seconds

Sam presses Tab the way others click a pen: often, and without noticing. A slow answer is worse than none, and an error message in the middle of his command line would get us uninstalled. So:

- values are kept on disk for a minute, and the next Tab doesn't touch the network;
- if the server can't be reached, older values are used;
- after two seconds, `bp` gives up without a word, and he types the address himself, like in 1978.

Without any network request, one completion takes about 24 milliseconds on a laptop, including starting the program. The shell starts a new `bp` on each Tab, so this is a good place to be a compiled language. We'll leave it there: Sam has opinions about languages, and we have an article to finish.

## The shell wants to help

Finding values by name confused the shells. They expect values to begin with what you typed, and they are not used to being surprised.

Say Sam types `road`, and two pages match: "Roadmap 2026" and "Roadmap 2027". Pages complete to their id. Ours are UUIDv7, which start with the time of creation, so two pages created around the same time begin with the same characters. Bash sees two values with a common beginning, and does what it always does: it writes that beginning in place of his word. He typed `road`. He now has `01a2`, and a bug report in mind.

The fix in bash is to add the typed word to the list:

```sh {file="internal/app/scripts.go"}
# Matched by name, not by their start: keep the word typed.
if [[ ${#matches[@]} -gt 1 && -n "${cur}" && "${matches[0]}" != "${cur}"* ]]; then
  COMPREPLY+=("${cur}")
fi
```

`road` and `01a2…` have nothing in common, so bash leaves the word alone and lists the choices. In zsh, we ask for a menu instead. fish had no such problem: it already searches descriptions by itself, and its users will tell you so. PowerShell only needed us to remove a filter.

These scripts are generated by urfave/cli, and we change them by replacing exact pieces of text. It's as fragile as it sounds, so we made it fragile out loud:

```go {file="internal/app/scripts.go"}
if !strings.Contains(text, p.old) {
	return fmt.Errorf("%w: no %q", errScriptChanged, p.old)
}
text = strings.Replace(text, p.old, p.new, 1)
```

If an upgrade of the library changes a line we rely on, `bp completion` fails instead of printing a script that is subtly wrong. And because the quoting rules of four shells don't fit in one human head (Sam says they do), a test script starts the real ones, completes the same command lines in each, and compares. It covers bash 3.2 too, the version macOS still ships, and which came out in 2006. It's old enough to vote, and we suspect it would vote against us.

## A screenshot, in text

Someone has added a screenshot of the broken footer to the task. In most teams, this is where Sam sighs and reaches for the mouse. Here, `bp` shows it right in the terminal.

There is no single way to do that. There are three main ones, because terminals agree on standards the way people agree on pizza toppings:

| Protocol | What we send |
| --- | --- |
| [kitty](https://sw.kovidgoyal.net/kitty/graphics-protocol/) | the PNG, in chunks |
| [iTerm2](https://iterm2.com/documentation-images.html) | the PNG, in one go |
| [Sixel](https://vt100.net/docs/vt3xx-gp/chapter14.html) | pixels, in 256 colours, as in the 1980s |
| none of them | [text](https://en.wikipedia.org/wiki/Block_Elements), and a little hope |

With kitty and iTerm2, the terminal gets the original picture. The footer really is broken:

![A website footer whose Visit us and Company menus overlap, with an unfilled year and a Subscribe button cut off by the edge](kitty-iterm2.png "kitty and iTerm2: every pixel, every mistake.")

Sixel comes from the terminals of the 1980s, and works with a palette. Text stays sharp, but gradients turn into bands, most visibly in the sunset on the right:

![The same footer, just as sharp, with visible bands of colour in the gradient](sixel.png "Sixel: 256 colours at most.")

The last row is our favourite. The character `▀` fills the top half of its cell. Give it one colour for the text and another for the background, and one character becomes two pixels:

```go {file="internal/images/print.go"}
fmt.Fprintf(&b, "\x1b[38;2;%d;%d;%d;48;2;%d;%d;%dm▀", t.R, t.G, t.B, u.R, u.G, u.B)
```

At 80 columns, that's a picture 80 pixels wide:

![The same footer in large squares: colours and shapes remain, the text can't be read](half-blocks.png "Half-blocks: 80 columns, 12 lines, 1,920 pixels.")

You can see that there is a footer. You'll have to trust us that it's broken. Sam says it's an improvement.

We made these three pictures by decoding what `bp` sends for the same screenshot, in a window of 80 columns.

To know which protocol to use, we ask the terminal, through [Bubble Tea](https://github.com/charmbracelet/bubbletea), the library that draws our screens. Then we correct it in two cases, both found in VS Code:

- **It can be mistaken for iTerm2.** iTerm2 sets a variable, `LC_TERMINAL`, to announce itself. If you start VS Code from iTerm2, VS Code inherits it, and its terminal introduces itself under a false name. We ignore that variable when `TERM_PROGRAM` says otherwise.
- **It's too modest.** This is rare in software. Its terminal says it can do Sixel. It also draws iTerm2 images, in full colour, and doesn't mention it. So we use those.

If you see blocks where you expected a picture, `bp doctor` says which protocol was chosen, and what to change in tmux or VS Code.

## Bob answers

`bp chat` opens the chat full screen: conversations on the left, messages on the right, threads, reactions, and who's online. It doesn't use the mouse at all. We could call it a missing feature. Sam calls it the best one.

It reminds Sam of the good old days of IRC. For him, the good old days were yesterday evening. For the rest of us, it has been a while.

New messages arrive through a WebSocket, but we don't display what comes out of it. A chat event only means "something changed", and `bp` then reads the conversation again through the API:

```mermaid
sequenceDiagram
    participant B as Bob
    participant S as Server
    participant T as bp chat
    B->>S: "Footer fixed"
    S-->>T: something changed
    T->>S: read the messages
    S->>T: "Footer fixed"
```

That's one more request, and a lot less code. New message, edit, deletion, reaction: they all take the same path, so there's only one way to be right, and one place to be wrong.

It also makes busy chats easy. Events go through a Go channel with room for a single one:

```go {file="internal/live/live.go"}
select {
case changed <- struct{}{}:
default: // One is waiting: it will read this change too.
}
```

If you've read [the article on our outbox](../transactional-outbox/), you know this one: it's the same bell. When ten people answer "same here" during a read, that's one more read, not ten.

And when the connection drops? The server doesn't send again what you missed, so `bp` reads everything once when the socket opens again. In between, it asks every five seconds. The chat gets slower, but it doesn't stop. Sam, who has spent evenings with networks that did, appreciates it.

One last detail: a message is marked as read only if the end of the conversation is on screen *and* the terminal has the focus. Sam has fourteen terminals open and remembers nine of them. Without that rule, a `bp chat` forgotten in the tenth would read everything for him, very fast, and tell Bob he had seen it.

## What it doesn't guarantee

- **That everyone is in the list.** Completion asks for 100 values at most. In a larger workspace, Bob may not be among them, and he may enjoy it. His full address still works.
- **That the list is fresh.** Someone who joined thirty seconds ago may be missing for another thirty. Let them find the coffee machine first. Its tray is full.
- **That you'll know why Tab did nothing.** No match, no network and a server that is too slow all look the same: nothing. That's the price of staying quiet. Run the command itself to see the error.
- **That names stay names.** A page or a status with a space in its name completes to its id, because the scripts would split it in two. It works, but it isn't pretty. Sam has never put a space in a name in his life, and considers this your problem.
- **That commands won't change.** `bp` is young, and they may still move until version 1.0.0. Read the changelog before you put `bp` in a cron job. Sam already has three.

## Try it

Install `bp`, then sign in to your workspace. The page opens in your browser, so you'll need the mouse one last time:

```sh
brew install busypeopleapp/tap/bp
bp auth workspace team.example.com
```

On Linux, there are apt and rpm packages: [the documentation](https://docs.busypeople.app/en/cli/what-is-bp) has the commands. For Tab, `bp completion --help` gives the line to add for your shell.

Then, a day in Sam's life. In the morning, before saying hello to anyone, he checks what needs him, and what broke during the night:

```sh
bp home
bp messages list incidents --since yesterday
```

He gives Bob the footer, with a deadline:

```sh
bp tasks create "Fix the footer" --project website --assignee b.martin@example.com --due friday
```

He finds half an hour when Bob and he are both free, to talk about footers in general:

```sh
bp calendar free b.martin@example.com --duration 30m
```

The certificate of the shop expires next week. Last year, everybody remembered it at the same time, one minute after it expired. So:

```sh
bp reminders add "friday 9:00" "Renew the certificate of the shop"
```

His backup script now asks for help by itself. Nothing is sent when all goes well, because Sam believes that good news is noise:

```sh
pg_dump shop > shop.sql || bp messages send incidents "The backup of the shop failed"
```

Someone asks how full the disks are. He could answer. He uploads the evidence:

```sh
df -h | bp files upload --name disks.txt
```

And when Bob is done, so is the task:

```sh
bp tasks done 128
```

No account yet? These two work without one. The first shows what your terminal can draw, the second what the shell receives when you type `remind` and press Tab:

```sh
bp doctor
BP_COMPLETION_WORD=remind bp --generate-shell-completion
```

As for the footer, Bob fixed it in four minutes. Sam closed the task without leaving his terminal, and went to empty the drip tray. It was his turn. There is no command for that yet.

That evening, Claire opened the board to update it. It was already done. She refreshed the page, twice.

The code is open source, in [busypeopleapp/cli](https://github.com/busypeopleapp/cli):

- [`complete.go`](https://github.com/busypeopleapp/cli/blob/main/internal/complete/complete.go) and [`scripts.go`](https://github.com/busypeopleapp/cli/blob/main/internal/app/scripts.go), the completion and its patches;
- [`check.sh`](https://github.com/busypeopleapp/cli/blob/main/scripts/completion/check.sh), which runs the real shells;
- [`images.go`](https://github.com/busypeopleapp/cli/blob/main/internal/images/images.go) and [`print.go`](https://github.com/busypeopleapp/cli/blob/main/internal/images/print.go), the pictures;
- [`live.go`](https://github.com/busypeopleapp/cli/blob/main/internal/live/live.go), the bell.
