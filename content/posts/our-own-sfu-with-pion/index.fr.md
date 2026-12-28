---
title: "Notre serveur assiste à toutes les réunions et n'en suit aucune"
description: "Ce qu'est un SFU, comment nous avons construit celui de BusyPeople en Go avec Pion, et le voyage d'un paquet, de la caméra d'Alice à l'écran de Bob."
date: 2026-12-22
mark: "aucune"
cover: sfu
coverLabels: ["Sans serveur", "Avec un SFU"]
coverCounts: ["Alice envoie sa vidéo 4 fois", "Alice envoie sa vidéo une fois"]
coverCaption: "Un appel à cinq. En jaune, ce qui part de l'ordinateur d'Alice. En bleu, les copies que le serveur fait pour elle."
tags: ["go", "webrtc", "pion"]
---

Chaque appel BusyPeople passe par un serveur qu'on appelle un SFU. Il reçoit la vidéo de chacun et l'envoie à tous les autres. Il ne décode aucune image, n'en redimensionne aucune, n'en analyse aucune. Nous connaissons tous un collègue qui assiste à toutes les réunions sans en suivre une seule. Le nôtre a au moins la politesse de tout transmettre.

Cet article explique ce qu'est un SFU, à l'intention d'un développeur qui n'a jamais touché à WebRTC. Il suit ensuite un paquet, de la caméra d'Alice à l'écran de Bob, dans le code Go qui le transporte. Les extraits viennent des dépôts, la plupart sont raccourcis.

## Un problème de multiplication

Deux navigateurs peuvent s'appeler directement. À deux, c'est parfait. À cinq, chacun doit envoyer sa vidéo quatre fois, à quatre personnes différentes. Cela fait 20 flux en tout, dont quatre qui montent par la connexion d'Alice. Or c'est dans ce sens que nos connexions domestiques sont d'ordinaire les moins généreuses.

Il existe trois réponses classiques :

| Nom | Qui travaille | Pour Alice, dans un appel à cinq |
| --- | --- | --- |
| Maillage (*mesh*) | personne, les navigateurs se parlent entre eux | envoie 4 vidéos, en reçoit 4 |
| MCU | le serveur décode tout et en fait une seule vidéo | en envoie 1, en reçoit 1 |
| SFU | le serveur copie les paquets, sans ouvrir les images | en envoie 1, en reçoit 4 |

Le MCU est confortable pour les navigateurs, et coûteux pour le serveur, qui décode et encode de la vidéo toute la journée. Il pose aussi une question de confiance : pour fondre toutes les vidéos en une seule et mélanger les voix, il est obligé de tout regarder et de tout écouter. C'est son métier.

Le SFU, pour *selective forwarding unit*, fait celui de facteur. Il reçoit, il distribue, et il n'a pas besoin de lire le courrier pour cela. Un facteur équipé d'une photocopieuse, tout de même, puisqu'il en faut un exemplaire par personne.

Le nôtre tient dans un paquet Go. Au 22 décembre 2026, il faisait environ 2 800 lignes, commentaires compris, sans les tests ni le code généré. C'est peu pour un serveur vidéo, parce que le plus dur est fait par [Pion](https://github.com/pion/webrtc), une implémentation de WebRTC écrite en Go.

## Pourquoi le nôtre ?

Il existe de très bons SFU prêts à installer. Mais le nôtre n'est pas qu'un facteur : c'est une pièce de BusyPeople, et il en parle la langue. [Son protocole](https://github.com/busypeopleapp/server/blob/next/internal/pkg/sfu/protocol.go) est le nôtre, et il dit des choses qui n'ont de sens qu'ici. Quand un appel s'arrête, par exemple, l'application doit savoir pourquoi, pour annoncer mieux que « connexion perdue » :

```go {file="internal/pkg/sfu/protocol.go"}
const (
	CloseCallEnded = 4410
	CloseCallFull  = 4413
	// ...
)

const (
	EndEnded   = "ended"
	EndExpired = "expired"
	EndQuota   = "quota"
)
```

Les règles voyagent de la même façon. Le nombre de personnes qu'un espace de travail autorise, ou le temps que lui laisse son forfait, sont écrits dans le jeton signé qui ouvre la porte. Le SFU les applique sans rien demander à personne.

Il grandit aussi avec le reste. Pour accueillir plus d'appels, nous ajoutons des SFU : chacun se présente au serveur de l'instance avec sa propre clé, reçoit sa configuration, et prend sa part des appels.

Pion s'y prête bien, parce que c'est une bibliothèque et non un serveur tout fait. Il s'occupe de WebRTC, et n'a pas d'avis sur notre protocole.

## WebRTC en sept lignes

WebRTC collectionne les sigles comme d'autres les mugs : bien après que le placard est plein. Ceux-ci suffiront :

| Mot | Ce que c'est |
| --- | --- |
| SDP | un texte où chacun décrit ce qu'il veut envoyer et recevoir |
| offre, réponse | les deux SDP d'une négociation : l'un propose, l'autre répond |
| candidat ICE | une adresse où l'on peut être joint, comme `192.0.2.1:50000` |
| STUN, TURN | deux serveurs qui aident à cela : STUN vous donne votre adresse publique, TURN sert de relais quand rien d'autre ne passe |
| RTP | les paquets qui portent le son et l'image, numérotés, sur UDP |
| RTCP | les petits messages à leur sujet : « j'ai perdu le numéro 12 », « envoie-moi une image complète » |
| piste | une source : un micro, une caméra, un écran |

WebRTC ne dit pas comment voyagent les offres et les réponses. C'est à chaque application de s'en charger. Chez nous, c'est une WebSocket avec des messages JSON.

### Pour les nerds

Vous avez déjà envoyé un e-mail en tapant `HELO` dans un `telnet` sur le port 25, juste pour le « fun » ? Bienvenue, nous aussi. Voici de quoi occuper votre week-end :

- **La vue d'ensemble :** la [RFC 8825](https://www.rfc-editor.org/rfc/rfc8825.html) présente WebRTC, et sert de carte vers toutes les autres. Les navigateurs suivent [la spécification du W3C](https://www.w3.org/TR/webrtc/).
- **SDP :** la [RFC 8866](https://www.rfc-editor.org/rfc/rfc8866.html), un format où chaque ligne commence par une lettre et un signe égal, et où personne ne vous entendra crier.
- **Offres et réponses :** la [RFC 9429](https://www.rfc-editor.org/rfc/rfc9429.html), alias JSEP. Oui, encore un sigle.
- **ICE :** la [RFC 8445](https://www.rfc-editor.org/rfc/rfc8445.html), ou comment trouver un chemin entre deux ordinateurs cachés chacun derrière une box.
- **STUN et TURN :** la [RFC 8489](https://www.rfc-editor.org/rfc/rfc8489.html) et la [RFC 8656](https://www.rfc-editor.org/rfc/rfc8656.html). Nous vous avions prévenus, pour les mugs.
- **RTP et RTCP :** la [RFC 3550](https://www.rfc-editor.org/rfc/rfc3550.html), deux pour le prix d'une. Le message « j'ai perdu le numéro 12 » est dans la [RFC 4585](https://www.rfc-editor.org/rfc/rfc4585.html).
- **Pistes :** [`MediaStreamTrack`](https://www.w3.org/TR/mediacapture-streams/#mediastreamtrack), au W3C.

Et pour ceux qui ont prévu quelque chose ce week-end : [la documentation de MDN](https://developer.mozilla.org/fr/docs/Web/API/WebRTC_API), ou [WebRTC for the Curious](https://webrtcforthecurious.com/fr/), un livre gratuit qui explique tout cela en langage humain.

## Alice entre

Quand Alice rejoint un appel, notre API lui donne l'adresse d'un SFU et un jeton signé. Le premier message sur la WebSocket doit être `join`, avec ce jeton. Le SFU vérifie la signature, et le jeton dit dans quelle salle elle peut entrer.

Viennent ensuite deux connexions WebRTC, et non une :

```mermaid
sequenceDiagram
    participant A as Alice
    participant S as SFU
    participant B as Bob
    A->>S: join (jeton)
    S-->>A: joined
    A->>S: publish_offer
    S-->>A: publish_answer
    S->>B: subscribe_offer
    B-->>S: subscribe_answer
    A->>S: paquets RTP
    S->>B: les mêmes, ou presque
```

Sur la connexion **publish**, c'est toujours le navigateur qui fait l'offre. Sur la connexion **subscribe**, c'est toujours le SFU. Avec une seule connexion, les deux pourraient faire une offre au même instant, et il faudrait que quelqu'un cède. WebRTC a un nom pour cette collision, *glare*, et des techniques pour s'en sortir. Nous préférons les rues à sens unique.

Reste une précaution. Si trois personnes allument leur caméra pendant que le navigateur de Bob est encore en train de répondre, le SFU ne lui envoie pas trois offres. Il note que quelque chose a changé, et fait une seule nouvelle offre après la réponse :

```go {file="internal/pkg/sfu/participant.go"}
func (p *participant) negotiate() {
	if p.subOffering {
		p.subDirty = true
		return
	}
	offer, err := p.sub.CreateOffer(&webrtc.OfferOptions{ICERestart: p.subRestart})
	// ... SetLocalDescription, erreurs
	p.subOffering, p.subDirty, p.subRestart = true, false, false
	p.sess.send(OutFrame{Type: FrameSubscribeOffer, SDP: offer.SDP})
}
```

### Quand le pare-feu dit non

Notre SFU a une adresse publique, et la plupart des navigateurs le joignent directement. Mais certains réseaux d'entreprise ne laissent sortir que le trafic web ordinaire, et regardent UDP comme un videur de boîte de nuit regarde des baskets.

C'est là que TURN intervient. Si aucun chemin direct ne marche, le navigateur d'Alice envoie ses paquets à un serveur TURN, en TCP ou en TLS s'il le faut, et ce serveur les transmet au SFU :

```mermaid
flowchart LR
    A["Alice"] -.->|"UDP : bloqué"| S["SFU"]
    A -->|"TLS"| T["TURN"]
    T -->|"UDP"| S
```

[Le nôtre](https://github.com/busypeopleapp/server/blob/next/cmd/turn/README.md) est lui aussi construit avec Pion. Quand Alice rejoint l'appel, l'API lui donne son adresse et des identifiants de courte durée, et son navigateur décide seul s'il en a besoin. Les paquets restent chiffrés entre Alice et le SFU : le serveur TURN transporte des enveloppes cachetées. Oui, notre facteur a un facteur.

Le prix à payer est un détour, donc un peu plus de délai. C'est toujours mieux qu'un appel où Alice n'est présente qu'en pensée.

## Une salle, une file d'attente

Dans une salle, tout arrive en même temps. Des messages viennent des WebSockets, Pion nous rappelle quand une piste apparaît, des minuteurs expirent. Et tous touchent au même état : qui est là, qui publie quoi, qui reçoit qui.

Nous pourrions mettre un verrou autour de chaque champ, puis passer nos soirées à chercher celui que nous avons oublié. À la place, chaque salle a une goroutine à qui cet état appartient, et les autres lui confient des fonctions à exécuter :

```go {file="internal/pkg/sfu/room.go"}
// do queues work on the loop; false once the room is closed.
func (r *room) do(f func()) bool {
	r.mu.Lock()
	if r.stopped {
		r.mu.Unlock()
		return false
	}
	r.queue = append(r.queue, f)
	r.mu.Unlock()
	select {
	case r.wake <- struct{}{}:
	default:
	}
	return true
}
```

Quand Pion annonce la caméra d'Alice, la fonction qu'il appelle ne décide de rien. Elle prend un ticket, comme à la boulangerie :

```go {file="internal/pkg/sfu/participant.go"}
pub.OnTrack(func(t *webrtc.TrackRemote, recv *webrtc.RTPReceiver) {
	p.room.do(func() {
		if p.gen == gen && p.pub == pub {
			p.onTrack(t, recv)
		}
	})
})
```

Le `if` a son importance. Entre le ticket et son tour, Alice a pu perdre sa connexion et revenir avec une autre. `gen` compte ses sessions, et une piste venue d'une vie antérieure est ignorée.

Les paquets de son et d'image, eux, ne font pas la queue : ils attendraient derrière les négociations. Ils ont leur propre chemin, et le voici.

## Le voyage d'un paquet

Chaque piste reçue a sa goroutine, qui lit et transmet jusqu'à la fermeture de la connexion :

```go {file="internal/pkg/sfu/forward.go"}
func (l *layer) read() {
	for {
		pkt, _, err := l.track.ReadRTP()
		if err != nil {
			return
		}
		ext, fresh := l.extend(pkt.SequenceNumber)
		// ... noter que la piste est vivante, lire le niveau du son
		pkt.Extension, pkt.Extensions, pkt.ExtensionProfile = false, nil, 0
		l.src.forward(l, pkt, ext, fresh)
	}
}
```

`forward` passe ensuite d'un destinataire à l'autre et appelle `write` pour chacun. Si vous attendiez un algorithme brillant, c'est une boucle `for`, et nous en sommes très fiers. C'est la voie du Go : [*Clear is better than clever*](https://go-proverbs.github.io/), dit le proverbe. La clarté vaut mieux que l'astuce.

Les extensions de l'en-tête sont retirées au passage, car leurs numéros se négocient séparément sur chaque connexion : le numéro 3 d'Alice peut vouloir dire tout autre chose pour Bob. Le contenu, c'est-à-dire l'image elle-même, passe sans être touché.

Un SFU serait donc une boucle qui copie des paquets ? Oui, si tout le monde avait le même écran et la même connexion.

## Trois Alice pour un peu plus que le prix d'une

Bob affiche Alice en grand. Chloé l'affiche dans une vignette de la taille d'un timbre. Leur envoyer la même vidéo serait un gâchis pour l'une ou une déception pour l'autre, et le SFU ne peut pas redimensionner, puisqu'il ne décode jamais.

C'est donc l'appareil d'Alice qui s'en charge, avant l'envoi. Cela s'appelle le *simulcast* : son navigateur, ou son application de bureau, encode sa caméra trois fois, en trois tailles. Le SFU, lui, n'encode rien : il reçoit les trois versions et choisit laquelle transmettre à chacun.

```ts {file="web/packages/ui/src/lib/call-media.ts"}
const CAMERA_ENCODINGS: RTCRtpEncodingParameters[] = [
    { maxBitrate: 150_000, rid: 'q', scaleResolutionDownBy: 4 },
    { maxBitrate: 500_000, rid: 'h', scaleResolutionDownBy: 2 },
    { maxBitrate: 1_500_000, rid: 'f' },
];
```

Un quart, la moitié, le tout : nous les appelons des couches. « Alice envoie sa vidéo une fois » était donc une légère simplification. Mais les deux petites coûtent moins de la moitié de la grande, et le total ne bouge pas, qu'il y ait trois ou trente personnes en face. L'application web demande ensuite `high` pour la grande image, et `low` pour les vignettes :

```mermaid
flowchart LR
    A["Caméra d'Alice"] -->|"f, entière"| S["SFU"]
    A -->|"h, moitié"| S
    A -->|"q, quart"| S
    S -->|"f"| B["Bob<br/>en grand"]
    S -->|"q"| C["Chloé<br/>en vignette"]
```

Voilà pour le « selective » de *selective forwarding unit*. C'est aussi là que les ennuis commencent.

### Changer de monture

Chloé clique sur la vignette d'Alice, et doit passer de `q` à `f`. Le SFU ne peut pas simplement échanger les paquets, pour deux raisons.

**L'image n'aurait aucun sens.** La plupart des images d'une vidéo décrivent seulement ce qui a changé depuis une précédente. Pour démarrer sur une nouvelle couche, il faut à Chloé une *image clé*, complète. Le SFU en demande donc une au navigateur d'Alice, et continue d'envoyer l'ancienne couche en attendant.

**Les numéros ne se suivraient pas.** Chaque couche numérote ses paquets de son côté. Si Chloé passe du numéro 1 000 au numéro 48 213, son navigateur en conclut qu'il a raté pas mal de choses. Le SFU réécrit donc les numéros, avec un décalage propre à chaque destinataire :

```go {file="internal/pkg/sfu/forward.go"}
func (d *downTrack) switchTo(l *layer, pkt *rtp.Packet, ext uint64) {
	d.cur, d.switchExt = l, ext
	if d.lastAt.IsZero() {
		return
	}
	elapsed := uint32(time.Since(d.lastAt).Seconds() * float64(d.clock))
	d.seqOff = d.lastSeq + 1 - pkt.SequenceNumber
	d.tsOff = d.lastTS + max(elapsed, 1) - pkt.Timestamp
}
```

Posons l'opération. Le dernier numéro envoyé à Chloé est 1 000, et l'image clé commence au 48 213 :

| | Calcul, sur 16 bits | Résultat |
| --- | --- | --- |
| décalage | 1 000 + 1 − 48 213 | 18 324 |
| premier paquet de l'image clé | 48 213 + 18 324 | 1 001 |
| paquet suivant | 48 214 + 18 324 | 1 002 |

La soustraction passe sous zéro, l'addition dépasse 65 535, et les deux s'annulent. C'est l'un des rares moments de l'informatique où le dépassement d'entier est de notre côté. Les horodatages ont droit au même traitement, et le navigateur de Chloé voit une seule vidéo, continue.

Voici l'endroit où tout se rejoint, pour chaque paquet et chaque destinataire, sans les verrous :

```go {file="internal/pkg/sfu/forward.go"}
if l != d.cur {
	if l.rid != d.want {
		return // pas la couche que veut ce destinataire
	}
	if !fresh || d.video && !isKeyframe(d.src.codec.MimeType, pkt.Payload) {
		l.keyframe() // en demande une, au plus toutes les 500 ms
		return
	}
	d.switchTo(l, pkt, ext)
} else if !fresh && ext < d.switchExt {
	return // d'avant le changement
}
out := &rtp.Packet{Header: pkt.Header, Payload: pkt.Payload, PaddingSize: pkt.PaddingSize}
out.SequenceNumber = pkt.SequenceNumber + d.seqOff
out.Timestamp = pkt.Timestamp + d.tsOff
```

`isKeyframe` lit les tout premiers octets du contenu. C'est le seul moment où le SFU jette un œil à la vidéo, et seulement pour savoir si une image complète commence là. Il ne se fera aucun avis sur votre bibliothèque.

## Là où ça pique

UDP perd des paquets, les retarde et les mélange. Les navigateurs, eux, changent d'avis. Chacun des points qui suivent a son test dans le dépôt.

**Une couche peut se taire sans prévenir.** Quand la connexion d'Alice faiblit, son navigateur met en pause les plus grandes couches. Il ne ferme pas les pistes, et il ne nous dit rien. Un destinataire abonné à `f` ne recevrait tout simplement plus rien, face à une Alice pétrifiée. Une couche muette depuis une seconde compte donc comme étant en pause, et le SFU déplace ses destinataires vers la plus proche qui émet. Ils n'y reviennent qu'une fois qu'elle émet de nouveau depuis deux secondes. Sinon, une connexion hésitante ferait monter et descendre tout le monde, comme un ascenseur avec un enfant devant les boutons.

**Redemander, mais pas toute la vie.** Quand un paquet manque, le SFU le redemande au navigateur, avec un message appelé NACK. Par défaut, Pion insiste toutes les 100 ms jusqu'à ce que le paquet arrive, ou que de plus récents le chassent de son journal. Sur une couche en pause, il n'en vient pas de plus récent. Le SFU redemanderait sans fin les mêmes paquets, et un navigateur déjà à court de débit le dépenserait à les renvoyer. Nous nous arrêtons à quatre :

```go {file="internal/pkg/sfu/media.go"}
webrtc.RegisterDefaultInterceptorsWithOptions(m, registry, webrtc.WithNackGeneratorOptions(
	nack.GeneratorMaxNacksPerPacket(maxNacksPerPacket), // 4
))
```

**Le paquet retrouvé restait à la porte.** WebRTC chiffre ses paquets, et refuse ceux qui sont trop vieux, pour que personne ne puisse les rejouer. Pour Pion, « trop vieux » veut dire 64 paquets de retard par défaut. Or une image clé en 720p en compte des dizaines à elle seule. Le SFU pouvait donc réclamer un paquet perdu, le recevoir, et le jeter parce qu'il était en retard. Puis le réclamer de nouveau, évidemment. Notre fenêtre est de 1 024 paquets :

```go {file="internal/pkg/sfu/media.go"}
s.SetSRTPReplayProtectionWindow(srtpReplayWindow) // 1024
```

**Une image clé peut être un fantôme.** Un paquet renvoyé peut être le début d'une vieille image clé, dont les autres paquets sont passés depuis longtemps. Changer de couche à ce moment-là donnerait à Chloé le début d'une image, et jamais la fin. C'est le rôle de `fresh` dans le code ci-dessus : nous ne changeons que sur un paquet plus récent que tous les précédents.

## Ce que fait Pion, et ce que nous faisons

| Pion | Nous |
| --- | --- |
| appliquer les offres, écrire les réponses | qui fait l'offre, et quand |
| ICE, chiffrement, UDP | quels ports il peut utiliser |
| lire et écrire RTP et RTCP | qui reçoit quoi, et avec quels numéros |
| redemander les paquets perdus | quand arrêter de les redemander |
| | salles, jetons, reconnexions, couches |

En somme, Pion s'occupe des protocoles, et nous des gens. Un appareil qui perd sa WebSocket, par exemple, garde sa place pendant dix secondes : les autres voient une image figée, et l'appel reprend à son retour. Dix secondes, c'est aussi à peu près ce qu'il faut pour trouver quel câble le chat a débranché.

## Ce que cela ne garantit pas

**Les appels ne sont pas chiffrés de bout en bout.** Le son et l'image sont chiffrés entre chaque navigateur et le SFU, pas d'un bout à l'autre. Le SFU *pourrait* donc voir ce qui passe par lui, y compris pour les discussions privées. Il ne le fait pas : il transfère des paquets, sans décoder le son ni l'image, sans les analyser et sans les garder. Il ne lit que ce qu'il faut pour transmettre : les en-têtes, le niveau sonore que le navigateur y inscrit, et les quelques octets qui annoncent une image complète. Vous n'êtes pas obligés de nous croire sur parole, puisque [le code est public](https://github.com/busypeopleapp/server/tree/next/internal/pkg/sfu). Mais c'est une propriété de ce code, pas du chiffrement : un serveur modifié pourrait faire autrement.

**Il ne mesure pas la connexion de Bob.** Le SFU évite les couches qu'Alice n'envoie plus. En revanche, si la connexion de Bob ne suit pas, il ne descend pas d'une couche de lui-même : il envoie celle que son application a demandée.

**Il copie, donc il envoie beaucoup.** Dans un appel à `n` personnes, jusqu'à `n × (n − 1)` vidéos en sortent. Les navigateurs ne font plus la multiplication, mais il faut bien que quelqu'un s'y colle.

**Un appel vit sur un seul SFU.** Si ce serveur s'arrête, ses appels s'arrêtent avec lui. La façon dont nous en choisissons un, et ce qui se passe quand il tombe, feront l'objet d'un autre article.

## À vous de jouer

Tout est dans [busypeopleapp/server](https://github.com/busypeopleapp/server). Les tests confrontent le SFU à de vrais clients Pion, qui publient, perdent des paquets et mettent des couches en pause. Avec Go installé :

```sh
git clone https://github.com/busypeopleapp/server.git && cd server
make prepare   # dépendances, code généré, hooks git
go test ./internal/pkg/sfu -v -run 'PausedLayer|LateRetransmission'
```

Ou lisez le code, dans l'ordre du paquet :

- [`media.go`](https://github.com/busypeopleapp/server/blob/next/internal/pkg/sfu/media.go) prépare Pion : codecs, paquets perdus, ports ;
- [`participant.go`](https://github.com/busypeopleapp/server/blob/next/internal/pkg/sfu/participant.go) négocie les deux connexions de chaque appareil ;
- [`forward.go`](https://github.com/busypeopleapp/server/blob/next/internal/pkg/sfu/forward.go) copie les paquets et change de couche ;
- [le protocole](https://github.com/busypeopleapp/server/blob/next/cmd/sfu/README.md) est documenté message par message, si l'envie vous prend d'écrire un client.

Puis rejoignez un appel et allumez votre caméra. Le serveur ne remarquera pas que vous avez rangé.
