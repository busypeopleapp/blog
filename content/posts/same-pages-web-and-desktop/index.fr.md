---
title: "Les mêmes pages React pour deux applications"
description: "Comment les mêmes pages de BusyPeople tournent dans un onglet et dans l'application de bureau, sans savoir où elles sont."
date: 2026-12-24
mark: "deux applications"
cover: samepages
coverLabels: ["Dans le navigateur", "Dans l’application de bureau"]
coverPage: ["Notes de version", "Copier le lien"]
coverCaption: "La même page, deux fois. Seul le code sous chaque fenêtre diffère : il répond à la question « quelle est l'adresse de cette page ? », qui se complique quand il n'y a plus de barre d'adresse."
tags: ["react", "typescript", "wails"]
---

BusyPeople existe dans le navigateur et en application de bureau, pour macOS, Windows et Linux. On y trouve les mêmes discussions, les mêmes documents et les mêmes réglages, car les deux font tourner le même code React. Voici le compte au 24 décembre 2026, sans les tests ni les stories :

| Code | Lignes |
| --- | --- |
| Pages communes (`packages/app`) | 98 621 |
| Composants et hooks communs (`packages/ui`) | 81 544 |
| Rien que pour le navigateur (`apps/web`) | 382 |
| Rien que pour la fenêtre du bureau (`frontend/src`) | 3 613 |

Le navigateur se contente de 382 lignes à lui. Le bureau en demande presque dix fois plus : une partie pour se connecter et lister les espaces de travail, une bonne partie pour se faire passer pour un navigateur.

Cet article suit un petit bouton, « Copier le lien », dans les deux applications. Il visite ensuite les endroits où l'imposture devient plus délicate. Les extraits viennent des dépôts, certains sont raccourcis.

## Deux portes d'entrée

Les pages vivent dans un paquet npm, `@busypeople/app`. Il exporte un composant, `AppRoot`, qui contient tout : les providers, les routes, les pages. Une application, c'est ce qui l'affiche.

```mermaid
flowchart TB
    W["apps/web"] -->|"plateforme web"| R["AppRoot"]
    D["interface du bureau"] -->|"plateforme bureau<br/>+ transport"| R
    R --> P["pages, mises en page, routes"]
    P --> U["composants et hooks"]
```

Voici la porte du navigateur :

```tsx {file="web/apps/web/src/main.tsx"}
createRoot(document.getElementById('root')!).render(
    <AppRoot
        logger={logger}
        platform={webPlatform()}
        serverURL={webConfig().apiURL}
        // ...
    />,
);
```

Et celle du bureau :

```tsx {file="desktop/frontend/src/workspace/view.tsx"}
<AppRoot
    logger={log}
    platform={platform}
    serverURL={workspace.api}
    // Its stored keys apart from the other workspaces' (one origin).
    storageScope={workspace.id}
    transport={transport}
/>
```

C'est [Wails](https://v3.wails.io) qui ouvre cette fenêtre et la relie à du code Go. Nous l'avons choisi parce que Go est notre langage principal, que le projet est stable et que sa communauté est active.

Trois props font la différence : `platform`, `transport` et `storageScope`. Prenons-les dans l'ordre d'entrée en scène.

## Le bouton qui ne savait pas où il était

Dans les documents, « Copier le lien » met l'adresse d'une page dans le presse-papiers. Dans un navigateur, c'est une ligne que tout le monde a déjà écrite : `window.location.origin`, suivi du chemin.

Dans l'application de bureau, `window.location` est l'adresse de l'application elle-même, quelque chose comme `wails://localhost`. C'est une adresse parfaitement valide. Elle a juste le défaut d'envoyer chacun de vos collègues sur son propre ordinateur.

La page ne regarde donc pas l'adresse. Elle demande :

```tsx {file="web/packages/app/src/pages/workspace/docs/actions.tsx"}
const { pageURL } = usePlatform();
// ...
const url = pageURL(itemPath(item));
navigator.clipboard.writeText(url).then(
    () => toast.success(__('Link copied.')),
    () => toast.error(__('The link could not be copied.')),
);
```

`usePlatform` lit un contexte React, et l'objet qu'il contient suit une interface toute simple. En voici une partie :

```ts {file="web/packages/app/src/platform/context.ts"}
export interface IPlatform {
    host: AppHost; // l'espace de travail ouvert
    kind: 'desktop' | 'web';
    notify: (notification: IPlatformNotification) => void;
    openCall?: (call: IPlatformCall) => void;
    openExternal: (url: string) => void;
    pageURL: (path: string) => string;
    routing: IPlatformRouting;
    setBadge: (count: number) => void;
    // ...
}
```

Le navigateur répond avec sa barre d'adresse. Le bureau répond avec ce qu'il sait de l'espace de travail :

```ts
// web
pageURL: (path) => `${window.location.origin}${path}`,

// desktop
pageURL: (p) => `${workspaceOrigin(ws.slug, ws.appDomain, page)}${p}`,
```

Les autres membres suivent le même principe :

| La page demande | Le navigateur | L'application de bureau |
| --- | --- | --- |
| `openExternal` | y envoie cet onglet | ouvre le navigateur du système |
| `notify` | `new Notification()` | demande à Go une notification du système |
| `setBadge` | `navigator.setAppBadge()` | compte sur la liste des espaces et l'icône de l'application |
| `reload` | `window.location.reload()` | pareil : une petite victoire |
| `openCall` | absent : l'appel se passe dans la page | ouvre la fenêtre d'appel |

Sans plateforme, le hook lève une erreur. Une valeur par défaut aurait été plus aimable, mais aucune ne peut deviner quel espace de travail est ouvert.

```ts {file="web/packages/app/src/platform/use.ts"}
if (!platform) {
    throw new Error('usePlatform must be used in a PlatformProvider');
}
```

## Un routeur sans barre d'adresse

Question suivante : où est l'utilisateur ? Dans un navigateur, l'adresse le dit, et le bouton « Précédent » fait le reste. Dans l'application de bureau, il n'y a pas d'adresse à montrer, et la position est gardée en mémoire. React Router a un routeur pour chaque cas, et c'est la plateforme qui choisit :

```ts
// web
createRouter: (routes) => (router = createBrowserRouter(routes)),

// desktop
createRouter: (routes) => {
    const made = createMemoryRouter(routes, { initialEntries: [path] });
    made.subscribe(({ location }) => {
        goTo(`${location.pathname}${location.search}${location.hash}`);
    });
    router = made;
    return made;
},
```

Pourquoi suivre chaque déplacement avec `subscribe` ? Parce que l'application crée un nouveau routeur chaque fois que son jeu de routes change, par exemple à la connexion ou à la déconnexion. Dans un navigateur, le nouveau lit la barre d'adresse et reprend le travail. En mémoire, l'ancien s'en va avec tout ce qu'il savait. Le bureau note donc la position au fur et à mesure, comme tous ceux qui ont un jour perdu un onglet.

Il retient aussi une page par espace de travail. Passez de l'un à l'autre, revenez, et vous retrouvez la page que vous aviez quittée :

```ts {file="desktop/frontend/src/workspace/last-page.ts"}
const pages = new Map<string, string>();

export function lastPage(workspace: string): string {
    return pages.get(workspace) ?? '/';
}
```

C'est une `Map` : quitter l'application efface tout. Certains appellent ça repartir du bon pied.

## Un autre chemin vers le serveur

La plateforme s'occupe de ce que voient les pages. Le second objet, le transport, s'occupe de la façon dont elles joignent le serveur. Tous ses membres sont facultatifs, et la version du navigateur est notre implémentation préférée de tout le dépôt :

```tsx {file="web/packages/app/src/app-root.tsx"}
/** The browser's own requests and sockets. */
const BROWSER_TRANSPORT: ITransport = {};
```

Un membre absent veut dire « fais comme un navigateur ». Le bureau en remplit sept :

```ts {file="desktop/frontend/src/workspace/transport.ts"}
return {
    adapter: desktopAdapter(ws),
    authInBrowser: true,
    callVision: desktopVision,
    createSocket: desktopSocket(ws),
    reportsIdle: true,
    secrets: desktopSecrets,
    session: desktopSession(ws),
};
```

Le plus important est `adapter`. Notre client HTTP est axios, et axios permet de remplacer la partie qui envoie la requête. Celle du bureau la confie à Go, qui appelle l'API :

```mermaid
sequenceDiagram
    participant P as Page + adaptateur
    participant G as Go
    participant S as API
    P->>G: shell.Request
    G->>S: HTTP + session
    S-->>G: réponse
    G-->>P: statut, corps
    P->>P: réponse axios
```

La page ne détient jamais le jeton de session, mais c'est une histoire pour un autre article.

Le contrat de l'adaptateur contient une ligne facile à manquer : il doit respecter le `signal` de la requête, et échouer exactement comme axios. Les pages décident de ce qu'elles affichent d'après l'erreur qu'elles attrapent. Un adaptateur qui lèverait ses propres erreurs marcherait à merveille, jusqu'au premier problème. Le nôtre fabrique donc la vraie :

```ts
throw new AxiosError(
    `Request failed with status code ${res.status}`,
    res.status >= 500
        ? AxiosError.ERR_BAD_RESPONSE
        : AxiosError.ERR_BAD_REQUEST,
    config,
    null,
    response,
);
```

`authInBrowser` est tout le contraire, un simple drapeau. Les passkeys et les clés de sécurité sont liées à l'adresse du site, et la page du bureau n'y est pas. Les pages vous envoient donc dans le navigateur du système pour en ajouter une. Ce drapeau est annoncé par la plateforme, jamais détecté : une webview peut très bien avoir l'API des passkeys et échouer à s'en servir. Avoir le permis n'a jamais prouvé qu'on savait se garer.

## Plusieurs applications dans une page

Un onglet affiche un espace de travail, sur son sous-domaine, avec son `localStorage`. La fenêtre du bureau en affiche un et garde les autres en vie derrière lui, pour leurs notifications, leurs messages non lus et leurs appels entrants. Tous partagent une seule page, donc une seule origine et un seul `localStorage`.

C'est le rôle de notre troisième prop, `storageScope`. Les clés enregistrées par chaque espace sont préfixées par son identifiant. Les préférences de l'appareil, comme le thème ou la langue, restent communes.

Les espaces en arrière-plan n'ont besoin d'aucune page. Le paquet exporte donc un second composant, `WorkspaceRoot` : les mêmes providers, autour de ce qu'on lui donne.

```tsx {file="desktop/frontend/src/workspace/background.tsx"}
<div className={cn('hidden')}>
    <WorkspaceRoot
        platform={platform}
        serverURL={workspace.api}
        setsTimeZone={false}
        storageScope={workspace.id}
        transport={transport}
        // ...
    >
        <Watch platform={platform} />
    </WorkspaceRoot>
</div>
```

`setsTimeZone={false}` est là parce que notre bibliothèque de dates garde un seul fuseau horaire pour toute la page. Plusieurs espaces ne peuvent pas régler chacun le leur, alors seul celui qu'on voit décide. Les autres vivent à son heure, comme des collègues en déplacement.

Cela change notre façon d'écrire le code commun. Dans un onglet, une variable en haut d'un module appartient, en pratique, à un seul espace de travail. Ici, elle appartient à tous en même temps. [Notre guide de contribution en a fait une règle](https://github.com/busypeopleapp/web/blob/next/skills/project-layout/SKILL.md) : ne jamais garder ce qui concerne un espace dans l'état d'un module.

La fenêtre d'appel utilise le même composant, dans une fenêtre à elle, autour de celui qui affiche les appels. Sa plateforme n'a pas d'`openCall` : l'appel se passe sur place. Sinon, la fenêtre d'appel ouvrirait une fenêtre d'appel, et nous serions encore en train de les fermer.

## Quand la webview dit non

Jusqu'ici, les pages demandaient et la plateforme répondait. Mais une page se sert aussi du navigateur sans rien demander à personne : elle clique sur un lien, ouvre un onglet, accepte un fichier. Une webview ressemble à un navigateur, jusqu'au moment précis où elle n'en est plus un.

**Les téléchargements.** La webview n'enregistre rien toute seule. Les pages créent un lien avec un attribut `download` et appellent `click()` dessus, comme tout le monde. Le bureau remplace `click` :

```ts {file="desktop/frontend/src/downloads.ts"}
const click = HTMLAnchorElement.prototype.click;
HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    if (!download(this)) click.call(this);
};
```

`download` envoie les octets à Go, qui écrit le fichier dans le dossier Téléchargements.

**L'onglet qui n'existe pas.** Pour montrer un document exporté, la page ouvre un onglet vide, y écrit un petit texte pour vous faire patienter, puis lui donne l'adresse du fichier. Le bureau n'a pas d'onglets. `window.open()` renvoie donc un objet qui joue le rôle :

```ts {file="desktop/frontend/src/downloads.ts"}
const tab = {
    close: () => { closed = true; },
    document: doc,
    focus: () => undefined,
    location: {
        get href() { return 'about:blank'; },
        set href(address: string) { show(address); },
    },
    // ...
};
return tab as unknown as Window;
```

Quand la page remplit `location.href`, `show` récupère le fichier et le fait ouvrir par le système. La page croit avoir un onglet. Personne n'a eu le cœur de lui dire.

**Les fichiers déposés sur la page.** Le runtime de Wails écoute chaque fichier qui passe au-dessus de la fenêtre et refuse le dépôt quand Go ne l'a pas demandé. Les nôtres sont pour la page : une image dans un document, un fichier dans une discussion. Remettre la valeur précédente ne suffit pas, car WebKit la lit alors comme un refus. Le temps d'un événement, la propriété peut donc être lue, mais pas écrite :

```ts {file="desktop/frontend/src/drops.ts"}
Object.defineProperty(event.dataTransfer, 'dropEffect', {
    configurable: true,
    get() {
        return read.call(this);
    },
    set() {
        // The root's listeners do not choose the effect.
    },
});
```

**La mise en veille.** Quand l'ordinateur se réveille, la webview n'en dit rien. Go s'en aperçoit, et la page reçoit l'événement `resume` qu'un navigateur aurait envoyé :

```ts {file="desktop/frontend/src/wake.ts"}
Events.On(EVENT_WOKE, () => {
    document.dispatchEvent(new Event('resume'));
});
```

Les pages ignorent tout de ces rustines. Elles vivent toutes dans le dépôt du bureau, à côté de la webview qui en a besoin. Ce n'est pas notre code le plus élégant, mais il est rangé au même endroit, et il a honte en privé.

## D'un dépôt à l'autre

Les deux applications vivent dans deux dépôts. Un seul aurait été plus simple pour partager du code, mais nous tenons à cette séparation, pour trois raisons :

- **Chacun ses règles.** Chaque projet a ses linters, sa CI et ses images, taillés pour lui. Un projet TypeScript et React n'a pas à parler le Go. S'il veut l'apprendre, c'est sur son temps libre.
- **Contribuer doit rester simple.** Pour corriger une page web, personne ne devrait avoir à installer, compiler et tester une application de bureau.
- **Les paquets ne doivent pas avoir de chouchou.** Nous les voulons aussi ouverts et génériques que possible. Avec l'application de bureau dans le même dépôt, ils finiraient par être pensés pour elle. Elle doit rester une utilisatrice comme une autre.

Les pages voyagent donc par npm. Le paquet contient ses sources TypeScript, que le bureau compile avec son propre Vite. Sa feuille de style part aussi de celle du web :

```css {file="desktop/frontend/src/styles.css"}
@import '@busypeople/app/styles.css';
@source "./";
@source "../node_modules/@busypeople/ui/src";
```

La dernière ligne demande à Tailwind de chercher des noms de classes dans notre paquet.

Dans le dépôt web, tout le monde est voisin, et une dépendance manquante peut passer inaperçue : un autre paquet l'a déjà. Celui qui s'en rend compte, c'est le consommateur. Une vérification joue donc son rôle : elle empaquette nos paquets comme pour npm, écrit une minuscule application dans un dossier temporaire, les y installe, puis vérifie les types et construit le tout.

```ts {file="web/packages/githooks/src/check-packages.ts"}
const tarballs = pack(root, join(dir, 'packs'));
const app = join(dir, 'app');
writeConsumer(root, app, tarballs);

run(app, 'pnpm', 'install', '--no-frozen-lockfile');
run(app, 'pnpm', 'exec', 'tsc', '--noEmit', '-p', '.');
run(app, 'pnpm', 'exec', 'vite', 'build', '--logLevel', 'warn');
```

Cette minuscule application est aussi la documentation la plus courte d'`IPlatform` : une vingtaine de lignes suffisent pour faire tourner toutes nos pages ailleurs.

## Ce que cela ne garantit pas

**Rien n'empêche une page de tricher.** « Les pages n'utilisent jamais `window.location` » est écrit dans [notre guide](https://github.com/busypeopleapp/web/blob/next/skills/project-layout/SKILL.md), mais aucune règle de lint ne le vérifie. Une page qui l'oublie marche parfaitement dans le navigateur, et c'est bien le problème. Cette règle de lint figure dans notre liste de choses à faire, qui est longue. Très longue. Si le cœur vous en dit, [les contributions sont les bienvenues](https://github.com/busypeopleapp/web/blob/next/CONTRIBUTING.md).

**L'interface vérifie les formes, pas le comportement.** `openExternal` quitte la page dans un navigateur, et y reste dans l'application de bureau. Une même signature, et deux destins pour la ligne suivante.

**L'abstraction a une porte « réservée au personnel ».** `kind` dit à une page sur quelle plateforme elle tourne, et quelques-unes s'en servent. Les préférences, par exemple, ne proposent les notifications du navigateur que dans un navigateur. C'est pratique, donc à surveiller.

**Compiler n'est pas cliquer.** La vérification ci-dessus prouve que les pages se construisent hors de leur dépôt. Elle ne les ouvre pas dans une webview, et il n'y en a pas qu'une : Wails utilise celle de chaque système. Les tests des pages communes vivent dans le dépôt web, et le code Go du bureau a les siens. Entre les deux, l'interface propre au bureau n'a pas encore de tests automatiques. Si le faux onglet cesse d'être crédible, aucun robot ne nous préviendra.

**Les deux applications n'avancent pas ensemble.** Le bureau embarque les pages avec lesquelles il a été construit, à une version fixe des paquets. Un bug corrigé ce matin sur le web reste dans l'application de bureau jusqu'à ce que nous les y mettions à jour et publiions une version.

## À vous de jouer

Les deux dépôts sont publics. Voici de quoi construire nos pages dans une application qui n'est pas la nôtre, avec Node.js et pnpm installés :

```sh
git clone https://github.com/busypeopleapp/web.git && cd web
pnpm bootstrap        # dépendances et code généré
pnpm check-packages   # empaquette, puis construit une petite application avec
```

Ou lisez le code, côte à côte si possible :

- [`platform/context.ts`](https://github.com/busypeopleapp/web/blob/next/packages/app/src/platform/context.ts), ce que les pages peuvent demander ;
- [`web-platform.ts`](https://github.com/busypeopleapp/web/blob/next/apps/web/src/web-platform.ts), les réponses du navigateur ;
- [`platform.ts`](https://github.com/busypeopleapp/desktop/blob/next/frontend/src/workspace/platform.ts) et [`transport.ts`](https://github.com/busypeopleapp/desktop/blob/next/frontend/src/workspace/transport.ts), celles du bureau ;
- [`downloads.ts`](https://github.com/busypeopleapp/desktop/blob/next/frontend/src/downloads.ts), pour l'onglet qui n'existe pas. Merci de ne rien dire à la page.
