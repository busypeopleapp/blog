---
title: "Exécuter une tâche sur un seul serveur à la fois, avec un simple verrou Postgres"
description: "Comment les serveurs de BusyPeople se partagent une tâche à tour de rôle avec une requête SQL, et le bug que cet article nous a fait trouver."
date: 2026-12-28
mark: "un seul"
cover: onelock
coverLabels: ["Trois serveurs demandent le même verrou à Postgres", "Serveur", "Exécute la tâche", "Passe son tour"]
coverCaption: "Même question, même moment, trois serveurs. Postgres ne répond true qu'à un seul : celui-là exécute la tâche, les autres reviendront plus tard."
tags: ["postgresql", "go", "concurrence"]
---

Toutes les cinq minutes, un serveur BusyPeople cherche les personnes qui ont des messages non lus et leur envoie un e-mail. Avec un serveur, c'est un minuteur et une requête. Avec trois serveurs, ce sont trois minuteurs, trois requêtes, et trois fois « Vous avez des messages non lus » dans la même boîte. Pour dire à quelqu'un que son attention est précieuse, on a vu plus délicat.

Nous voulons donc qu'une tâche tourne sur un serveur à la fois, peu importe lequel. Cet article suit cette tâche d'e-mails, de son minuteur au verrou qui la garde. Il passe ensuite à ce que le verrou ne fait pas, avec un bug à nous, trouvé en écrivant ces lignes. Les extraits viennent du dépôt, certains sont raccourcis.

## Trois minuteurs, une tâche

Tous nos serveurs exécutent le même programme, et chacun lance la même boucle :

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

Nous pourrions nommer un serveur « responsable des e-mails ». Il faudrait alors le choisir, prévenir les autres, remarquer sa disparition et en choisir un nouveau. Cela s'appelle une élection, avec tout ce qui fait le charme des élections.

Nous tenons surtout à ce que nos serveurs restent faciles à multiplier. Pour en ajouter un, on le démarre, et c'est tout : il n'a pas à connaître les autres, ni à voter. Une base de données, c'est une autre histoire. La faire grandir est un métier, et c'est bien pour cela qu'il existe des bases managées. Autant laisser la partie difficile là où elle est déjà.

Or cette base, tous nos serveurs la partagent. Des clients qui veulent tous la même chose en même temps, elle en voit toute la journée. Nous avons donc pris une position audacieuse : PostgreSQL s'y connaît mieux que nous en concurrence. Notre humilité nous impressionne nous-mêmes.

## Un verrou sur rien de particulier

PostgreSQL propose des *advisory locks*, ou verrous consultatifs. Ils ne protègent ni une ligne ni une table. Ils protègent un nombre, et le sens de ce nombre ne regarde que nous :

```sql
SELECT pg_try_advisory_xact_lock(hashtextextended('chats.emails', 0));
```

En lisant de l'intérieur vers l'extérieur :

- `hashtextextended` transforme le nom de la tâche en entier de 64 bits, parce que le verrou veut un nombre et que nous préférons lire un nom ;
- `try` veut dire « sans attendre » : la réponse est `true` si nous avons le verrou, `false` si quelqu'un d'autre l'a déjà ;
- `xact` attache le verrou à la transaction : il disparaît avec le commit ou le rollback.

Il n'existe pas de fonction pour le rendre à la main, donc personne ne peut oublier de l'appeler. Oublier d'appeler une fonction, c'est pourtant un domaine où nous avons de l'expérience.

## La fonction

Tout tient dans une fonction, `RunExclusive`. La voici, sans ses messages d'erreur :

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
		return false, nil // un autre s'en occupe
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

Deux détails comptent.

**Ne pas obtenir le verrou n'est pas une erreur.** La fonction renvoie `false, nil`. Avec trois serveurs, deux refus sont une journée normale, pas deux lignes rouges dans les journaux.

**Le verrou est pris sur la connexion d'écriture.** Les lectures peuvent avoir leur propre connexion, éventuellement vers un réplica. Or un verrou consultatif vit dans la mémoire d'un serveur PostgreSQL, et n'est pas répliqué. Deux serveurs qui interrogent deux bases différentes s'entendraient tous les deux répondre « oui ». C'est agréable, et parfaitement inutile.

Au 28 décembre 2026, vingt-deux tâches passent par cette fonction : e-mails de messages non lus, rappels des documents, exports de données, partitions mensuelles, etc. Chacune a son propre nom, elles ne se gênent donc pas entre elles.

## La tâche, sous verrou

Et voici notre tâche, réduite à son squelette :

```go {file="internal/pkg/chats/emails.go"}
ran, err := db.RunExclusive(ctx, i.db, emailsJob, func(ctx context.Context, tx pgx.Tx) error {
	rows, err := i.db.Write().GetRepository().WithTx(tx).
		SelectChatEmailItems(ctx, params) // à qui écrire ?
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

Le mot important est `tx`. La tâche écrit dans la transaction qui tient le verrou. Pour chaque personne, `sendEmail` y fait deux choses : ajouter l'e-mail à une file d'attente, qui est une table, et noter que cette personne a été prévenue. Aucun serveur de messagerie n'est appelé ici. Une autre partie de BusyPeople lit la file et s'occupe de l'envoi.

```mermaid
%%{init: {"sequence": {"width": 100, "actorMargin": 24, "diagramMarginX": 8}}}%%
sequenceDiagram
    participant A as Serveur A
    participant P as Postgres
    participant B as Serveur B
    A->>P: BEGIN, verrou ?
    P-->>A: true
    B->>P: BEGIN, verrou ?
    P-->>B: false
    B->>P: ROLLBACK
    Note over B: nouvel essai dans 5 min
    A->>P: e-mails mis en file
    A->>P: personnes prévenues
    A->>P: COMMIT
    Note over P: verrou libéré
```

Si le serveur A meurt avant son commit, tout part ensemble : PostgreSQL annule les e-mails en file et les notes, et libère le verrou. Le prochain serveur à se réveiller repart sur une base propre. Personne n'a besoin de venir supprimer un vieux fichier nommé `job.lock.old2`.

## Ce n'est pas le verrou qui évite les doublons

Voici le premier piège. Les minuteurs de nos serveurs démarrent avec eux, ils ne sonnent donc pas ensemble. Supposons que la tâche dure deux secondes :

| Heure | Serveur A | Serveur B |
| --- | --- | --- |
| 10:00:00 | prend le verrou | |
| 10:00:02 | valide, libère le verrou | |
| 10:00:40 | | se réveille, et prend le verrou : il est libre |

Le serveur B n'a rien fait de mal. Le verrou empêche deux exécutions de se *chevaucher*, pas de se *suivre*. Avec le verrou seul, tout le monde reçoit l'e-mail deux fois, à quarante secondes d'écart. Mais dans un ordre impeccable.

Le commentaire de `RunExclusive` prévient : « Guarded jobs must still be idempotent ». Autrement dit, une seconde exécution ne doit plus rien trouver à faire. Pour nos e-mails, c'est à cela que sert la note laissée en base :

```sql {file="internal/pkg/db/repository/chats_emails.sql"}
INSERT INTO chats_email_prefs (workspace, "user", last_emailed_at, emailed_until)
VALUES (...)
ON CONFLICT (workspace, "user") DO UPDATE SET
    last_emailed_at = EXCLUDED.last_emailed_at,
    emailed_until   = EXCLUDED.emailed_until;
```

`emailed_until` dit jusqu'à quand nous avons déjà regardé les messages, et `last_emailed_at` quand nous avons écrit pour la dernière fois. La requête qui cherche à qui écrire lit les deux :

```sql {file="internal/pkg/db/repository/chats_emails.sql"}
AND cm.created_at > COALESCE(p.emailed_until, sqlc.arg(since)::TIMESTAMPTZ)
AND (p.last_emailed_at IS NULL OR p.last_emailed_at <= CASE
    WHEN p.mode = 'daily' THEN sqlc.arg(daily_before)::TIMESTAMPTZ
    ELSE sqlc.arg(batched_before)::TIMESTAMPTZ
END)
```

Le serveur B prend le verrou, lance cette requête, voit ce que A vient de noter, et rentre chez lui. Chacun son rôle : le verrou s'occupe de « en même temps », la note s'occupe de « encore ».

## Le bug trouvé en écrivant cet article

Pour cet article, nous voulions expliquer ce qui se passe quand la connexion qui tient le verrou tombe. Nous avons donc relu nos tâches avec cette question en tête. Celle qui construit les exports de données avait une réponse qui ne nous a pas plu.

Un membre peut demander une archive de ses données. La construire peut prendre du temps, et les fichiers vont dans un espace de stockage, pas dans la base. Cette tâche n'utilise donc la transaction du verrou que pour tenir le verrou, et travaille en dehors. Quand la connexion tombe, PostgreSQL libère le verrou, et rien ne prévient le serveur qui construit encore :

```mermaid
%%{init: {"sequence": {"width": 100, "actorMargin": 24, "diagramMarginX": 8}}}%%
sequenceDiagram
    participant A as Serveur A
    participant P as Postgres
    participant S as Stockage
    participant B as Serveur B
    A->>P: prend le verrou
    A->>S: commence export.zip
    Note over A,P: connexion perdue
    Note over P: verrou libéré
    B->>P: prend le verrou
    B->>S: écrit export.zip
    B->>P: le marque prêt
    A->>S: termine export.zip
    A->>P: le marque prêt ?
    P-->>A: rien à modifier
    Note over A,P: « Échec, on range »
    A->>S: supprime export.zip
```

Les deux serveurs écrivaient au même endroit. Le plus lent trouvait l'export déjà prêt, prenait cela pour un échec, et supprimait soigneusement le fichier. Résultat : un export marqué prêt, une personne prévenue, et plus d'archive derrière. Il s'agit de la copie de ses propres données, alors « soigneusement » n'est pas vraiment une excuse.

En poursuivant la lecture, nous avons trouvé un second chemin vers le même résultat, avec un seul serveur. Le commit qui marque l'export prêt réussit, mais la connexion tombe avant que la réponse n'arrive. Le serveur voit une erreur, en conclut que l'export a échoué, et supprime l'archive d'un export qui est prêt. Une erreur au commit ne prouve pas que le commit a échoué. Elle prouve seulement que nous n'en savons rien.

### Le correctif

Il est fusionné, dans [cette pull request](https://github.com/busypeopleapp/server/pull/72), et il ne touche pas au verrou. D'abord, chaque tentative a son propre chemin :

```diff {file="internal/pkg/exports/build.go"}
-path := fmt.Sprintf("exports/%s/%s.zip", e.Workspace.IDV7, e.ID)
+path := fmt.Sprintf("exports/%s/%s-%s.zip", e.Workspace.IDV7, e.ID, types.NewIDV7Random())
```

Avant d'écrire quoi que ce soit, la tentative note ce chemin dans la ligne de l'export. C'est `ClaimWorkspaceExport`, ici raccourcie :

```sql {file="internal/pkg/db/repository/exports.sql"}
WITH previous AS (
    SELECT id, "storage", "path" FROM workspaces_exports
    WHERE id = sqlc.arg(id)::UUID AND status = 'pending'
    FOR UPDATE
)
UPDATE workspaces_exports e SET "path" = sqlc.arg(object_path)::TEXT -- et le stockage
FROM previous p
WHERE e.id = p.id
RETURNING p."storage", p."path";
```

Elle renvoie le chemin de la tentative précédente, pour supprimer ce qu'un serveur tombé en route aurait laissé. Ensuite, seule la dernière tentative à avoir réservé l'export peut le marquer prêt. Il suffit d'une condition de plus dans `MarkWorkspaceExportReady` :

```sql {file="internal/pkg/db/repository/exports.sql"}
WHERE id = sqlc.arg(id)::UUID AND status = 'pending' AND "path" = sqlc.arg(object_path)::TEXT
```

Une tentative doublée par une autre supprime désormais son propre fichier, et jamais celui qui est prêt. Et quand nous ne savons pas si le commit est passé, nous gardons l'archive :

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

### La preuve

Les nouveaux tests rejouent les deux histoires : deux serveurs sur le même export, puis un commit dont la réponse se perd. Sans le correctif, ils échouent, car l'archive a disparu. Avec lui, ils passent.

Ces tests simulent la base de données. Nous l'avons donc aussi fait une fois à la main, sur un vrai PostgreSQL 18 : deux instances, et la connexion du verrou coupée au milieu de la première construction. Avant le correctif, l'export était prêt, sans archive. Après, l'export était prêt, avec une archive. C'est le nombre que nous espérions.

### Ce qui reste

Deux serveurs peuvent toujours construire le même export en même temps : le travail en trop est jeté. Si un serveur doublé par un autre échoue à envoyer son fichier, cela compte encore comme une tentative ratée. Et une archive peut rester derrière nous, quand sa suppression échoue ou quand un serveur tombe après avoir été doublé. Nous préférons un fichier de trop à un fichier de moins.

## Quand il vaut mieux attendre

Le même genre de verrou existe en version patiente, sans `try`. Nous l'utilisons pour les limites. Un espace de travail ne peut inviter qu'un certain nombre de personnes externes par jour, et deux requêtes qui comptent en même temps pourraient toutes les deux trouver la dernière place libre :

```sql {file="internal/pkg/db/repository/guests.sql"}
SELECT pg_advisory_xact_lock(hashtextextended('guests:' || sqlc.arg(workspace)::UUID::TEXT, 0));
```

Ici, la seconde requête ne doit pas renoncer : quelqu'un attend sa réponse. Elle fait la queue, puis compte à son tour une fois la première validée. Le nom contient l'identifiant de l'espace de travail, donc chaque espace a sa propre file.

Et parfois, un seul serveur à la fois est tout simplement une mauvaise idée. Notre file de messages sortants peut se partager, donc plusieurs serveurs la vident ensemble. Là, nous verrouillons les lignes et non la tâche, et chaque serveur saute celles qui sont déjà prises :

```sql {file="internal/pkg/db/repository/outbox.sql"}
SELECT * FROM outbox
WHERE published_at IS NULL AND fatal IS FALSE
ORDER BY priority, retries, created_at
LIMIT $1
FOR UPDATE SKIP LOCKED;
```

## Ce que cela ne garantit pas

**Qu'une tâche ne tourne jamais deux fois en même temps.** La phrase exacte est plus longue : un serveur à la fois au plus, tant que la connexion du verrou est en vie. Le verrou dure autant que sa transaction, pas autant que le travail. Ce que la tâche écrit dans cette même transaction est annulé si la connexion tombe, comme nos e-mails. Tout le reste, fichiers ou appels à d'autres services, a besoin de sa propre protection : un chemin par tentative, une mise à jour conditionnelle pour publier le résultat, et ne jamais supprimer ce qui n'est peut-être pas à nous.

**Que la tâche s'exécute.** `false, nil` veut dire « quelqu'un d'autre a le verrou », pas « quelqu'un d'autre va réussir ».

**Qu'un serveur mort soit remarqué aussitôt.** Quand un programme s'arrête, sa connexion se ferme et le verrou part avec elle. Quand une machine entière disparaît sans dire au revoir, PostgreSQL peut garder le verrou jusqu'à ce qu'il remarque qu'il n'y a plus personne au bout du fil.

**Que deux noms ne se confondent jamais.** Deux noms pourraient donner le même nombre de 64 bits, et ces tâches se voleraient alors leur tour. Avec vingt-deux noms, nous avons choisi de nous inquiéter d'autre chose. Nous avions le choix, comme vous l'avez vu.

## À vous

Il faut un PostgreSQL et deux terminaux. Dans le premier, avec `psql` :

```sql
BEGIN;
SELECT pg_try_advisory_xact_lock(hashtextextended('chats.emails', 0));  -- t
```

Ne validez pas. Dans le second, lancez le même `SELECT` : il répond `f`. Vous pouvez aussi voir qui tient le verrou :

```sql
SELECT pid, mode, granted FROM pg_locks WHERE locktype = 'advisory';
```

Coupez maintenant la première connexion depuis le second terminal, avec le `pid` que vous venez de lire :

```sql
SELECT pg_terminate_backend(88);  -- votre pid ici
```

Redemandez le verrou : c'est `t`. Le premier terminal n'en dit rien jusqu'à sa prochaine commande. C'est ainsi que commence notre bug, en deux fenêtres.

Le code est ouvert, dans [busypeopleapp/server](https://github.com/busypeopleapp/server). Les tests de la fonction simulent la base, vous n'en avez donc pas besoin :

```sh
git clone https://github.com/busypeopleapp/server.git && cd server
make prepare                                        # dépendances, code généré, hooks Git
go test -v -run TestRunExclusive ./internal/pkg/db/
```

Ou poursuivez la lecture :

- [`exclusive.go`](https://github.com/busypeopleapp/server/blob/main/internal/pkg/db/exclusive.go), la fonction entière ;
- [`emails.go`](https://github.com/busypeopleapp/server/blob/main/internal/pkg/chats/emails.go), la tâche d'e-mails, et [son SQL](https://github.com/busypeopleapp/server/blob/main/internal/pkg/db/repository/chats_emails.sql) ;
- [la pull request](https://github.com/busypeopleapp/server/pull/72) qui corrige les exports, tests compris ;
- [`outbox.sql`](https://github.com/busypeopleapp/server/blob/main/internal/pkg/db/repository/outbox.sql), pour les tâches qui préfèrent partager.
