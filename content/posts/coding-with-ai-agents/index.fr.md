---
title: "Nous codons avec des IA, et c'est écrit dessus"
description: "Un fichier de règles, quarante-trois fiches de travail et une signature obligatoire : comment nous faisons travailler des agents IA sur BusyPeople, et pourquoi nous le disons."
date: 2026-12-27
mark: "écrit dessus"
cover: commits
coverCount: 208
coverTotal: 218
coverLabels: ["commits cosignés par une IA", "sans cosignature"]
coverCaption: "Les commits de nos cinq dépôts publics, au 27 décembre 2026 : un carré par commit, sans compter les robots de publication."
tags: ["ia", "méthode", "open-source"]
---

Ouvrez l'historique de BusyPeople, et vous verrez souvent deux noms au bas d'un commit. Celui d'un humain, et celui d'un collègue qui ne prend pas de café, ne part jamais en vacances et n'a jamais demandé à quoi servait la réunion.

Dans nos cinq dépôts publics, 208 commits sur 218 sont cosignés par une IA. Ce n'est pas une fuite, c'est une règle : chez nous, un agent qui écrit du code doit le dire. Cet article raconte comment nous le faisons travailler, et ce que nous avons dû écrire pour que ça se passe bien.

## Le nouveau qui recommence chaque matin

Un agent IA ressemble à un très bon développeur dont ce serait le premier jour. Tous les jours. Il connaît Go, React et SQL mieux que beaucoup d'entre nous, mais il ne sait rien de la maison : où ranger un fichier, quelle commande lancer, quelle habitude nous avons juré de ne plus jamais reprendre.

À un humain, on explique ces choses une fois, autour d'un café. À un agent, il faut les redire à chaque conversation. Autant les écrire.

C'est le rôle d'`AGENTS.md`, un fichier à la racine de chaque dépôt. [Le format est ouvert](https://agents.md), et l'idée tient en une phrase : un README, mais pour les agents. Celui du serveur fait 845 mots. On y trouve les commandes utiles, puis une courte liste de règles qui s'appliquent toujours. En voici trois, raccourcies :

> **No `reflect`:** avoid the `reflect` package whenever a typed alternative exists. It is slow and unsafe.

> **Generated files:** never edit or commit `*.gen.go`, `*.sql.go`, `*.enum.go` or `*.pb.go`.

> **Product name:** write it `BusyPeople` in every text, translation, title, label and doc.

La dernière vient de l'application web. Oui, nous avons une règle pour écrire correctement notre propre nom.

Certains outils cherchent plutôt un fichier nommé `CLAUDE.md`. Chez nous, c'est un lien symbolique vers `AGENTS.md` : une seule vérité, deux portes d'entrée.

## Ne pas tout dire d'un coup

La tentation est grande de tout mettre dans ce fichier. Mais personne ne retient un règlement intérieur de quarante pages, et un agent non plus : plus on lui en donne à lire, plus l'essentiel se noie.

Nous avons donc sorti les détails dans des *skills*, des fiches rangées par sujet. Il y en a 43 dans nos cinq dépôts publics, dont 14 pour le serveur :

```text
server/
├── AGENTS.md              toujours lu
├── CLAUDE.md              → AGENTS.md
└── skills/
    ├── ai-contributions/  signer son travail
    ├── db-migrations/     modifier la base de données
    ├── go-testing/        écrire un test
    ├── i18n/              traduire un texte
    └── ...                dix autres
```

Chaque fiche commence par une description qui dit quand s'en servir. L'agent lit les descriptions, et n'ouvre la fiche que si le travail du jour la concerne. Pour corriger une traduction, il n'a pas besoin de savoir comment on écrit une migration. Nous non plus, d'ailleurs.

```mermaid
flowchart LR
    T["Une tâche"] --> A["AGENTS.md<br/>845 mots"]
    A -->|si elle touche la base| M["db-migrations"]
    A -->|si elle touche un texte| I["i18n"]
    A -->|toujours, à la fin| C["ai-contributions"]
```

## Une bonne règle dit pourquoi

« Ne nommez jamais une migration à la main » est une règle. On la suit, ou on se croit plus malin qu'elle. Voici ce que dit vraiment notre fiche :

> Never write or rename a migration file by hand, and never pick its timestamp: a guessed one can sort before migrations already applied, or after ones added later.

Avec la raison, la règle couvre aussi les cas auxquels nous n'avions pas pensé. C'est vrai pour un agent, et ça l'est tout autant pour la personne qui arrivera dans six mois. Nos guides de contribution le disent d'ailleurs clairement : ces règles valent pour les humains comme pour les agents.

Nos fiches gardent aussi la trace de nos petites hontes. Dans celle des traductions, on apprend que le mot anglais « Title » désignait d'abord le titre d'une personne. Il s'est donc affiché « Civilité » sur un événement d'agenda. Votre réunion du lundi, Madame ou Monsieur ? La fiche explique désormais comment préciser le sens d'un mot court avant de le traduire.

## Ce qu'une machine peut vérifier, une machine le vérifie

Une consigne écrite reste une consigne. Elle peut être oubliée, mal comprise ou interprétée avec beaucoup de créativité. Dès qu'une règle est mécanique, nous préférons donc un outil qui dit non :

| La règle | Qui dit non |
| --- | --- |
| Ne jamais pousser sur la branche principale | un hook Git, puis GitHub |
| Ne pas commiter de code généré | le hook et `make lint` |
| Écrire les migrations dans notre style SQL | `sqlcheck`, notre outil |
| Déclarer le code public avant le code privé | `funclayout`, notre outil |

L'avantage, c'est que l'outil répond tout de suite, avec un message clair, et que l'agent corrige avant même que nous ayons vu l'erreur. L'outil ne se fatigue pas non plus de répéter la même chose. Nous, si.

## Signer son travail

Reste la règle à laquelle nous tenons le plus. Tout commit écrit par un agent se termine par sa signature :

```text
docs(tooling): list ai-contributions in the AGENTS.md skills table

Co-authored-by: Claude Opus 5.5 <noreply@anthropic.com>
```

Et chaque pull request pose la question, sans détour :

```markdown
## AI assistance

- [ ] No AI tool wrote any part of this change.
- [ ] AI tools helped. Tool and model:
```

La consigne donnée aux agents est tout aussi directe : *never present your work as purely human*. Ne fais jamais passer ton travail pour celui d'un humain. L'agent doit cocher la case lui-même, sans attendre que quelqu'un y pense.

Pourquoi y tenir autant ? Pas pour désigner un coupable, mais pour savoir où regarder. Le code écrit par une IA se trompe à sa façon. Un humain fatigué oublie une virgule. Une IA en pleine forme appelle, avec un aplomb admirable, une fonction qui n'existe pas. Elle peut aussi oublier un cas limite, ou refaire la cuisine alors qu'on lui demandait de changer une ampoule. Quand on sait qui a écrit, on sait quoi relire de plus près.

C'est aussi une question d'honnêteté. Notre code est public, son histoire l'est aussi, et une histoire arrangée ne sert à personne.

## La dernière case est pour un humain

Une case de la pull request n'est pas pour l'agent :

```markdown
- [ ] I read and understand every line of this change, AI-written or not,
      and can contribute it under the MIT license.
```

« J'ai lu et je comprends chaque ligne. » Notre fiche demande à l'agent de la laisser vide, à moins que l'humain ne lui ait dit avoir relu. Une signature ne transfère pas la responsabilité : la personne qui ouvre la pull request en est l'auteur, et c'est elle qui répond aux questions.

« C'est l'IA qui l'a écrit » n'est donc pas une réponse recevable. « Le chien a mangé mes tests » non plus.

Si vous voulez contribuer à BusyPeople avec une IA, vous êtes les bienvenus. Nous serions mal placés pour dire le contraire. Nous demandons seulement de le dire. Une pull request où l'IA se voit, mais n'est pas annoncée, peut être fermée.

## Ce que cela ne garantit pas

Rien, techniquement, ne détecte une signature manquante. Notre hook conserve celles qu'il trouve, il n'invente pas celles qui manquent. Le système repose sur des agents qui suivent la consigne, et sur des humains de bonne foi. C'est moins solide qu'un compilateur.

Nos 208 commits sur 218 ne disent pas non plus quelle part du code vient d'une IA. Un commit cosigné peut contenir une ligne d'agent ou mille. Et parmi les dix autres, il y a les gros commits de départ du serveur et de l'application web, qui résument à eux seuls tout ce qui s'est passé avant l'ouverture du code.

Enfin, un fichier de règles vieillit comme n'importe quelle documentation. Une règle fausse est même pire qu'une règle absente : un humain hausse les épaules, un agent l'applique avec enthousiasme.

## Cet article aussi

Vous vous en doutiez peut-être. Cet article a été écrit avec Claude, à partir de nos dépôts, puis relu par un humain. Il aurait été délicat de vous parler de transparence pendant sept minutes et d'oublier ce détail.

Tout est public, si vous voulez vous en inspirer ou nous prendre en défaut :

- [`AGENTS.md`](https://github.com/busypeopleapp/server/blob/next/AGENTS.md), les règles du serveur ;
- [`skills/`](https://github.com/busypeopleapp/server/tree/next/skills), ses quatorze fiches ;
- [la fiche sur la signature](https://github.com/busypeopleapp/server/blob/next/skills/ai-contributions/SKILL.md), à recopier sans complexe ;
- [le guide de contribution](https://github.com/busypeopleapp/server/blob/next/CONTRIBUTING.md), pour les humains.

Co-authored-by: Claude, évidemment.
