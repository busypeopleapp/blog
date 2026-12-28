---
title: "41 000 lignes d'OpenAPI que personne n'écrit"
description: "Comment le serveur de BusyPeople construit son document OpenAPI à partir de ses routes Go, et ce que nous en générons."
date: 2026-12-20
mark: "personne"
cover: openapi
coverLabels: ["Nous écrivons ceci", "Le serveur en tire cela"]
coverCaption: "Chaque couleur suit une information, de la structure Go au YAML. En fond, le document entier : un trait par ligne, 41 535 traits."
tags: ["go", "openapi", "génération-de-code"]
---

L'API de BusyPeople compte 526 opérations. Son document OpenAPI fait 41 535 lignes, soit à peu près une trilogie, mais très ennuyeuse. Personne sur le projet n'y touche à la main, et nous tenons à ce que ça dure. Il est construit à partir du code Go qui répond aux requêtes.

Cet article commence par l'utilité d'OpenAPI, et par une vieille dispute sur qui doit l'écrire. Il suit ensuite une route, « créer un plan », de sa structure Go jusqu'à un formulaire validé dans le navigateur. Il s'arrête enfin sur les moments où YAML nous a rappelé qui commande. Les extraits viennent du dépôt, certains sont raccourcis.

## OpenAPI en deux minutes

[OpenAPI](https://www.openapis.org) est un format standard pour décrire une API HTTP dans un fichier YAML ou JSON : ses routes, ce que chacune accepte, ce qu'elle répond, et qui peut l'appeler. Vous le connaissez peut-être sous son ancien nom, Swagger. Voici une route, très simplifiée :

```yaml
paths:
  /plans:
    post:
      summary: Creates a plan
      requestBody:
        content:
          application/json:
            schema:
              type: object
              required: [name]
              properties:
                name:
                  type: string
                  maxLength: 256
      responses:
        "201":
          description: Created plan
```

On dirait de la documentation, et c'en est. Mais comme un programme peut aussi la lire, elle sert à bien plus :

- **Un contrat.** Le serveur et ses clients s'accordent sur les noms, les types et les limites. En cas de désaccord, on sait quel document ouvrir.
- **Une documentation.** Des outils comme Swagger UI transforment le fichier en pages à parcourir, avec un formulaire pour essayer chaque route.
- **Un terrain de jeu.** Importez-le dans Postman, et toutes les requêtes sont là, prêtes à partir.
- **Du code généré.** Clients, types et validation des formulaires sortent du fichier, dans la plupart des langages.
- **La synchronisation.** On change un champ, on régénère, et le compilateur dresse la liste des appels à corriger. Sans cela, ce sont vos utilisateurs qui la dressent.

Tout cela tient à une condition : que le document dise vrai. Quand il manque, on pose des questions. Quand il est faux, il y répond, avec beaucoup d'assurance.

## L'œuf, la poule et le YAML

Alors, qui l'écrit ? Deux écoles s'affrontent depuis longtemps.

**Le document d'abord.** On rédige le document OpenAPI, puis un outil génère le code : types, signatures des handlers, parfois des middlewares. Le contrat passe avant tout le reste, et c'est sain. Mais rédiger ce YAML à la main est lent et pénible, et le code généré est souvent de ceux qu'on refuserait en relecture, si seulement on en trouvait l'auteur.

**Le code d'abord.** On écrit le code, puis un outil le lit et en déduit le document. C'est agréable, puisqu'on n'écrit que du code. Mais l'outil doit deviner, et ce qu'il ne devine pas, il l'oublie : un statut d'erreur, une longueur maximale, un champ qui peut être nul. Le document a l'air bon, et il est incomplet. C'est le pire des cas, parce que personne ne s'en aperçoit avant de compter dessus.

| | Le document d'abord | Le code d'abord |
| --- | --- | --- |
| Nous écrivons | du YAML | du code |
| L'outil produit | du code | du YAML |
| Ce qu'on aime | un contrat explicite | rien à écrire deux fois |
| Ce qui fait souvent mal | un YAML fastidieux, un code maladroit | un document deviné, incomplet |

Nous avons bien regardé les deux écoles, et nous avons décidé, en toute modestie, de prendre le meilleur de chacune.

De la seconde, nous gardons le confort : nous n'écrivons que du Go, et le document en sort. De la première, nous gardons la rigueur : le contrat est écrit exprès. Les limites, les descriptions, les accès et les réponses possibles sont déclarés dans le code, à côté de ce qu'ils décrivent. L'outil ne devine pas, il lit. Et quand il tombe sur quelque chose qu'il ne sait pas décrire, il s'arrête et le dit.

```mermaid
flowchart LR
    S["Structure Go<br/>+ ses tags"] -->|à la compilation| D["décodeur de requête"]
    S -->|"à l'exécution"| O["document OpenAPI"]
    O --> G["client Go"] --> A["bureau et bp"]
    O --> TS["client TypeScript"] --> W["application web"]
    O --> Z["schémas Zod"] --> F["formulaires web"]
    O --> B["bp api, dans le terminal"]
```

## Tout part d'une structure

Voici l'entrée de `POST /plans`, réduite à trois champs :

```go
type PostInput struct {
	auth.AuthenticatedInstanceAdmin

	Name        string  `json:"name" validate:"required,min=1,max=256" description:"Plan name"`
	Users       *int32  `json:"users,omitzero" validate:"omitempty,min=0" description:"Maximum number of users (null = unlimited)"`
	Description *string `json:"description,omitzero" validate:"omitempty,max=2000" description:"Description of the plan, for instance admins (optional)"`
}
```

Cette structure dit quatre choses : la forme du corps de la requête, ses règles de validation, sa documentation, et qui a le droit d'appeler la route. Ce dernier point tient à `AuthenticatedInstanceAdmin`, la structure embarquée. Pas mal, pour trois champs qui ne demandaient rien à personne.

Le handler est une simple fonction qui reçoit cette structure, déjà décodée et vérifiée :

```go
func (r *Resources) HandlePost(ctx context.Context, in PostInput) (route.Response, error)
```

Et voici comment la route est enregistrée :

```go
rest.AddRoute(s, ResourceID, http.MethodPost, "", r.HandlePost,
	route.WithDecodeBody(),
	route.WithResponse(http.StatusCreated, &PlanOutput{},
		loc.GetD(route.SPECS_DOC_DOMAIN, "Created plan information")),
	route.WithResponse(http.StatusConflict, &resterrors.Error{},
		loc.GetD(route.SPECS_DOC_DOMAIN, "A plan with this name already exists")),
	route.WithSummary(loc.GetD(route.SPECS_DOC_DOMAIN, "Creates a plan")),
)
```

`AddRoute` est générique : elle déduit `PostInput` de la signature du handler. Impossible de documenter une entrée et d'en recevoir une autre, puisqu'il n'y en a qu'une. Nous nous connaissons : si c'était possible, nous l'aurions fait.

Les textes passent par `loc.GetD`, notre fonction gettext. La documentation de l'API est traduite comme le reste du produit, et `/specs` répond dans la langue de la requête. Oui, notre YAML parle français.

## Deux lecteurs pour une même structure

Deux programmes lisent cette structure, à deux moments différents.

### À la compilation : un décodeur

Un petit générateur nommé `inputs` est lancé par `go generate`. Il n'exécute jamais notre code : il analyse les sources avec `go/ast` et cherche les appels qui enregistrent des routes.

```go
ast.Inspect(file, func(n ast.Node) bool {
	call, ok := n.(*ast.CallExpr)
	if !ok {
		return true
	}
	fnName := routeFuncName(call) // AddRoute, AddNoOutputRoute
	if fnName == "" {
		return true
	}
	info := extractCallInfo(call, consts, funcs) // method, path, input type
	// ...
	routes = append(routes, info)
	return true
})
```

À partir de l'appel, il trouve le type d'entrée, puis ses champs, ses tags et ses structures embarquées. Il écrit ensuite du Go avec [jennifer](https://github.com/dave/jennifer), une bibliothèque qui construit du code source par des appels de fonctions, imports compris :

```go
jen.Id("s").Dot("RegisterInputParser").Call(
	jen.Lit(r.path),
	methodQual(r.method),
	jen.Func().Params(
		jen.Id("r").Op("*").Qual("net/http", "Request"),
		jen.Id("decodeBody").Bool(),
	).Params(jen.Any(), jen.Error()).Block(
		genParserBody(r)...,
	),
)
```

Pour notre route, le corps généré se résume à ceci :

```go
var input PostInput
if err := input.AuthenticatedInstanceAdmin.Check(r); err != nil {
	// 403
}
if err := json.NewDecoder(r.Body).Decode(&input); err != nil {
	// 400
}
if err := rest.Validator.Struct(&input); err != nil {
	// 422, avec les champs en cause
}
return input, nil
```

Les droits sont vérifiés avant la lecture du corps, et le handler ne voit jamais qu'une entrée valide :

```mermaid
sequenceDiagram
    participant C as Client
    participant D as Décodeur généré
    participant H as Handler
    C->>D: POST /plans
    D->>D: vérifie les droits
    D-->>C: 403
    D->>D: décode le JSON
    D-->>C: 400
    D->>D: valide
    D-->>C: 422
    D->>H: PostInput, typé et valide
    H-->>C: 201
```

Le générateur refuse aussi une entrée qui n'embarque aucun type d'authentification :

```text
route [POST /plans] input struct "PostInput" does not embed an auth type.
Every route must embed exactly one of: auth.MaybeAuthenticatedUser, ...
```

Une route publique doit donc le dire. Oublier le contrôle d'accès, c'est une erreur sur notre machine à 15 h, pas un coup de téléphone à 3 h du matin.

### À l'exécution : un document

De son côté, `AddRoute` a gardé les options de chaque route. Le serveur parcourt cette liste et construit le document. Cette partie utilise `reflect`, que nos propres règles demandent d'éviter dès qu'une solution typée existe. Ici, il s'agit de lire les tags de n'importe quelle structure : il n'y en a pas. Nous avons regardé nos règles, nos règles nous ont regardés, et chacun a repris sa route. Le coût reste faible, car le document est construit à la première requête sur `/specs`, puis gardé en cache pour chaque langue.

Le cœur du mécanisme est un `switch` récursif sur la nature de chaque champ :

```go
switch field.Kind() {
case reflect.String:
	openapi3SchemaString(schema, field)
case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64:
	openapi3SchemaInt(schema, field)
case reflect.Bool:
	schema.Type = []string{oapi3BooleanType}
case reflect.Pointer:
	schema, err = s.openapi3SchemaPointer(sc, field, tags) // nullable
case reflect.Slice:
	err = s.openapi3SchemaSlice(sc, schema, field)
// ... structs, maps, floats
case reflect.Chan, reflect.Func, reflect.Interface:
	return nil, false, "", fmt.Errorf("unsupported type %s", field.Type())
}
```

Un type que le générateur ne sait pas décrire est une erreur, pas un vague `object` et un haussement d'épaules. Si l'envie vous prend d'exposer un `chan` en HTTP, il vous arrêtera. C'est à ça que servent les amis.

Les tags de validation deviennent des contraintes du schéma :

| Tag Go | OpenAPI |
| --- | --- |
| `required` | présent dans `required` |
| `min=1,max=256` sur une chaîne | `minLength`, `maxLength` |
| `min=0` sur un nombre | `minimum` |
| `min=1` sur une slice | `minItems` |
| `oneof=updated name` | `enum` |
| `email` | `format: email` |

Et le résultat, pour notre entrée :

```yaml
plansPostInput:
    type: object
    properties:
        name:
            type: string
            maxLength: 256
            minLength: 1
            description: Plan name
        users:
            type: integer
            maximum: 2147483647
            minimum: 0
            format: int32
            description: Maximum number of users (null = unlimited)
            nullable: true
```

Personne n'a écrit `maximum: 2147483647`. Il vient de la taille du `int32` :

```go
minVal := float64(int(-1) << (field.Type().Bits() - 1))
maxVal := float64(int(1)<<(field.Type().Bits()-1) - 1)
schema.Minimum = &minVal
schema.Maximum = &maxVal
```

## Les trois états d'un PATCH

Dans un `PATCH`, un champ peut être absent (on n'y touche pas), valoir `null` (on l'efface) ou porter une valeur (on le change). Un pointeur Go ne connaît que deux états. Nous avons donc un type pour cela :

```go
type Patch[T any] struct {
	Set   bool
	Value *T
}

func (p *Patch[T]) UnmarshalJSON(data []byte) error {
	p.Set = true
	if bytes.Equal(bytes.TrimSpace(data), []byte("null")) {
		p.Value = nil
		return nil
	}
	var v T
	if err := json.Unmarshal(data, &v); err != nil {
		return err
	}
	p.Value = &v
	return nil
}
```

Cela fonctionne parce que `encoding/json` n'appelle `UnmarshalJSON` que si la clé est présente. Une entrée se lit alors naturellement :

```go
DueDate types.Patch[time.Time] `json:"due_date,omitzero" description:"New due date; null removes it"`
```

Livré à lui-même, le générateur montrerait notre plomberie aux invités : un objet avec `Set` et `Value`. Il reconnaît donc `Patch[T]`, et décrit `T` en le rendant nullable. Les clients de l'API voient une date facultative et nullable, et n'entendent jamais parler de `Patch`.

## Construire le document sans serveur

À première vue, obtenir le document oblige à démarrer le serveur, donc à avoir sous la main PostgreSQL, un cache et un broker de messages. Ça fait beaucoup de meubles à déplacer pour un fichier YAML.

Notre serveur est assemblé avec [fx](https://github.com/uber-go/fx), qui sépare la construction de l'application de son démarrage. Les routes sont enregistrées pendant la construction. Les connexions sont ouvertes au démarrage. La commande `specs` ne fait donc que la première moitié :

```mermaid
flowchart LR
    subgraph New["fx.New: Construction"]
        A["réglages, services"] --> R["526 opérations enregistrées"]
    end
    R -->|"specs s'arrête ici"| Y["document écrit"]
    R -.-> P
    subgraph Start["Start: Connexion"]
        P["PostgreSQL"] --- K["cache"] --- M["broker"]
    end
```

```go
var server *rest.Server
fxApp := fx.New(append(app.Server(false), fx.Populate(&server))...)
if err := fxApp.Err(); err != nil {
	return fmt.Errorf("failed to build the routes: %w", err)
}
doc, err := server.OpenAPISpecs(i18n.DefaultLocale, version, "https://busypeople.example")
```

`Start` n'est jamais appelé, donc rien ne se connecte à quoi que ce soit. On tourne la clé à moitié : le tableau de bord s'allume, le moteur reste éteint. La commande vide aussi l'environnement au départ et y met quelques valeurs fictives, pour que le document ne dépende pas de la machine qui l'écrit.

## Vérifier qu'il dit vrai

La plus grande partie de notre code généré n'est jamais commitée. Ce document fait exception, avec le client Go qui en est tiré, parce que `go get` n'exécute aucun générateur.

Un fichier généré et commité rassit comme du pain, l'odeur en moins pour prévenir. `make lint` l'écrit donc à nouveau et compare :

```text
>> The Go client of pkg/api is out of date: run make api-client and commit it
```

Si une route change sans régénération, la pull request échoue. L'effet secondaire est agréable : chaque changement de l'API apparaît dans la revue sous la forme d'un diff du YAML.

## Ce que nous en tirons

- **Un client Go**, généré par [oapi-codegen](https://github.com/oapi-codegen/oapi-codegen). Nos applications de bureau et en ligne de commande s'en servent.
- **Un client TypeScript** pour l'application web, généré par OpenAPI Generator.
- **Des schémas Zod**, générés par [Hey API](https://heyapi.dev/), dont partent nos formulaires.
- **L'édition dans le terminal.** `bp`, notre application en ligne de commande, embarque le document.

Le client Go tient en cinq lignes de configuration :

```yaml
# configs/oapi-codegen.yaml
package: api
generate:
  client: true
  models: true
output: pkg/api/client.gen.go
```

Dans le terminal, `bp api` transforme un schéma en modèle commenté. La commande peut l'ouvrir dans votre éditeur, puis vérifier ce que vous avez saisi avant de l'envoyer :

```text
$ bp api describe POST /plans
# POST /plans

- **Access:** instance admins

{
  // Plan name. string, at least 1 character, at most 256 characters, required
  "name": "",

  // Maximum number of users (null = unlimited). integer (int32), or null,
  // from 0, up to 2147483647
  // "users": 0,
  ...
}
```

Les schémas Zod bouclent la boucle. Voici ce que l'application web reçoit pour notre route :

```ts
export const zPlansPostInput = z.object({
    name: z.string().min(1).max(256),
    users: z.int().gte(0).lte(2147483647).nullish(),
    description: z.string().max(2000).nullish(),
    // ...
});
```

Le `max=256` écrit une seule fois dans un tag Go a fait une belle carrière : il est maintenant appliqué par le serveur, affiché dans la documentation, et vérifié dans le navigateur avant l'envoi de la requête.

## Les détails qui piquent

Jusqu'ici, tout est élégant. Voici maintenant ce qu'on raconte plutôt autour d'une bière.

**`off` n'est pas toujours une chaîne.** YAML 1.1 lit un `off` sans guillemets comme `false`. Notre encodeur suit YAML 1.2 et le laisse tel quel, mais certains générateurs de clients le lisent encore à l'ancienne. Une énumération contenant la valeur `off` deviendrait une énumération contenant `false`. Nous avons une énumération contenant `off`. Évidemment. Nous mettons donc nous-mêmes des guillemets à toutes les valeurs ambiguës : `yes`, `no`, `on`, `off`, `~` et leurs variantes.

```go
node := &yaml.Node{Kind: yaml.ScalarNode, Value: val, Tag: "!!str"}
if openapi3YAML11Ambiguous(val) {
	node.Style = yaml.DoubleQuotedStyle
}
```

**Les entiers de 64 bits ne tiennent pas dans JavaScript.** Le plus grand `int64` sort même arrondi dans notre propre document : `9223372036854776000`. C'est 193 de trop, mais qui compte ? Pas JavaScript. Avant de générer les schémas Zod, l'application web retire le format `int64` et les bornes que JavaScript ne sait pas représenter :

```ts
if (object.format === 'int64' || object.format === 'uint64') {
    delete object.format;
}
if (typeof object.maximum === 'number' && object.maximum >= Number.MAX_SAFE_INTEGER) {
    delete object.maximum;
}
```

**Les répétitions s'accumulent.** Des centaines de routes partagent les mêmes erreurs et les mêmes paramètres. Une passe sur le document terminé repère ceux qui se répètent. Pour les paramètres, la signature est tout simplement le YAML produit :

```go
def, err := param.Render()
if err != nil {
	continue
}
sig := string(def)
counts[sig]++
```

Tout ce qui apparaît deux fois part dans `components`, et il faut alors lui trouver un nom. Un nom tiré de la description se lit bien quand elle est courte. Quand c'est une phrase entière, on obtient `error426AppUpdateRequiredTheAppIsOlderThanTheInstanceSMinimumVersionOfIt...`. Ce n'est plus un nom, c'est un appel à l'aide. Celui-là, nous ne l'avons pas encore corrigé.

## Ce que cela ne garantit pas

Les entrées sont sûres par construction : la même structure est documentée et décodée. Les sorties, non. Un handler renvoie une `route.Response` dont le corps est de type `any`, et rien ne vérifie que c'est bien le type annoncé par `WithResponse`. De même, un handler peut renvoyer un code d'erreur que la route n'a jamais déclaré. Le compilateur n'en saura rien, et le document non plus. Si un jour notre documentation vous raconte des histoires, vous saurez où chercher.

L'application web garde aussi sa propre copie du document, mise à jour à la main quand l'API change. La vérification des types trouve alors les appels cassés, mais seulement une fois que quelqu'un a pensé à la mettre à jour. Et « quelqu'un », comme dans toutes les équipes, est quelqu'un de très occupé.

## À vous de jouer

Tout ce qui est décrit ici est open source, dans [busypeopleapp/server](https://github.com/busypeopleapp/server). Avec Go installé, vous pouvez écrire le document vous-même :

```sh
git clone https://github.com/busypeopleapp/server.git && cd server
make prepare                              # dépendances, code généré, hooks git
go run ./cmd/specs -o /tmp/openapi.yaml   # aucune base de données
```

Voilà 41 535 lignes en une commande. Prenez votre après-midi, nous ne dirons rien. Ou lisez le code :

- [`internal/pkg/rest/openapi3.go`](https://github.com/busypeopleapp/server/blob/main/internal/pkg/rest/openapi3.go) construit le document ;
- [`cmd/inputs`](https://github.com/busypeopleapp/server/tree/main/cmd/inputs) génère les décodeurs ;
- [`cmd/specs`](https://github.com/busypeopleapp/server/tree/main/cmd/specs) écrit le document sans démarrer le serveur ;
- [`pkg/api`](https://github.com/busypeopleapp/server/tree/main/pkg/api) contient le document et le client Go.
