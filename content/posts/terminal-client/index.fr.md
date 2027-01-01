---
title: "Enfin un outil de productivité que votre sysadmin va utiliser"
description: "Une complétion qui interroge le serveur, des images faites de texte et un chat en direct : comment nous avons fait un client BusyPeople pour ceux qui n'aiment pas la souris."
date: 2027-01-01
mark: "va utiliser"
cover: byname
coverLabels: ["Vous tapez", "Vous obtenez"]
coverCaption: "Le début d'un nom de famille, un appui sur Tab, et le shell écrit la bonne adresse e-mail."
tags: ["go", "terminal", "cli"]
---

Voici Sam. Sam est sysadmin, et il n'existe pas. S'il vous rappelle quelqu'un au bureau, c'est statistique.

Dites « interopérabilité », et vous imaginez deux équipes qui discutent gentiment. Sam imagine un pipe. Dites « les erreurs doivent être clairement identifiées », et vous voyez un post-it rouge sur un kanban. Lui voit stderr et un code de sortie. Et devoir prendre la souris l'énerve encore plus que devoir vider le bac de la machine à café.

Et puis il y a Claire, la product owner. Tous les jours, depuis dix ans, elle lui demande : « Tu pourrais regarder JIRA et mettre le tableau à jour, s'il te plaît ? » Tous les jours, Sam répond « oui ». Cela fait environ 2 200 oui. Le soir, Claire met le tableau à jour.

Sam n'est pas paresseux. Il a automatisé les sauvegardes, les mises à jour et, d'après certains, le « oui ». Mais le tableau vit dans un navigateur, derrière une page de connexion, trois menus et une souris.

Nous avons une application web et une application de bureau. Les deux ont des boutons. Sam nous a expliqué, en détail, où nous pouvions nous les mettre.

Nous avons donc écrit `bp`, le client BusyPeople pour le terminal : tâches, pages, calendrier, chat. Il est en Go, et sa première version est sortie le 24 décembre 2026. Comme cadeau de Noël pour un sysadmin, nous pensons qu'il bat les chaussettes Star Wars. (Il les porte. Ce n'est pas la question.)

Aujourd'hui, le footer du site est cassé, et c'est Bob Martin qui peut le réparer. Nous allons suivre Sam pendant qu'il confie la tâche à Bob, regarde une capture d'écran et attend une réponse, sans que ses mains quittent le clavier. Les extraits viennent du dépôt, certains sont raccourcis.

## D'abord, le pipe

Sam ne lit pas la documentation d'un nouvel outil. Il lui envoie quelque chose dans un pipe, et il regarde ce qui se passe :

```sh
make test | bp messages send general
```

Le résultat des tests arrive dans le canal general. L'interopérabilité, telle qu'il la conçoit.

Ensuite il se trompe, exprès, pour voir comment l'outil se comporte sous pression :

```sh
$ bp tasks lst > tasks.txt
bp: bp tasks has no command lst: did you mean bp tasks list?
$ echo $?
2
```

L'erreur est partie sur stderr, elle ne se cache donc pas dans `tasks.txt`. Le code de sortie est 2, pour une ligne de commande incorrecte. Ce serait 3 s'il n'était pas connecté, et 4 si ce qu'il demande n'existait pas. Ajoutez `--json`, et la sortie est prête pour le pipe suivant.

(`bp` parle aussi français. Le terminal de Sam est en anglais, par principe.)

Sam hoche la tête, une fois. Venant de lui, c'est une standing ovation.

## bp s'adapte à Sam, pas l'inverse

La même commande change de manières selon celui qui demande.

**Sam sait ce qu'il veut.** Tout tient sur la ligne de commande, et `bp` ne demande rien :

```sh
bp tasks create "Renew the domain name" --project website --assignee me --due friday
```

**Sam n'a pas encore bu son café.** Il oublie le nom, et `bp` ouvre un formulaire pour ce qui manque, choix compris :

![Un formulaire dans un terminal : le nom Fix the footer, une description, une liste de statuts, et une liste de membres où Bob Martin est sélectionné](form.png "Le formulaire de `bp tasks create`, dessiné avec Bubble Tea. Pas une souris à l'horizon.")

Le formulaire ne s'ouvre que s'il y a quelqu'un pour le remplir. Dans un script, un argument manquant est une erreur, avec le code de sortie 2. Un cron qui attend une réponse à 3 heures du matin peut attendre longtemps.

**Sam dort.** Avec `--json`, une commande ne demande jamais rien et affiche du JSON, prêt pour un script, une crontab ou un pipeline de CI. `--jq` le filtre à la sortie, même si `jq` n'est pas installé. Cette ligne va dans la crontab, et note chaque jour de semaine à 8 heures combien de tâches l'attendent :

```text
0 8 * * 1-5  bp tasks mine --all --jq length >> ~/tasks.log
```

Pour l'instant, la courbe ne fait que monter. Dans un pipeline de CI, la même idée bloque une version tant que le jalon a des tâches ouvertes :

```sh
open=$(bp tasks list --project website --milestone "Version 2" --all --jq length)
[ "$open" = 0 ] || exit 1
```

Là, `BP_TOKEN` et `BP_WORKSPACE` remplacent la connexion.

**Sam veut que les choses se fassent toutes seules.** Certaines commandes ne se terminent jamais : elles suivent un chat, vos notifications, ou ce qui change dans vos projets. Avec `--jsonl`, elles affichent une ligne de JSON par événement, au moment où il arrive. Mettez une boucle derrière, et vous avez votre propre IFTTT, sans le compte, l'application ni les icônes :

```sh
bp notifications watch --jsonl --jq .text |
  while read -r text; do say "$text"; done
```

Sur un Mac, ceci lit ses notifications à voix haute. En open space, l'expérience a duré une matinée.

**Sam rejette l'IA.** Il le dit à la cantine, assez fort. Le soir, il lance ceci :

```sh
bp skill add --agent opencode
```

La commande installe un *skill* : quelques pages de Markdown qui apprennent à un agent de code à se servir de `bp`, avec ses commandes, ses codes de sortie, et la règle de demander avant de modifier quoi que ce soit. Il n'a besoin ni de Claude Code ni de Cursor pour cela, même si les deux marchent aussi, comme Codex, Gemini CLI et GitHub Copilot. Il y a également un dossier partagé, `.agents`, que plusieurs agents lisent. Nous ne dirons rien, Sam.

## Tab demande à bp

Au tour du footer. Sam tape ceci :

```sh
bp tasks create "Fix the footer" --assignee mart
```

Il appuie sur Tab, et `mart` devient `b.martin@example.com`. Un sourcil se lève.

Un shell ne sait rien de Bob. Quand on appuie sur Tab, le script de complétion lance `bp` lui-même, avec les mots déjà tapés et une option de plus :

```sh
bp tasks create "Fix the footer" --assignee --generate-shell-completion
```

`bp` affiche les valeurs possibles, une par ligne, chacune avec une description, et le shell les montre. Cette partie vient de [urfave/cli](https://github.com/urfave/cli), la bibliothèque que nous utilisons pour les commandes. Pour les valeurs, nous interrogeons le serveur, comme n'importe quelle autre commande.

Par défaut, seules les valeurs qui *commencent* par ce que vous avez tapé sont gardées. Pour des commandes, ça marche. Pour des gens, non : personne ne se rappelle si c'est `bob@`, `b.martin@` ou, parce qu'il est arrivé tôt et que personne ne l'a arrêté, `bobzilla@`. Nos scripts passent donc aussi le mot en cours, dans une variable d'environnement, et c'est `bp` qui fait le tri :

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

Les valeurs qui commencent par le mot gagnent. S'il n'y en a pas, nous le cherchons n'importe où, description comprise. `mart` est au milieu de l'adresse de Bob, donc il le trouve. Et comme sa description est son nom complet, il le trouverait aussi derrière `bobzilla@`.

Les tâches se complètent aussi. Tapez `15`, et vous obtenez la tâche 15, puis celles de 150 à 159 si elles existent. L'API trouve une tâche par son numéro exact, pas par ses premiers chiffres. `bp` demande donc les onze d'un coup, et garde celles qui répondent. C'est à peu près aussi subtil que de sonner à tous les interphones de l'immeuble, mais il y a toujours quelqu'un pour ouvrir.

## Vous avez deux secondes

Sam appuie sur Tab comme d'autres font cliquer leur stylo : souvent, et sans s'en rendre compte. Une réponse lente est pire que pas de réponse, et un message d'erreur au milieu de sa ligne de commande nous vaudrait une désinstallation. Donc :

- les valeurs sont gardées une minute sur le disque, et le Tab suivant ne touche pas au réseau ;
- si le serveur est injoignable, des valeurs plus anciennes servent encore ;
- au bout de deux secondes, `bp` abandonne sans un mot, et il tape l'adresse lui-même, comme en 1978.

Sans requête réseau, une complétion prend environ 24 millisecondes sur un ordinateur portable, démarrage du programme compris. Le shell relance `bp` à chaque Tab, c'est donc un bon endroit pour être un langage compilé. Nous en resterons là : Sam a des opinions sur les langages, et nous avons un article à finir.

## Le shell veut rendre service

Chercher les valeurs par nom a troublé les shells. Ils s'attendent à ce qu'elles commencent par ce que vous avez tapé, et ils n'ont pas l'habitude des surprises.

Imaginons que Sam tape `road`, et que deux pages correspondent : « Roadmap 2026 » et « Roadmap 2027 ». Les pages se complètent par leur identifiant. Les nôtres sont des UUIDv7, qui commencent par leur date de création : deux pages créées à peu près au même moment commencent par les mêmes caractères. Bash voit deux valeurs avec un début commun, et fait ce qu'il fait toujours : il écrit ce début à la place du mot. Sam avait tapé `road`. Il a maintenant `01a2`, et un rapport de bug en tête.

Dans bash, la solution est d'ajouter le mot tapé à la liste :

```sh {file="internal/app/scripts.go"}
# Matched by name, not by their start: keep the word typed.
if [[ ${#matches[@]} -gt 1 && -n "${cur}" && "${matches[0]}" != "${cur}"* ]]; then
  COMPREPLY+=("${cur}")
fi
```

`road` et `01a2…` n'ont rien en commun, alors bash ne touche pas au mot et affiche les choix. Dans zsh, nous demandons plutôt un menu. fish n'avait pas ce problème : il cherche déjà tout seul dans les descriptions, et ses utilisateurs se feront un plaisir de vous le dire. Dans PowerShell, il a suffi de retirer un filtre.

Ces scripts sont générés par urfave/cli, et nous les modifions en remplaçant des morceaux de texte exacts. C'est aussi fragile que ça en a l'air, alors nous avons fait en sorte que ça casse bruyamment :

```go {file="internal/app/scripts.go"}
if !strings.Contains(text, p.old) {
	return fmt.Errorf("%w: no %q", errScriptChanged, p.old)
}
text = strings.Replace(text, p.old, p.new, 1)
```

Si une mise à jour de la bibliothèque change une ligne dont nous dépendons, `bp completion` échoue, au lieu d'afficher un script subtilement faux. Et comme les règles de guillemets de quatre shells ne tiennent pas dans une seule tête (Sam dit que si), un script de test lance les vrais, complète les mêmes lignes de commande dans chacun, et compare. Il couvre aussi bash 3.2, la version que macOS fournit encore, sortie en 2006. Elle a l'âge de voter, et nous la soupçonnons de voter contre nous.

## Une capture d'écran, en texte

Quelqu'un a ajouté à la tâche une capture d'écran du footer cassé. Dans la plupart des équipes, c'est là que Sam soupire et prend la souris. Ici, `bp` l'affiche directement dans le terminal.

Il n'y a pas une seule façon de le faire. Il y en a trois principales, parce que les terminaux s'accordent sur les standards comme les gens sur l'ananas dans la pizza :

| Protocole | Ce que nous envoyons |
| --- | --- |
| [kitty](https://sw.kovidgoyal.net/kitty/graphics-protocol/) | le PNG, en morceaux |
| [iTerm2](https://iterm2.com/documentation-images.html) | le PNG, d'un seul coup |
| [Sixel](https://vt100.net/docs/vt3xx-gp/chapter14.html) | des pixels, en 256 couleurs, comme dans les années 1980 |
| aucun des trois | [du texte](https://en.wikipedia.org/wiki/Block_Elements), et un peu d'espoir |

Avec kitty et iTerm2, le terminal reçoit l'image d'origine. Le footer est vraiment cassé :

![Le footer d'un site dont les menus Visit us et Company se chevauchent, avec une année non remplie et un bouton Subscribe coupé par le bord](kitty-iterm2.png "kitty et iTerm2 : tous les pixels, toutes les erreurs.")

Sixel vient des terminaux des années 1980, et travaille avec une palette. Le texte reste net, mais les dégradés se changent en bandes, surtout dans le coucher de soleil à droite :

![Le même footer, tout aussi net, avec des bandes de couleur visibles dans le dégradé](sixel.png "Sixel : 256 couleurs au maximum.")

La dernière ligne est notre préférée. Le caractère `▀` remplit la moitié haute de sa case. Donnez-lui une couleur pour le texte et une autre pour le fond, et un caractère devient deux pixels :

```go {file="internal/images/print.go"}
fmt.Fprintf(&b, "\x1b[38;2;%d;%d;%d;48;2;%d;%d;%dm▀", t.R, t.G, t.B, u.R, u.G, u.B)
```

Sur 80 colonnes, cela donne une image de 80 pixels de large :

![Le même footer en gros carrés : les couleurs et les formes restent, le texte est illisible](half-blocks.png "Demi-blocs : 80 colonnes, 12 lignes, 1 920 pixels.")

On voit bien qu'il y a un footer. Pour le fait qu'il est cassé, il faudra nous croire sur parole. Sam trouve que c'est mieux ainsi.

Nous avons obtenu ces trois images en décodant ce que `bp` envoie pour la même capture d'écran, dans une fenêtre de 80 colonnes.

Pour savoir quel protocole utiliser, nous demandons au terminal, avec [Bubble Tea](https://github.com/charmbracelet/bubbletea), la bibliothèque qui dessine nos écrans. Puis nous corrigeons sa réponse dans deux cas, tous deux trouvés dans VS Code :

- **On peut le prendre pour iTerm2.** iTerm2 définit une variable, `LC_TERMINAL`, pour se présenter. Si vous lancez VS Code depuis iTerm2, VS Code en hérite, et son terminal se présente sous un faux nom. Nous ignorons cette variable quand `TERM_PROGRAM` dit autre chose.
- **Il est trop modeste.** C'est rare, pour un logiciel. Son terminal dit qu'il sait faire du Sixel. Il affiche aussi les images d'iTerm2, avec toutes leurs couleurs, et n'en parle pas. Ce sont donc elles que nous utilisons.

Si vous voyez des carrés là où vous attendiez une image, `bp doctor` dit quel protocole a été choisi, et quoi changer dans tmux ou VS Code.

## Bob répond

`bp chat` ouvre le chat en plein écran : les conversations à gauche, les messages à droite, les fils, les réactions, et qui est en ligne. Il n'utilise pas du tout la souris. Nous pourrions appeler cela une fonction manquante. Sam l'appelle la meilleure.

Cela lui rappelle le bon vieux temps d'IRC. Pour lui, le bon vieux temps, c'était hier soir. Pour nous autres, cela commence à dater.

Les nouveaux messages arrivent par une WebSocket, mais nous n'affichons pas ce qui en sort. Un événement du chat veut seulement dire « quelque chose a changé », et `bp` relit alors la conversation avec l'API :

```mermaid
sequenceDiagram
    participant B as Bob
    participant S as Serveur
    participant T as bp chat
    B->>S: "Footer réparé"
    S-->>T: quelque chose a changé
    T->>S: lit les messages
    S->>T: "Footer réparé"
```

C'est une requête de plus, et beaucoup de code en moins. Nouveau message, modification, suppression, réaction : tout suit le même chemin. Il n'y a donc qu'une façon d'avoir raison, et qu'un endroit où se tromper.

Cela simplifie aussi les chats très actifs. Les événements passent par un channel Go qui n'a de la place que pour un seul :

```go {file="internal/live/live.go"}
select {
case changed <- struct{}{}:
default: // One is waiting: it will read this change too.
}
```

Si vous avez lu [l'article sur notre outbox](../transactional-outbox/), vous le reconnaissez : c'est la même sonnette. Quand dix personnes répondent « pareil » pendant une lecture, cela fait une lecture de plus, pas dix.

Et si la connexion tombe ? Le serveur ne renvoie pas ce que vous avez manqué, alors `bp` relit tout une fois quand la socket se rouvre. En attendant, il demande toutes les cinq secondes. Le chat ralentit, mais ne s'arrête pas. Sam, qui a passé des soirées avec des réseaux qui s'arrêtaient, apprécie.

Un dernier détail : un message n'est marqué comme lu que si la fin de la conversation est à l'écran *et* que le terminal a le focus. Sam a quatorze terminaux ouverts, et se souvient de neuf d'entre eux. Sans cette règle, un `bp chat` oublié dans le dixième lirait tout à sa place, très vite, et dirait à Bob qu'il l'a vu.

## Ce que cela ne garantit pas

- **Que tout le monde est dans la liste.** La complétion demande 100 valeurs au maximum. Dans un espace de travail plus grand, Bob peut ne pas y être, et cela lui convient peut-être. Son adresse complète marche toujours.
- **Que la liste est à jour.** Quelqu'un qui est arrivé il y a trente secondes peut manquer trente secondes de plus. Laissez-lui d'abord trouver la machine à café. Le bac est plein.
- **Que vous saurez pourquoi Tab n'a rien fait.** Aucun résultat, pas de réseau, un serveur trop lent : tout se ressemble, il ne se passe rien. C'est le prix de la discrétion. Lancez la commande elle-même pour voir l'erreur.
- **Que les noms restent des noms.** Une page ou un statut dont le nom contient une espace se complète par son identifiant, parce que les scripts le couperaient en deux. Ça marche, mais ce n'est pas joli. Sam n'a jamais mis d'espace dans un nom de sa vie, et considère que c'est votre problème.
- **Que les commandes ne changeront pas.** `bp` est jeune, et elles peuvent encore bouger jusqu'à la version 1.0.0. Lisez le changelog avant de mettre `bp` dans un cron. Sam en a déjà trois.

## Essayez

Installez `bp`, puis connectez-vous à votre espace de travail. La page s'ouvre dans votre navigateur, il vous faudra donc la souris une dernière fois :

```sh
brew install busypeopleapp/tap/bp
bp auth workspace team.example.com
```

Sous Linux, il y a des paquets apt et rpm : [la documentation](https://docs.busypeople.app/fr/cli/what-is-bp) donne les commandes. Pour Tab, `bp completion --help` indique la ligne à ajouter pour votre shell.

Ensuite, une journée de la vie de Sam. Le matin, avant de dire bonjour à qui que ce soit, il regarde ce qui l'attend, et ce qui a cassé pendant la nuit :

```sh
bp home
bp messages list incidents --since yesterday
```

Il confie le footer à Bob, avec une échéance :

```sh
bp tasks create "Fix the footer" --project website --assignee b.martin@example.com --due friday
```

Il cherche une demi-heure où Bob et lui sont libres tous les deux, pour parler des footers en général :

```sh
bp calendar free b.martin@example.com --duration 30m
```

Le certificat de la boutique expire la semaine prochaine. L'an dernier, tout le monde y a pensé en même temps, une minute après son expiration. Donc :

```sh
bp reminders add "friday 9:00" "Renew the certificate of the shop"
```

Son script de sauvegarde appelle maintenant à l'aide tout seul. Rien n'est envoyé quand tout va bien, parce que pour Sam, une bonne nouvelle, c'est du bruit :

```sh
pg_dump shop > shop.sql || bp messages send incidents "The backup of the shop failed"
```

Quelqu'un demande si les disques sont pleins. Il pourrait répondre. Il envoie les preuves :

```sh
df -h | bp files upload --name disks.txt
```

Et quand Bob a terminé, la tâche aussi :

```sh
bp tasks done 128
```

Pas encore de compte ? Ces deux commandes s'en passent. La première montre ce que votre terminal sait dessiner, la seconde ce que le shell reçoit quand vous tapez `remind` et appuyez sur Tab :

```sh
bp doctor
BP_COMPLETION_WORD=remind bp --generate-shell-completion
```

Quant au footer, Bob l'a réparé en quatre minutes. Sam a fermé la tâche sans quitter son terminal, et il est allé vider le bac de la machine à café. C'était son tour. Il n'y a pas encore de commande pour ça.

Ce soir-là, Claire a ouvert le tableau pour le mettre à jour. C'était déjà fait. Elle a rechargé la page, deux fois.

Le code est open source, dans [busypeopleapp/cli](https://github.com/busypeopleapp/cli) :

- [`complete.go`](https://github.com/busypeopleapp/cli/blob/main/internal/complete/complete.go) et [`scripts.go`](https://github.com/busypeopleapp/cli/blob/main/internal/app/scripts.go), la complétion et ses modifications ;
- [`check.sh`](https://github.com/busypeopleapp/cli/blob/main/scripts/completion/check.sh), qui lance les vrais shells ;
- [`images.go`](https://github.com/busypeopleapp/cli/blob/main/internal/images/images.go) et [`print.go`](https://github.com/busypeopleapp/cli/blob/main/internal/images/print.go), les images ;
- [`live.go`](https://github.com/busypeopleapp/cli/blob/main/internal/live/live.go), la sonnette.
