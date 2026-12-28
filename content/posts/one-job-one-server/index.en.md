---
title: "Running a job on only one server at a time, with just a Postgres lock"
description: "How BusyPeople servers take turns on the same job with one SQL query, and the bug this article made us find."
date: 2026-12-28
mark: "only one"
cover: onelock
coverLabels: ["Three servers ask Postgres for the same lock", "Server", "Runs the job", "Skips this turn"]
coverCaption: "Same question, same moment, three servers. Postgres answers true to only one of them: that server runs the job, the others come back later."
tags: ["postgresql", "go", "concurrency"]
---

Every five minutes, a BusyPeople server looks for people with unread messages and sends them an email. With one server, that's a timer and a query. With three servers, it's three timers, three queries, and three copies of "You have unread messages" in the same inbox. Nothing says "we value your attention" quite like it.

So we want a job to run on one server at a time, whichever it is. This article follows that email job, from its timer to the lock that guards it. Then it covers what the lock doesn't do, including a bug of ours that we found while writing these lines. Snippets come from the repository, some of them shortened.

## Three timers, one job

All our servers run the same program, and each one starts the same loop:

```go {file="internal/pkg/chats/emails.go"}
func (i *Instance) runEmailsJob() {
	t := time.NewTicker(emailsPeriod) // 5 minutes
	defer t.Stop()
	for {
		select {
		case <-t.C:
			if n, _, err := i.SendEmails(i.runningCtx, time.Now()); err != nil {
				i.logger.Warn("chat emails job failed", zap.Error(err))
			} else if n > 0 {
				i.logger.Info("queued chat emails", zap.Int("count", n))
			}
		case <-i.runningCtx.Done():
			return
		}
	}
}
```

We could name one server "the one that sends emails". Then we'd have to choose it, tell the others, notice when it dies and choose again. That is an election, with everything people love about elections.

Above all, we want our servers to stay easy to multiply. To add one, you start it, and that's all: it doesn't have to know the others, or to vote. A database is another story. Making one grow is a profession, which is exactly why managed databases exist. We might as well leave the hard part where it already is.

And all our servers share that database. Clients that all want the same thing at the same time are what it sees all day. So we took a bold stance: PostgreSQL knows more about concurrency than we do. Our own humility impresses us.

## A lock on nothing in particular

PostgreSQL has *advisory locks*. They protect no row and no table. They protect a number, and what the number means is our business:

```sql
SELECT pg_try_advisory_xact_lock(hashtextextended('chats.emails', 0));
```

Read from the inside out:

- `hashtextextended` turns the job's name into a 64-bit integer, because the lock wants a number and we'd rather read a name;
- `try` means "don't wait": the answer is `true` if we got the lock, `false` if someone else has it;
- `xact` ties the lock to the transaction: it goes away with the commit or the rollback.

There is no function to release it by hand, so nobody can forget to call it. We are very good at forgetting to call things.

## The helper

Everything fits in one function, `RunExclusive`. Here it is, with its error messages removed:

```go {file="internal/pkg/db/exclusive.go"}
func RunExclusive(
	ctx context.Context,
	h Handler,
	name string,
	fn func(ctx context.Context, tx pgx.Tx) error,
) (bool, error) {
	tx, err := h.Write().GetConn().Begin(ctx)
	if err != nil {
		return false, err
	}
	defer func() {
		if tx != nil {
			_ = tx.Rollback(ctx)
		}
	}()

	var locked bool
	if err = tx.QueryRow(ctx,
		"SELECT pg_try_advisory_xact_lock(hashtextextended($1, 0))", name,
	).Scan(&locked); err != nil {
		return false, err
	}
	if !locked {
		return false, nil // someone else is on it
	}

	if err = fn(ctx, tx); err != nil {
		return true, err
	}
	if err = tx.Commit(ctx); err != nil {
		return true, err
	}
	tx = nil
	return true, nil
}
```

Two details matter.

**Not getting the lock is not an error.** The function returns `false, nil`. With three servers, two refusals are a normal day, not two lines of red in the logs.

**The lock is taken on the write connection.** Reads can have a connection of their own, possibly to a replica. An advisory lock lives in the memory of one PostgreSQL server and isn't replicated. Two servers asking two different databases would both hear "yes", which is a pleasant answer and a useless one.

On 28 December 2026, twenty-two jobs go through this function: unread emails, document reminders, data exports, monthly partitions, and so on. Each has its own name, so they don't get in each other's way.

## The email job, under lock

And here is our job, shortened to its skeleton:

```go {file="internal/pkg/chats/emails.go"}
ran, err := db.RunExclusive(ctx, i.db, emailsJob, func(ctx context.Context, tx pgx.Tx) error {
	rows, err := i.db.Write().GetRepository().WithTx(tx).
		SelectChatEmailItems(ctx, params) // who is due an email?
	if err != nil {
		return db.Error(err)
	}
	for _, b := range emailBatches(rows) {
		queued, sendErr := i.sendEmail(ctx, tx, b, now)
		// ...
	}
	return nil
})
```

The important word is `tx`. The job writes in the transaction that holds the lock. For each person, `sendEmail` does two things in it: it adds the email to a queue, which is a table, and it records that this person was emailed. No mail server is called here. Another part of BusyPeople reads the queue and does the sending.

```mermaid
%%{init: {"sequence": {"width": 100, "actorMargin": 24, "diagramMarginX": 8}}}%%
sequenceDiagram
    participant A as Server A
    participant P as Postgres
    participant B as Server B
    A->>P: BEGIN, lock?
    P-->>A: true
    B->>P: BEGIN, lock?
    P-->>B: false
    B->>P: ROLLBACK
    Note over B: next try in 5 min
    A->>P: queue the emails
    A->>P: record who got one
    A->>P: COMMIT
    Note over P: lock released
```

If server A dies before its commit, everything goes together: PostgreSQL rolls back the queued emails and the records, and releases the lock. The next server to wake up starts from a clean state. Nobody has to come and remove a stale file named `job.lock.old2`.

## The lock isn't what prevents duplicates

Now for the first trap. The timers of our servers start when the servers do, so they don't tick together. Suppose the job takes two seconds:

| Time | Server A | Server B |
| --- | --- | --- |
| 10:00:00 | takes the lock | |
| 10:00:02 | commits, releases the lock | |
| 10:00:40 | | wakes up, and takes the lock: it's free |

Server B did nothing wrong. The lock keeps two runs from *overlapping*, not from *following each other*. With the lock alone, everyone gets the email twice, forty seconds apart. In a very orderly fashion, though.

The comment above `RunExclusive` says so: "Guarded jobs must still be idempotent". In other words, a second run must find nothing left to do. For our emails, that's the purpose of the record:

```sql {file="internal/pkg/db/repository/chats_emails.sql"}
INSERT INTO chats_email_prefs (workspace, "user", last_emailed_at, emailed_until)
VALUES (...)
ON CONFLICT (workspace, "user") DO UPDATE SET
    last_emailed_at = EXCLUDED.last_emailed_at,
    emailed_until   = EXCLUDED.emailed_until;
```

`emailed_until` says up to when we have already looked at the messages, and `last_emailed_at` when we last wrote. The query that finds the people to email reads both:

```sql {file="internal/pkg/db/repository/chats_emails.sql"}
AND cm.created_at > COALESCE(p.emailed_until, sqlc.arg(since)::TIMESTAMPTZ)
AND (p.last_emailed_at IS NULL OR p.last_emailed_at <= CASE
    WHEN p.mode = 'daily' THEN sqlc.arg(daily_before)::TIMESTAMPTZ
    ELSE sqlc.arg(batched_before)::TIMESTAMPTZ
END)
```

Server B takes the lock, runs this query, sees what A has just recorded, and goes home. So each has its role: the lock handles "at the same time", the record handles "again".

## The bug we found while writing this

For this article, we wanted to explain what happens when the connection that holds the lock drops. So we read our jobs again with that question in mind. The one that builds data exports had an answer we didn't like.

A member can ask for an archive of their data. Building it can take a while, and the files go to a storage, not to the database. So this job uses the lock's transaction only to hold the lock, and does its work outside it. When the connection drops, PostgreSQL releases the lock, and nothing tells the server that is still building:

```mermaid
%%{init: {"sequence": {"width": 100, "actorMargin": 24, "diagramMarginX": 8}}}%%
sequenceDiagram
    participant A as Server A
    participant P as Postgres
    participant S as Storage
    participant B as Server B
    A->>P: takes the lock
    A->>S: starts export.zip
    Note over A,P: connection lost
    Note over P: lock released
    B->>P: takes the lock
    B->>S: writes export.zip
    B->>P: marks it ready
    A->>S: finishes export.zip
    A->>P: marks it ready?
    P-->>A: nothing to update
    Note over A,P: "Failed, cleaning up"
    A->>S: deletes export.zip
```

Both servers wrote to the same path. The slower one found the export already ready, took that for a failure, and carefully deleted the file. The result: an export marked ready, its requester told, and no archive behind it. This is someone's copy of their own data, so "carefully" isn't much of an excuse.

Reading on, we found a second way to get there, with a single server. The commit that marks the export ready succeeds, but the connection drops before the answer arrives. The server sees an error, concludes that the export failed, and deletes the archive of an export that is ready. An error on a commit doesn't prove that the commit failed. It only proves that we don't know.

### The fix

It is merged, in [this pull request](https://github.com/busypeopleapp/server/pull/72), and it doesn't touch the lock. First, each attempt gets a path of its own:

```diff {file="internal/pkg/exports/build.go"}
-path := fmt.Sprintf("exports/%s/%s.zip", e.Workspace.IDV7, e.ID)
+path := fmt.Sprintf("exports/%s/%s-%s.zip", e.Workspace.IDV7, e.ID, types.NewIDV7Random())
```

Before writing anything, the attempt records that path in the export's row. This is `ClaimWorkspaceExport`, shortened:

```sql {file="internal/pkg/db/repository/exports.sql"}
WITH previous AS (
    SELECT id, "storage", "path" FROM workspaces_exports
    WHERE id = sqlc.arg(id)::UUID AND status = 'pending'
    FOR UPDATE
)
UPDATE workspaces_exports e SET "path" = sqlc.arg(object_path)::TEXT -- and the storage
FROM previous p
WHERE e.id = p.id
RETURNING p."storage", p."path";
```

It returns the path of the previous attempt, so that what a crashed server left behind can be deleted. Then only the last attempt to claim the export can mark it ready. That takes one more condition in `MarkWorkspaceExportReady`:

```sql {file="internal/pkg/db/repository/exports.sql"}
WHERE id = sqlc.arg(id)::UUID AND status = 'pending' AND "path" = sqlc.arg(object_path)::TEXT
```

An attempt that was overtaken now deletes its own file, and never the one that is ready. And when we don't know whether the commit went through, we keep the archive:

```go {file="internal/pkg/exports/build.go"}
if err = i.markReady(ctx, e, storageID, path, size); err != nil {
	// Unless it may be ready: the next attempt or the cleanup deletes
	// the object if it is not.
	if !errors.Is(err, errUnknownCommit) {
		_ = drv.Delete(context.WithoutCancel(ctx), path)
	}
	return err
}
```

### The proof

The new tests replay both stories: two servers on the same export, then a commit whose answer gets lost. Without the fix they fail, because the archive is missing. With it, they pass.

Those tests simulate the database, so we also did it once by hand, on a real PostgreSQL 18: two instances, and the lock's connection cut in the middle of the first build. Before the fix, the export was ready, with no archive. After it, the export was ready, with one archive. That is the number we were hoping for.

### What remains

Two servers can still build the same export at once: the extra work is thrown away. If an overtaken server fails to upload its file, that still counts as a failed attempt. And an archive can be left behind, when its deletion fails or when a server crashes after being overtaken. We prefer one file too many to one too few.

## When we do want to wait

The same kind of lock has a more patient version, without `try`. We use it for limits. A workspace can only invite so many external people a day, and two requests that count at the same time could both find the last seat free:

```sql {file="internal/pkg/db/repository/guests.sql"}
SELECT pg_advisory_xact_lock(hashtextextended('guests:' || sqlc.arg(workspace)::UUID::TEXT, 0));
```

Here the second request must not give up: someone is waiting for its answer. It stands in line, then counts once the first has committed. The name contains the workspace's identifier, so each workspace has its own line.

And sometimes, one server at a time is the wrong idea altogether. Our queue of outgoing messages can be shared, so several servers empty it together. There, we lock the rows and not the job, and each server skips those already taken:

```sql {file="internal/pkg/db/repository/outbox.sql"}
SELECT * FROM outbox
WHERE published_at IS NULL AND fatal IS FALSE
ORDER BY priority, retries, created_at
LIMIT $1
FOR UPDATE SKIP LOCKED;
```

## What it doesn't guarantee

**That a job never runs twice at once.** The accurate sentence is longer: at most one server at a time, as long as the lock's connection lives. The lock lives as long as its transaction, not as long as the work. What the job writes in that same transaction is rolled back if the connection drops, like our emails. Everything else, such as files or calls to other services, needs its own protection: a path per attempt, a conditional update to publish the result, and never deleting what may not be ours.

**That the job runs.** `false, nil` means "someone else has the lock", not "someone else will succeed".

**That a dead server is noticed at once.** When a program stops, its connection closes and the lock goes with it. When a whole machine disappears without a goodbye, PostgreSQL can keep the lock until it notices that nobody is on the line any more.

**That names never collide.** Two names could give the same 64-bit number, and those jobs would then skip each other's turn. With twenty-two names, we have chosen to worry about other things. We had the choice, as you've seen.

## Try it

You need a PostgreSQL and two terminals. In the first one, with `psql`:

```sql
BEGIN;
SELECT pg_try_advisory_xact_lock(hashtextextended('chats.emails', 0));  -- t
```

Don't commit. In the second one, run the same `SELECT`: it answers `f`. You can also see who holds the lock:

```sql
SELECT pid, mode, granted FROM pg_locks WHERE locktype = 'advisory';
```

Now cut the first connection from the second terminal, with the `pid` you've just read:

```sql
SELECT pg_terminate_backend(88);  -- your pid here
```

Ask for the lock again: it's `t`. The first terminal says nothing about it until its next command. That is how our bug starts, in two windows.

The code is open source, in [busypeopleapp/server](https://github.com/busypeopleapp/server). The helper's tests simulate the database, so you don't need one:

```sh
git clone https://github.com/busypeopleapp/server.git && cd server
make prepare                                        # dependencies, generated code, git hooks
go test -v -run TestRunExclusive ./internal/pkg/db/
```

Or read on:

- [`exclusive.go`](https://github.com/busypeopleapp/server/blob/main/internal/pkg/db/exclusive.go), the whole helper;
- [`emails.go`](https://github.com/busypeopleapp/server/blob/main/internal/pkg/chats/emails.go), the email job, and [its SQL](https://github.com/busypeopleapp/server/blob/main/internal/pkg/db/repository/chats_emails.sql);
- [the pull request](https://github.com/busypeopleapp/server/pull/72) that fixes the exports, tests included;
- [`outbox.sql`](https://github.com/busypeopleapp/server/blob/main/internal/pkg/db/repository/outbox.sql), for the jobs that prefer to share.
