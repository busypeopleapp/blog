---
title: "We write our events down before we send them"
description: "How a BusyPeople event leaves with the change it announces, or not at all, thanks to one more table in Postgres."
date: 2026-12-30
mark: "before"
cover: bothornone
coverLabels: ["the member", "the event", "Both are saved", "Neither ever happened"]
coverCaption: "The change and the event that announces it share one transaction. They are saved together, or they disappear together."
tags: ["postgresql", "go", "rabbitmq"]
---

Someone adds you to a project in BusyPeople. We save a row, and you get an email. Between the two, there is a message: "a member was added", sent through the message broker to whoever is interested. The part that sends emails is.

So the code has two things to do: write to the database, and tell the broker. Two lines. This article is about what happens between them.

We'll follow that message from the row to the email. Snippets come from the repository, some of them shortened.

## Two lines, two ways to be wrong

Save first, then publish:

```go
tx.Commit(ctx)         // the member is in the project
broker.Publish(event)  // the server dies just before this line
```

You are in the project and nobody told you. No error, no log, no retry: the only process that knew about the message is gone.

Publish first, then save:

```go
broker.Publish(event)  // the email is on its way
tx.Commit(ctx)         // and this fails
```

This time you get a warm welcome to a project you're not in.

Swapping the lines only changes the apology we owe you. The database and the message broker are two systems, and no ordinary transaction covers both. There are protocols for that, such as two-phase commit, and they ask every participant to wait for all the others. We have meetings for that.

## One more table

The way out is to stop writing to two systems. The message goes into a table first, in the same database and in the same transaction as the change:

```sql {file="db/migrations/20260218001428_create_outbox_table.sql"}
CREATE TABLE outbox (
    id              UUID          NOT NULL DEFAULT uuidv7(),
    created_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    published_at    TIMESTAMPTZ   NULL,       -- NULL: still to send
    channel         VARCHAR(255)  NOT NULL,
    priority        SMALLINT      NOT NULL DEFAULT 255,
    "type"          VARCHAR(255)  NOT NULL,
    correlation_id  UUID          NULL,
    "data"          BYTEA         NOT NULL,   -- the message, in JSON
    retries         SMALLINT      NOT NULL DEFAULT 0,
    fatal           BOOLEAN       NOT NULL DEFAULT FALSE
);
```

That's the *transactional outbox*, named after the tray on a desk where letters wait for the post. If the transaction commits, the member and the message both exist. If it rolls back, neither ever did. PostgreSQL has been keeping that promise for decades, so we let it.

For the code that publishes, it comes down to one option, `WithTX`:

```go {file="internal/pkg/projects/member.go"}
msg := &messages.ProjectAddedMember{ProjectID: project, UserID: user}
if _, err := i.broker.Publish(ctx, broker.ChannelNormal, msg, broker.WithTX(tx)); err != nil {
	return fmt.Errorf("failed to publish project member message: %w", err)
}
```

`Publish` publishes nothing at all. It inserts a row. We kept the name because it's what the caller wants, and because `WriteDownForLater` doesn't inspire confidence.

## The postman

Each server runs a loop that empties the tray:

```mermaid
sequenceDiagram
    participant C as Code
    participant P as PostgreSQL
    participant O as Outbox processor
    participant B as Message broker
    C->>P: insert the member and the message
    C->>P: COMMIT
    P-->>O: wake up (NOTIFY)
    O->>P: which messages are waiting?
    O->>B: send
    B-->>O: accepted
    O->>P: published_at = NOW()
```

It picks the messages to send with this query:

```sql {file="internal/pkg/db/repository/outbox.sql"}
SELECT * FROM outbox
WHERE published_at IS NULL AND fatal IS FALSE
ORDER BY priority, retries, created_at
LIMIT $1
FOR UPDATE SKIP LOCKED;
```

`FOR UPDATE` locks the rows while they're being sent. `SKIP LOCKED` tells the other servers to step over them and take the next ones. In [the article on the Postgres lock](../one-job-one-server/), one server did the job and the others went home. Here they all work, each on its own letters, without a word to each other.

`priority` lets urgent channels go first when there is a queue. It says nothing about the order in which messages arrive on the other side: with several servers sending, that order isn't guaranteed.

## Don't look at the clock, wait for the bell

The first idea for that loop is a timer. Ours rings every ten seconds, by default. For an email, that's fine. For a chat message, someone on the Moon could answer you faster.

PostgreSQL has a bell. Right after inserting the message, in the same transaction, we ring it:

```sql {file="internal/pkg/db/repository/outbox.sql"}
SELECT pg_notify('broker_outbox', '');
```

What makes it perfect here is its timing: PostgreSQL delivers the notification **when the transaction commits**, and never if it rolls back. The processor can't wake up too early and find nothing, nor be woken for a message that no longer exists.

On the other side, each server keeps one connection open just to listen. Every ring goes through a Go channel with room for a single one:

```go {file="internal/pkg/broker/outbox.go"}
func signal(wake chan<- struct{}) {
	select {
	case wake <- struct{}{}:
	default: // already awake, or about to be
	}
}
```

A hundred commits in a row don't cause a hundred runs: if a ring is already waiting, the others add nothing. One pass takes up to 500 messages anyway.

On a laptop, with PostgreSQL and RabbitMQ (our default broker) next to it, a message reached its handler 3 to 12 milliseconds after the commit. The timer is still there. It covers for the bell when the listening connection drops, a job it does without any recognition.

## And the email?

On the other side, a handler receives the message:

```go {file="internal/pkg/mailing/handlers/project_added_member.go"}
func (i *Instance) handleProjectAddedMember(ctx context.Context, tx pgx.Tx, env *messages.Envelope) error {
	msg, err := messages.FromEnvelope[*messages.ProjectAddedMember](env)
	if err != nil {
		return fmt.Errorf("failed to parse envelope: %w", err)
	}
	// Joined along with the workspace: the workspace's mail lists it.
	if msg.WithWorkspace {
		return nil
	}
	return i.sendProjectMail(ctx, tx, msg.ProjectID, msg.UserID, mails.ProjectAdded)
}
```

It has a `tx`, and you may see where this is going. `sendProjectMail` doesn't send a mail. It inserts a row in a table called `mails`, and another loop sends what's in it. Your email went through two outboxes, because a mail server is one more system that can't join our transactions.

The message is acknowledged only once the handler's transaction has committed. If anything fails before that, the broker keeps the message and delivers it again.

## What it doesn't guarantee

**Once and only once.** Look at the diagram again, between "accepted" and `published_at = NOW()`. If the server dies there, or the connection drops, the broker has the message and our table doesn't know. The next pass sends it again. The same can happen on the other side, between the handler's commit and its acknowledgement. An outbox promises *at least* once, so a handler has to survive hearing the same news twice. Between a rare second email and a rare missing one, we chose the one you can delete.

**That anyone is listening.** Live updates go only to the servers that have someone connected to that workspace. If there are none, the message is dropped, on purpose. When people come back, their app catches up from the database.

**Everything.** A few messages skip the outbox with `WithImmediate()`: they are sent straight away, or lost. For instance, the one that closes the live connections of a member who has just been removed.

## The two bugs this article made us find

We had written here that a broker outage only delays messages. It's the kind of sentence one should test before publishing, so we stopped RabbitMQ, our default broker, to watch the messages wait.

They didn't.

### The outbox gave up

Each failed send used up an attempt. After three retries, the default, the message was marked `fatal` and never sent again. That makes sense for a message the broker refuses: it would probably refuse it tomorrow too. But a broker that is down refuses nothing. It isn't there. Our code counted both in the same way.

And remember the bell. The processor runs every ten seconds, but also on each new message, and it tries *all* those waiting. With one new message per second, the first one was given up after about three seconds. Without any other traffic, it held on for a little over twenty. Then the broker came back, and the message stayed in the tray, stamped `fatal`, with the postman walking past it.

The faster we made the outbox, the faster it gave up. We are quite proud of the first half of that sentence.

We did have tests. They replaced the sender with a fake one that fails, then checked that a failure uses up a retry. It did. The tests and the code agreed perfectly, on the wrong thing.

### The server came back, but not to work

With the first bug fixed, we took RabbitMQ away again. This time every message was sent. None was handled.

This one was in our RabbitMQ driver, and it had three parts:

- our consumers stopped at the first error and never started again. Once the connection was back, the health check said "connected", which was true, and no help at all;
- the client library stops reconnecting after five attempts by default, a little over two minutes. After that, only a restart helped;
- the queues our servers share expire after 60 seconds without a consumer, and nothing declared them again.

### What we changed

A failed send now has two possible meanings, and the processor asks which one it is:

```go {file="internal/pkg/broker/outbox.go"}
errPublish := b.doPublish(ctx, messages.EnvelopeFromDB(msg), b.logger)
if errors.Is(errPublish, ErrUnavailable) {
	unavailable[msg.Channel] = true
	continue // nothing is counted: the message waits
}
if errPublish != nil {
	if err := b.refused(ctx, q, msg, errPublish, maxRetries); err != nil {
		return published, err
	}
	continue
}
```

**The broker is unavailable:** no attempt is used up, however long it lasts. Sending resumes as soon as the connection is back, without waiting for the timer.

**The broker refused the message:** we try again after 10, 20, then 40 seconds, then we give up and log it. The time of the next attempt is in a new column, `retry_at`, and the query skips the message until then:

```sql {file="internal/pkg/db/repository/outbox.sql"}
AND (retry_at IS NULL OR retry_at <= NOW())
```

So the bell can ring as much as it likes, a refused message no longer burns its attempts, and the others leave without it.

As for the RabbitMQ driver, it now reconnects for as long as it takes. It also sets up the exchanges, queues, bindings, publishers and consumers *before* it says it is connected. "Connected" now means "ready to work", not "the socket is open".

### Cutting the wire again

We ran the same test on the code before and after the change, with a real RabbitMQ 4, a real PostgreSQL 18, and a small proxy between the server and RabbitMQ that cuts the connection. It keeps publishing during the outage, and counts the messages that reach their *handler*, not those that were sent.

| | Published once the connection was cut | Handled |
| --- | --- | --- |
| Before, 4 s outage | 63 | 0 |
| Before, 200 s outage | 2,871 | 0 |
| After, 4 s outage | 63 | 63 |
| After, 75 s outage | 1,077 | 1,077 |
| After, 30 s outage, RabbitMQ back with all its data erased | 435 | 435 |

These are single runs on a laptop, not production figures. In the 200-second one, the client library had stopped trying before RabbitMQ came back.

The change is in [pull request #73](https://github.com/busypeopleapp/server/pull/73), released in v1.15.0.

### What is still true

- **Coming back takes a moment.** The driver waits longer and longer between two attempts, up to 45 seconds. After the 75-second outage, everything was handled 33 seconds after RabbitMQ was reachable again.
- **A large backlog takes time to leave**, in batches of 500.
- **A long network cut can still lose messages that had already left.** If RabbitMQ keeps running but no server can reach it for more than 60 seconds, a shared queue can expire with the messages nobody has handled yet. Those still in the outbox are safe.
- **We support a second broker, and its driver was only tested with mocks**, not against the real service. After what you have just read, you know what we think of that.

If you have an outbox too, look at what counts as an attempt in yours. "Retry three times" sounds like patience. When traffic triggers the retries, it can last three seconds.

## Try it

You need Docker and two terminals. In the first one:

```sh
docker run -d --rm --name outbox -e POSTGRES_PASSWORD=outbox postgres:18-alpine
docker exec -it outbox psql -U postgres
```

```sql
CREATE TABLE outbox (id INT GENERATED ALWAYS AS IDENTITY, event TEXT, published_at TIMESTAMPTZ);
LISTEN outbox;
```

In the second one, open `psql` too, then write a message without committing:

```sql
BEGIN;
INSERT INTO outbox (event) VALUES ('member added');
NOTIFY outbox;
```

Run `SELECT 1;` in the first terminal, since `psql` only shows notifications after a command: nothing. Type `COMMIT;` in the second, then `SELECT 1;` again in the first:

```text
Asynchronous notification "outbox" received from server process with PID 109.
```

Do it again with `ROLLBACK;`, and the bell never rings. When you're done, `docker stop outbox` puts everything away.

The code is open source, in [busypeopleapp/server](https://github.com/busypeopleapp/server):

- [`outbox.go`](https://github.com/busypeopleapp/server/blob/main/internal/pkg/broker/outbox.go), the processor and its bell;
- [`outbox.sql`](https://github.com/busypeopleapp/server/blob/main/internal/pkg/db/repository/outbox.sql), all its queries;
- [the broker's README](https://github.com/busypeopleapp/server/blob/main/internal/pkg/broker/README.md), for the channels and the settings.
