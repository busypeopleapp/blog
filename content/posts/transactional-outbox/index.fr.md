---
title: "Nous écrivons nos événements avant de les envoyer"
description: "Comment un événement de BusyPeople part avec le changement qu'il annonce, ou pas du tout, grâce à une table de plus dans Postgres."
date: 2026-12-30
mark: "avant"
cover: bothornone
coverLabels: ["le membre", "l'événement", "Les deux sont enregistrés", "Aucun des deux n'a existé"]
coverCaption: "Le changement et l'événement qui l'annonce partagent une transaction. Ils sont enregistrés ensemble, ou ils disparaissent ensemble."
tags: ["postgresql", "go", "rabbitmq"]
---

Quelqu'un vous ajoute à un projet dans BusyPeople. Nous enregistrons une ligne, et vous recevez un e-mail. Entre les deux, il y a un message : « un membre a été ajouté », envoyé par le broker de messages à tous ceux que cela intéresse. La partie qui envoie les e-mails en fait partie.

Le code a donc deux choses à faire : écrire dans la base, et prévenir le broker. Deux lignes. Cet article parle de ce qui se passe entre elles.

Nous allons suivre ce message, de la ligne en base jusqu'à l'e-mail. Les extraits viennent du dépôt, certains sont raccourcis.

## Deux lignes, deux façons de se tromper

Enregistrer, puis publier :

```go
tx.Commit(ctx)         // le membre est dans le projet
broker.Publish(event)  // le serveur meurt juste avant cette ligne
```

Vous êtes dans le projet et personne ne vous l'a dit. Pas d'erreur, pas de log, pas de nouvel essai : le seul processus qui connaissait l'existence du message n'est plus là.

Publier, puis enregistrer :

```go
broker.Publish(event)  // l'e-mail est parti
tx.Commit(ctx)         // et ceci échoue
```

Cette fois, vous recevez un accueil chaleureux dans un projet dont vous ne faites pas partie.

Inverser les lignes ne change que les excuses que nous vous devons. La base de données et le broker de messages sont deux systèmes, et aucune transaction ordinaire ne couvre les deux. Il existe des protocoles pour cela, comme la validation en deux phases, où chaque participant doit attendre tous les autres. Pour ça, nous avons déjà les réunions.

## Une table de plus

La solution, c'est de ne plus écrire dans deux systèmes. Le message va d'abord dans une table, dans la même base et la même transaction que le changement :

```sql {file="db/migrations/20260218001428_create_outbox_table.sql"}
CREATE TABLE outbox (
    id              UUID          NOT NULL DEFAULT uuidv7(),
    created_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    published_at    TIMESTAMPTZ   NULL,       -- NULL : encore à envoyer
    channel         VARCHAR(255)  NOT NULL,
    priority        SMALLINT      NOT NULL DEFAULT 255,
    "type"          VARCHAR(255)  NOT NULL,
    correlation_id  UUID          NULL,
    "data"          BYTEA         NOT NULL,   -- le message, en JSON
    retries         SMALLINT      NOT NULL DEFAULT 0,
    fatal           BOOLEAN       NOT NULL DEFAULT FALSE
);
```

C'est le principe de la *transactional outbox*, du nom de la corbeille de départ où le courrier attendait le facteur, sur un coin de bureau. Si la transaction est validée, le membre et le message existent tous les deux. Si elle est annulée, aucun des deux n'a jamais existé. PostgreSQL tient cette promesse depuis des décennies, alors nous le laissons faire.

Pour le code qui publie, tout se résume à une option, `WithTX` :

```go {file="internal/pkg/projects/member.go"}
msg := &messages.ProjectAddedMember{ProjectID: project, UserID: user}
if _, err := i.broker.Publish(ctx, broker.ChannelNormal, msg, broker.WithTX(tx)); err != nil {
	return fmt.Errorf("failed to publish project member message: %w", err)
}
```

`Publish` ne publie rien du tout. Elle insère une ligne. Nous avons gardé ce nom parce que c'est ce que veut celui qui l'appelle, et parce que `NoteÇaPourPlusTard` n'inspire pas confiance.

## Le facteur

Chaque serveur fait tourner une boucle qui vide la corbeille :

```mermaid
sequenceDiagram
    participant C as Code
    participant P as PostgreSQL
    participant O as Boucle de l'outbox
    participant B as Broker de messages
    C->>P: insère le membre et le message
    C->>P: COMMIT
    P-->>O: réveil (NOTIFY)
    O->>P: quels messages attendent ?
    O->>B: envoie
    B-->>O: accepté
    O->>P: published_at = NOW()
```

Elle choisit les messages à envoyer avec cette requête :

```sql {file="internal/pkg/db/repository/outbox.sql"}
SELECT * FROM outbox
WHERE published_at IS NULL AND fatal IS FALSE
ORDER BY priority, retries, created_at
LIMIT $1
FOR UPDATE SKIP LOCKED;
```

`FOR UPDATE` verrouille les lignes pendant l'envoi. `SKIP LOCKED` dit aux autres serveurs de les enjamber et de prendre les suivantes. Dans [l'article sur le verrou Postgres](../one-job-one-server/), un serveur faisait le travail et les autres rentraient chez eux. Ici, ils travaillent tous, chacun sur son courrier, sans échanger un mot.

`priority` fait passer les canaux urgents devant quand il y a la queue. Elle ne dit rien de l'ordre d'arrivée de l'autre côté : avec plusieurs serveurs qui envoient, cet ordre n'est pas garanti.

## Ne regardez pas l'heure, attendez la sonnette

Pour cette boucle, la première idée est un minuteur. Le nôtre sonne toutes les dix secondes, par défaut. Pour un e-mail, c'est très bien. Pour un message de chat, quelqu'un sur la Lune pourrait vous répondre plus vite.

PostgreSQL a une sonnette. Juste après avoir inséré le message, dans la même transaction, nous appuyons dessus :

```sql {file="internal/pkg/db/repository/outbox.sql"}
SELECT pg_notify('broker_outbox', '');
```

Ce qui la rend parfaite ici, c'est le moment où elle sonne : PostgreSQL délivre la notification **quand la transaction est validée**, et jamais si elle est annulée. La boucle ne peut pas se réveiller trop tôt et ne rien trouver, ni être réveillée pour un message qui n'existe plus.

De l'autre côté, chaque serveur garde une connexion ouverte uniquement pour écouter. Chaque coup de sonnette passe par un channel Go qui n'a de place que pour un seul :

```go {file="internal/pkg/broker/outbox.go"}
func signal(wake chan<- struct{}) {
	select {
	case wake <- struct{}{}:
	default: // déjà réveillée, ou sur le point de l'être
	}
}
```

Cent commits à la suite ne provoquent pas cent passages : si un coup de sonnette attend déjà, les autres n'ajoutent rien. Un passage prend de toute façon jusqu'à 500 messages.

Sur un ordinateur portable, avec PostgreSQL et RabbitMQ (notre broker par défaut) à côté, un message est arrivé à son handler 3 à 12 millisecondes après le commit. Le minuteur est toujours là. Il remplace la sonnette quand la connexion qui écoute tombe, et personne ne lui dit jamais merci.

## Et l'e-mail ?

De l'autre côté, un handler reçoit le message :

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

Il a un `tx`, et vous voyez peut-être où cela nous mène. `sendProjectMail` n'envoie pas d'e-mail. Elle insère une ligne dans une table nommée `mails`, et une autre boucle envoie ce qui s'y trouve. Votre e-mail est passé par deux corbeilles de départ, parce qu'un serveur de mail est encore un système qui ne peut pas participer à nos transactions.

Le message n'est acquitté qu'une fois la transaction du handler validée. Si quelque chose échoue avant, le broker garde le message et le délivre à nouveau.

## Ce que cela ne garantit pas

**Une fois, et une seule.** Reprenez le schéma, entre « accepté » et `published_at = NOW()`. Si le serveur s'arrête là, ou si la connexion tombe, le broker a le message et notre table n'en sait rien. Le passage suivant l'envoie encore. La même chose peut arriver de l'autre côté, entre le commit du handler et son acquittement. Une outbox promet *au moins* une fois : un handler doit donc survivre à la même nouvelle entendue deux fois. Entre un rare e-mail en double et un rare e-mail manquant, nous avons choisi celui que vous pouvez supprimer.

**Que quelqu'un écoute.** Les mises à jour en direct ne vont qu'aux serveurs où quelqu'un est connecté à cet espace de travail. S'il n'y en a aucun, le message est jeté, et c'est voulu. Quand les gens reviennent, leur application se remet à jour depuis la base.

**Tout.** Quelques messages évitent l'outbox avec `WithImmediate()` : ils partent tout de suite, ou ils sont perdus. C'est le cas de celui qui ferme les connexions en direct d'un membre qu'on vient de retirer.

## Les deux bugs que cet article nous a fait trouver

Nous avions écrit ici qu'une panne du broker ne fait que retarder les messages. C'est le genre de phrase qu'il vaut mieux tester avant de la publier. Nous avons donc arrêté RabbitMQ, notre broker par défaut, pour regarder les messages attendre.

Ils n'ont pas attendu.

### L'outbox abandonnait

Chaque envoi raté consommait une tentative. Après trois nouveaux essais, la valeur par défaut, le message était marqué `fatal` et n'était plus jamais envoyé. C'est logique pour un message que le broker refuse : il le refuserait sans doute encore demain. Mais un broker en panne ne refuse rien. Il n'est pas là. Notre code comptait les deux de la même façon.

Et souvenez-vous de la sonnette. La boucle passe toutes les dix secondes, mais aussi à chaque nouveau message, et elle essaie *tous* ceux qui attendent. Avec un nouveau message par seconde, le premier était abandonné au bout de trois secondes environ. Sans aucun autre trafic, il tenait un peu plus de vingt secondes. Puis le broker revenait, et le message restait dans la corbeille, tamponné `fatal`, pendant que le facteur passait devant.

Plus nous rendions l'outbox rapide, plus elle abandonnait vite. Nous sommes assez fiers de la première moitié de cette phrase.

Nous avions pourtant des tests. Ils remplaçaient l'envoi par un faux qui échoue, puis vérifiaient qu'un échec consomme une tentative. C'était le cas. Les tests et le code étaient parfaitement d'accord, sur la mauvaise réponse.

### Le serveur revenait, mais pas pour travailler

Une fois le premier bug corrigé, nous avons de nouveau privé le serveur de RabbitMQ. Cette fois, tous les messages sont partis. Aucun n'a été traité.

Celui-ci était dans notre driver RabbitMQ, et il avait trois causes :

- nos consommateurs s'arrêtaient à la première erreur et ne redémarraient jamais. Une fois la connexion rétablie, le contrôle de santé répondait « connecté », ce qui était vrai, et parfaitement inutile ;
- la bibliothèque cliente arrête de se reconnecter après cinq tentatives par défaut, soit un peu plus de deux minutes. Ensuite, seul un redémarrage y changeait quelque chose ;
- les files que nos serveurs partagent expirent après 60 secondes sans consommateur, et rien ne les déclarait à nouveau.

### Ce que nous avons changé

Un envoi raté peut maintenant vouloir dire deux choses, et la boucle demande laquelle :

```go {file="internal/pkg/broker/outbox.go"}
errPublish := b.doPublish(ctx, messages.EnvelopeFromDB(msg), b.logger)
if errors.Is(errPublish, ErrUnavailable) {
	unavailable[msg.Channel] = true
	continue // rien n'est compté : le message attend
}
if errPublish != nil {
	if err := b.refused(ctx, q, msg, errPublish, maxRetries); err != nil {
		return published, err
	}
	continue
}
```

**Le broker est indisponible :** aucune tentative n'est consommée, quelle que soit la durée de la panne. L'envoi reprend dès que la connexion est rétablie, sans attendre le minuteur.

**Le broker a refusé le message :** nous réessayons après 10, 20, puis 40 secondes, puis nous abandonnons et nous l'écrivons dans les logs. L'heure du prochain essai est dans une nouvelle colonne, `retry_at`, et la requête ignore le message jusque-là :

```sql {file="internal/pkg/db/repository/outbox.sql"}
AND (retry_at IS NULL OR retry_at <= NOW())
```

La sonnette peut donc sonner autant qu'elle veut : un message refusé ne brûle plus ses tentatives, et les autres partent sans lui.

Quant au driver RabbitMQ, il se reconnecte maintenant aussi longtemps qu'il le faut. Il remet aussi en place les exchanges, les files, les liaisons, les émetteurs et les consommateurs *avant* de se dire connecté. « Connecté » veut maintenant dire « prêt à travailler », et non « la socket est ouverte ».

### Couper le fil, encore une fois

Nous avons lancé le même test sur le code d'avant et d'après, avec un vrai RabbitMQ 4, un vrai PostgreSQL 18, et un petit proxy entre le serveur et RabbitMQ qui coupe la connexion. Il continue de publier pendant la panne, et compte les messages arrivés à leur *handler*, pas ceux qui ont été envoyés.

| | Publiés une fois la connexion coupée | Traités |
| --- | --- | --- |
| Avant, panne de 4 s | 63 | 0 |
| Avant, panne de 200 s | 2 871 | 0 |
| Après, panne de 4 s | 63 | 63 |
| Après, panne de 75 s | 1 077 | 1 077 |
| Après, panne de 30 s, RabbitMQ revenu sans aucune de ses données | 435 | 435 |

Chaque ligne est un seul essai sur un ordinateur portable, pas un chiffre de production. Pendant celui de 200 secondes, la bibliothèque cliente avait cessé d'essayer avant le retour de RabbitMQ.

Le changement est dans [la pull request nº 73](https://github.com/busypeopleapp/server/pull/73), publiée dans la v1.15.0.

### Ce qui reste vrai

- **Revenir prend un moment.** Le driver attend de plus en plus longtemps entre deux essais, jusqu'à 45 secondes. Après la panne de 75 secondes, tout était traité 33 secondes après que RabbitMQ était redevenu joignable.
- **Un gros retard met du temps à partir**, par lots de 500.
- **Une longue coupure du réseau peut encore perdre des messages déjà partis.** Si RabbitMQ continue de tourner mais qu'aucun serveur ne peut le joindre pendant plus de 60 secondes, une file partagée peut expirer avec les messages que personne n'a encore traités. Ceux qui sont encore dans l'outbox ne risquent rien.
- **Nous prenons en charge un second broker, et son driver n'a été testé qu'avec des mocks**, pas avec le vrai service. Après ce que vous venez de lire, vous savez ce que nous en pensons.

Si vous avez une outbox aussi, regardez ce qui compte comme une tentative dans la vôtre. « Réessayer trois fois » a l'air patient. Quand c'est le trafic qui déclenche les essais, cette patience peut durer trois secondes.

## À vous

Il vous faut Docker et deux terminaux. Dans le premier :

```sh
docker run -d --rm --name outbox -e POSTGRES_PASSWORD=outbox postgres:18-alpine
docker exec -it outbox psql -U postgres
```

```sql
CREATE TABLE outbox (id INT GENERATED ALWAYS AS IDENTITY, event TEXT, published_at TIMESTAMPTZ);
LISTEN outbox;
```

Dans le second, ouvrez aussi `psql`, puis écrivez un message sans valider la transaction :

```sql
BEGIN;
INSERT INTO outbox (event) VALUES ('membre ajouté');
NOTIFY outbox;
```

Lancez `SELECT 1;` dans le premier terminal, puisque `psql` n'affiche les notifications qu'après une commande : rien. Tapez `COMMIT;` dans le second, puis de nouveau `SELECT 1;` dans le premier :

```text
Asynchronous notification "outbox" received from server process with PID 109.
```

Recommencez avec `ROLLBACK;`, et la sonnette reste muette. Quand vous avez fini, `docker stop outbox` range tout.

Le code est ouvert, dans [busypeopleapp/server](https://github.com/busypeopleapp/server) :

- [`outbox.go`](https://github.com/busypeopleapp/server/blob/main/internal/pkg/broker/outbox.go), la boucle et sa sonnette ;
- [`outbox.sql`](https://github.com/busypeopleapp/server/blob/main/internal/pkg/db/repository/outbox.sql), toutes ses requêtes ;
- [le README du broker](https://github.com/busypeopleapp/server/blob/main/internal/pkg/broker/README.md), pour les canaux et les réglages.
