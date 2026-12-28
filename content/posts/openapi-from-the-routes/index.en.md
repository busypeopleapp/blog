---
title: "41,000 lines of OpenAPI that nobody writes"
description: "How the BusyPeople server builds its OpenAPI document from its Go routes, and what we generate from it."
date: 2026-12-20
mark: "nobody"
cover: openapi
coverLabels: ["We write this", "The server turns it into this"]
coverCaption: "Each colour follows one piece of information, from the Go struct to the YAML. Behind, the whole document: one stroke per line, 41,535 strokes."
tags: ["go", "openapi", "code-generation"]
---

The BusyPeople API has 526 operations. Its OpenAPI document is 41,535 lines long, about the length of a very dull trilogy. Nobody on the project edits them by hand, and we'd like to keep it that way. It is built from the Go code that serves the requests.

This article starts with what OpenAPI is for, and an old argument about who should write it. Then it follows one route, "create a plan", from its Go struct to a validated form in the browser, and covers the parts where YAML reminded us who's boss. Snippets are taken from the repository, some of them shortened.

## OpenAPI in two minutes

[OpenAPI](https://www.openapis.org) is a standard way to describe an HTTP API in a YAML or JSON file: its routes, what each one accepts, what it answers, and who may call it. You may know it under its former name, Swagger. Here is one route, much simplified:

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

It looks like documentation, and it is. But since a program can read it too, it does much more:

- **A contract.** The server and its clients agree on names, types and limits. When they disagree, we know which document to open.
- **Documentation.** Tools such as Swagger UI turn the file into pages to browse, with a form to try each route.
- **Something to play with.** Import it into Postman, and every request is there, ready to send.
- **Generated code.** Clients, types and form validation come out of the file, in most languages.
- **Synchronization.** Change a field, generate again, and the compiler lists the calls to fix. Without it, your users make that list for you.

All of this holds on one condition: the document has to be true. A missing document makes people ask questions. A wrong one answers them, with great confidence.

## The chicken, the egg and the YAML

So who writes it? Teams have long been split into two camps.

**Spec first.** We write the OpenAPI document, then a tool generates the code: types, handler signatures, sometimes middleware. The contract comes before everything else, which is healthy. But writing that YAML by hand is slow and painful, and the generated code is often the kind you'd reject in a review, if only you could find its author.

**Code first.** We write the code, then a tool reads it and works out the document. It's pleasant, because we only write code. But the tool has to guess, and what it can't guess, it leaves out: an error status, a length limit, a field that can be null. The document looks fine, and it is incomplete. That's the worst kind, because nobody notices until they rely on it.

| | Spec first | Code first |
| --- | --- | --- |
| We write | YAML | code |
| The tool produces | code | YAML |
| What we like | an explicit contract | nothing to write twice |
| What often hurts | tedious YAML, awkward code | a guessed, incomplete document |

We looked at both camps and decided, with all due modesty, to have the best of each.

From code first, we keep the comfort: we only write Go, and the document comes out of it. From spec first, we keep the rigour: the contract is written down on purpose. Limits, descriptions, access and possible answers are declared in the code, next to what they describe. The tool doesn't guess, it reads. When it meets something it can't describe, it stops and says so.

```mermaid
flowchart LR
    S["Go struct<br/>+ struct tags"] -->|at build time| D["request decoder"]
    S -->|"at run time"| O["OpenAPI document"]
    O --> G["Go client"] --> A["desktop and bp"]
    O --> TS["TypeScript client"] --> W["web app"]
    O --> Z["Zod schemas"] --> F["web forms"]
    O --> B["bp api, in the terminal"]
```

## It starts with a struct

Here is the input of `POST /plans`, shortened to three fields:

```go
type PostInput struct {
	auth.AuthenticatedInstanceAdmin

	Name        string  `json:"name" validate:"required,min=1,max=256" description:"Plan name"`
	Users       *int32  `json:"users,omitzero" validate:"omitempty,min=0" description:"Maximum number of users (null = unlimited)"`
	Description *string `json:"description,omitzero" validate:"omitempty,max=2000" description:"Description of the plan, for instance admins (optional)"`
}
```

The struct says four things: the shape of the body, its validation rules, its documentation, and who may call the route. The last one is the embedded `AuthenticatedInstanceAdmin`. Not bad for something that started its career as three fields.

The handler is a plain function that receives this struct, already decoded and checked:

```go
func (r *Resources) HandlePost(ctx context.Context, in PostInput) (route.Response, error)
```

And this is how the route is registered:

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

`AddRoute` is generic: it infers `PostInput` from the handler's signature. We can't document one input and receive another, because there is only one. We know ourselves: given the chance, we would have.

The texts go through `loc.GetD`, our gettext function. The API documentation is translated like the rest of the product, and `/specs` answers in the language of the request. Yes, our YAML speaks French.

## Two readers for the same struct

Two programs read that struct, at two different times.

### At build time: a decoder

A small generator called `inputs` runs through `go generate`. It never executes our code: it parses the source with `go/ast` and looks for the calls that register routes.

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

From the call, it finds the input type, then its fields, tags and embedded structs. Then it writes Go with [jennifer](https://github.com/dave/jennifer), a library that builds source code through function calls, imports included:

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

For our route, the generated body comes down to this:

```go
var input PostInput
if err := input.AuthenticatedInstanceAdmin.Check(r); err != nil {
	// 403
}
if err := json.NewDecoder(r.Body).Decode(&input); err != nil {
	// 400
}
if err := rest.Validator.Struct(&input); err != nil {
	// 422, with the fields at fault
}
return input, nil
```

Access is checked before the body is read, and the handler only ever sees a valid input:

```mermaid
sequenceDiagram
    participant C as Client
    participant D as Generated decoder
    participant H as Handler
    C->>D: POST /plans
    D->>D: check access
    D-->>C: 403
    D->>D: decode JSON
    D-->>C: 400
    D->>D: validate
    D-->>C: 422
    D->>H: PostInput, typed and valid
    H-->>C: 201
```

The generator also refuses to run on an input that embeds no authentication type:

```text
route [POST /plans] input struct "PostInput" does not embed an auth type.
Every route must embed exactly one of: auth.MaybeAuthenticatedUser, ...
```

A public route has to say so. Forgetting access control is an error on our machine at 3 p.m., not a phone call at 3 a.m.

### At run time: a document

Meanwhile, `AddRoute` has kept the options of every route. The server walks that list and builds the document. This part uses `reflect`, which our own rules tell us to avoid whenever a typed alternative exists. Here we want to read the tags of any struct, so there isn't one. We looked at our rules, our rules looked at us, and we moved on. The cost stays low: the document is built on the first request to `/specs`, then cached for each language.

The heart of it is a recursive `switch` on the kind of each field:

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

A type the generator can't describe is an error, not a vague `object` and a shrug. If you ever feel like exposing a `chan` over HTTP, it will stop you. That's what friends are for.

Validation tags become schema constraints:

| Go tag | OpenAPI |
| --- | --- |
| `required` | listed in `required` |
| `min=1,max=256` on a string | `minLength`, `maxLength` |
| `min=0` on a number | `minimum` |
| `min=1` on a slice | `minItems` |
| `oneof=updated name` | `enum` |
| `email` | `format: email` |

And the result, for our input:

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

Nobody wrote `maximum: 2147483647`. It comes from the size of the `int32`:

```go
minVal := float64(int(-1) << (field.Type().Bits() - 1))
maxVal := float64(int(1)<<(field.Type().Bits()-1) - 1)
schema.Minimum = &minVal
schema.Maximum = &maxVal
```

## The three states of a PATCH

In a `PATCH`, a field can be absent (don't touch it), `null` (clear it) or have a value (change it). A Go pointer only knows two states. So we have a type for that:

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

It works because `encoding/json` only calls `UnmarshalJSON` when the key is present. An input then reads naturally:

```go
DueDate types.Patch[time.Time] `json:"due_date,omitzero" description:"New due date; null removes it"`
```

Left alone, the generator would show our plumbing to the guests: an object with `Set` and `Value`. It recognizes `Patch[T]` instead, and describes `T` made nullable. API clients see an optional, nullable date, and never hear about `Patch`.

## Building the document without a server

At first glance, getting the document means starting the server, so having PostgreSQL, a cache and a message broker at hand. That is a lot of furniture to move for a YAML file.

Our server is assembled with [fx](https://github.com/uber-go/fx), which separates building the application from starting it. Routes are registered while it is being built. Connections are opened when it starts. So the `specs` command does the first half only:

```mermaid
flowchart LR
    subgraph New["fx.New: Build"]
        A["settings, services"] --> R["526 operations registered"]
    end
    R -->|"specs stops here"| Y["document written"]
    R -.-> P
    subgraph Start["Start: Connect"]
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

`Start` is never called, so nothing connects to anything. We turn the key halfway: the dashboard lights up, the engine stays off. The command also clears the environment first and sets a few placeholder values, so that the document doesn't depend on the machine that writes it.

## Keeping it honest

Most of our generated code is never committed. This document is an exception, along with the Go client made from it, because `go get` doesn't run generators.

A committed generated file goes stale like bread, only without the smell to warn you. So `make lint` writes it again and compares:

```text
>> The Go client of pkg/api is out of date: run make api-client and commit it
```

Change a route without regenerating, and the pull request fails. There is a pleasant side effect: every change to the API shows up in the review as a diff of the YAML.

## What comes out of it

- **A Go client**, made with [oapi-codegen](https://github.com/oapi-codegen/oapi-codegen). Our desktop and command line apps use it.
- **A TypeScript client** for the web app, made with OpenAPI Generator.
- **Zod schemas**, made with [Hey API](https://heyapi.dev/), which our forms start from.
- **Editing in the terminal.** `bp`, our command line app, embeds the document.

The Go client takes five lines of configuration:

```yaml
# configs/oapi-codegen.yaml
package: api
generate:
  client: true
  models: true
output: pkg/api/client.gen.go
```

In the terminal, `bp api` turns a schema into a commented template. It can open it in your editor, then check what you typed before sending it:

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

The Zod schemas close the loop. This is what the web app gets for our route:

```ts
export const zPlansPostInput = z.object({
    name: z.string().min(1).max(256),
    users: z.int().gte(0).lte(2147483647).nullish(),
    description: z.string().max(2000).nullish(),
    // ...
});
```

The `max=256` typed once in a Go tag has had a fine career: it is now enforced by the server, shown in the documentation, and checked in the browser before the request leaves.

## The details that bite

So far, so elegant. Now for the part we usually tell over a beer.

**`off` is not always a string.** YAML 1.1 reads a bare `off` as `false`. Our encoder follows YAML 1.2 and leaves it unquoted, but some client generators still read it the old way. An enum with the value `off` would become an enum with the value `false`. We have an enum with the value `off`. Of course we do. So we quote every ambiguous value ourselves: `yes`, `no`, `on`, `off`, `~` and their variants.

```go
node := &yaml.Node{Kind: yaml.ScalarNode, Value: val, Tag: "!!str"}
if openapi3YAML11Ambiguous(val) {
	node.Style = yaml.DoubleQuotedStyle
}
```

**64-bit integers don't fit in JavaScript.** The largest `int64` even comes out rounded in our own document, as `9223372036854776000`. That's 193 too many, but who's counting? Not JavaScript. Before generating the Zod schemas, the web app removes the `int64` format and the bounds JavaScript can't represent:

```ts
if (object.format === 'int64' || object.format === 'uint64') {
    delete object.format;
}
if (typeof object.maximum === 'number' && object.maximum >= Number.MAX_SAFE_INTEGER) {
    delete object.maximum;
}
```

**Repetition adds up.** Hundreds of routes share the same errors and the same parameters. A pass over the finished document finds the repeated ones. For parameters, the signature is simply the rendered YAML:

```go
def, err := param.Render()
if err != nil {
	continue
}
sig := string(def)
counts[sig]++
```

Whatever appears twice moves to `components`, and then it needs a name. A name made from the description is readable when the description is short. When it's a full sentence, you get `error426AppUpdateRequiredTheAppIsOlderThanTheInstanceSMinimumVersionOfIt...`. It isn't a name any more, it's a cry for help. We haven't fixed that one yet.

## What it doesn't guarantee

Inputs are safe by construction: the same struct is documented and decoded. Outputs are not. A handler returns a `route.Response` whose body is of type `any`, and nothing checks that it is the type announced by `WithResponse`. In the same way, a handler can return an error status that the route never declared. The compiler won't notice, and neither will the document. You now know where to look if our documentation ever fibs.

The web app also keeps its own copy of the document, refreshed by hand when the API changes. Type checking then finds the calls that broke, but only once someone has remembered to refresh it. "Someone", as in every team, is a very busy person.

## Try it

Everything here is open source, in [busypeopleapp/server](https://github.com/busypeopleapp/server). With Go installed, you can write the document yourself:

```sh
git clone https://github.com/busypeopleapp/server.git && cd server
make prepare                              # dependencies, generated code, git hooks
go run ./cmd/specs -o /tmp/openapi.yaml   # no database needed
```

That's 41,535 lines in one command. Take the rest of the day off, we won't tell. Or read the code:

- [`internal/pkg/rest/openapi3.go`](https://github.com/busypeopleapp/server/blob/main/internal/pkg/rest/openapi3.go) builds the document;
- [`cmd/inputs`](https://github.com/busypeopleapp/server/tree/main/cmd/inputs) generates the decoders;
- [`cmd/specs`](https://github.com/busypeopleapp/server/tree/main/cmd/specs) writes the document without starting the server;
- [`pkg/api`](https://github.com/busypeopleapp/server/tree/main/pkg/api) holds the document and the Go client.
