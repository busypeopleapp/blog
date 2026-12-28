---
title: "One set of React pages, two apps"
description: "How the same BusyPeople pages run in a browser tab and in the desktop app, without knowing which one they are in."
date: 2026-12-24
mark: "two apps"
cover: samepages
coverLabels: ["In the browser", "In the desktop app"]
coverPage: ["Release notes", "Copy link"]
coverCaption: "The same page, twice. Only the code under each window differs: it answers the question “what is this page's address?”, which gets tricky once the address bar is gone."
tags: ["react", "typescript", "wails"]
---

BusyPeople runs in a browser and in a desktop app for macOS, Windows and Linux. Both show the same chats, the same documents and the same settings, because both run the same React code. Counted on 24 December 2026, without tests and stories:

| Code | Lines |
| --- | --- |
| Shared pages (`packages/app`) | 98,621 |
| Shared components and hooks (`packages/ui`) | 81,544 |
| Only for the browser (`apps/web`) | 382 |
| Only for the desktop's window (`frontend/src`) | 3,613 |

The browser needs 382 lines of its own. The desktop needs almost ten times more: some of it to sign in and list the workspaces, and a good part to pretend that it is a browser.

This article follows one small button, "Copy link", through both apps. Then it visits the places where the pretending gets harder. Snippets come from the repositories, some of them shortened.

## Two front doors

The pages live in an npm package, `@busypeople/app`. It exports a component, `AppRoot`, which holds everything: providers, routes, pages. An app is whatever renders it.

```mermaid
flowchart TB
    W["apps/web"] -->|"web platform"| R["AppRoot"]
    D["desktop frontend"] -->|"desktop platform<br/>+ transport"| R
    R --> P["pages, layouts, routes"]
    P --> U["components and hooks"]
```

Here is the browser's door:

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

And the desktop's:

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

[Wails](https://v3.wails.io) opens that window and connects it to Go code. We chose it because Go is our main language, the project is stable and its community is active.

Three props make the difference: `platform`, `transport` and `storageScope`. Let's take them in order of appearance.

## The button that asked where it was

In the documents area, "Copy link" puts the address of a page in the clipboard. In a browser, that's one line, and everybody has written it: `window.location.origin` plus the path.

In the desktop app, `window.location` is the address of the app itself, something like `wails://localhost`. It is a perfectly valid address. It just leads each of your colleagues to their own computer.

So the page doesn't look at the address. It asks:

```tsx {file="web/packages/app/src/pages/workspace/docs/actions.tsx"}
const { pageURL } = usePlatform();
// ...
const url = pageURL(itemPath(item));
navigator.clipboard.writeText(url).then(
    () => toast.success(__('Link copied.')),
    () => toast.error(__('The link could not be copied.')),
);
```

`usePlatform` reads a React context, and the object in it is a plain interface. Here is a part of it:

```ts {file="web/packages/app/src/platform/context.ts"}
export interface IPlatform {
    host: AppHost; // which workspace is open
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

The browser answers with its address bar. The desktop answers with what it knows of the workspace:

```ts
// web
pageURL: (path) => `${window.location.origin}${path}`,

// desktop
pageURL: (p) => `${workspaceOrigin(ws.slug, ws.appDomain, page)}${p}`,
```

The other members follow the same pattern:

| The page asks | The browser | The desktop app |
| --- | --- | --- |
| `openExternal` | sends this tab there | opens the system's browser |
| `notify` | `new Notification()` | asks Go for a system notification |
| `setBadge` | `navigator.setAppBadge()` | counts on the list of workspaces and the app's icon |
| `reload` | `window.location.reload()` | the same: a small victory |
| `openCall` | absent: the call runs in the page | opens the call window |

Without a platform, the hook throws. A default value would have been friendlier, but no default can guess which workspace is open.

```ts {file="web/packages/app/src/platform/use.ts"}
if (!platform) {
    throw new Error('usePlatform must be used in a PlatformProvider');
}
```

## A router without an address bar

The next question is where the user is. In a browser, the address says it, and the back button does the rest. In the desktop app there is no address to show, so the location is kept in memory. React Router has a router for each case, and the platform picks:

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

Why follow every move with `subscribe`? Because the app makes a new router each time its set of routes changes, when you sign in or out, for instance. In a browser, the new router reads the address bar and carries on. In memory, the old router leaves with everything it knew. So the desktop writes the location down, like anyone who has once lost a tab.

It also remembers a page for each workspace. Switch from one to another and back, and you return to the page you left:

```ts {file="desktop/frontend/src/workspace/last-page.ts"}
const pages = new Map<string, string>();

export function lastPage(workspace: string): string {
    return pages.get(workspace) ?? '/';
}
```

That's a `Map`, so quitting the app forgets everything. Some of us call that a fresh start.

## Another way to the server

The platform covers what the pages see. The second object, the transport, covers how they reach the server. Every member is optional, and the browser's version is our favourite implementation in the whole repository:

```tsx {file="web/packages/app/src/app-root.tsx"}
/** The browser's own requests and sockets. */
const BROWSER_TRANSPORT: ITransport = {};
```

An absent member means "do as a browser does". The desktop fills in seven of them:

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

`adapter` is the important one. Our HTTP client is axios, and axios lets you replace the part that sends the request. The desktop's version hands it to Go, which calls the API:

```mermaid
sequenceDiagram
    participant P as Page + adapter
    participant G as Go
    participant S as API
    P->>G: shell.Request
    G->>S: HTTP + session
    S-->>G: response
    G-->>P: status, body
    P->>P: axios response
```

The page never holds the session token, which is a story for another article.

The contract of the adapter has a line that is easy to miss: it must honour the request's `signal`, and fail exactly as axios does. The pages decide what to show from the error they catch. An adapter that throws its own kind of error would work beautifully until the first problem. So ours builds the real thing:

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

`authInBrowser` is the opposite, a plain flag. Passkeys and security keys are tied to the site's address, and the desktop's page isn't on it. The pages then send you to the system's browser to add one. The flag is stated by the platform and never detected, because a webview may have the passkey API and still fail to use it. Asking it politely proves nothing.

## Several apps in one page

A browser tab shows one workspace, on its own subdomain, with its own `localStorage`. The desktop window shows a workspace and keeps the others alive behind it, for their notifications, unread counts and incoming calls. All of them share one page, so one origin and one `localStorage`.

That's the job of our third prop, `storageScope`. The stored keys of each workspace get its id as a prefix. The preferences of the device, such as the theme or the language, stay shared.

The workspaces in the background don't need any page. So the package exports a second component, `WorkspaceRoot`: the same providers, around whatever you give it.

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

`setsTimeZone={false}` is there because our date library keeps one time zone for the whole page. Several workspaces can't each set their own, so only the visible one decides. The others live in its time zone, like colleagues on a business trip.

This changes how we write shared code. In a browser tab, a variable at the top of a module belongs to one workspace, in practice. Here, it belongs to all of them at once. [Our guide for contributors has a rule for it](https://github.com/busypeopleapp/web/blob/next/skills/project-layout/SKILL.md): never keep one workspace's things in the state of a module.

The call window uses the same component, in a window of its own, around the component that shows calls. Its platform has no `openCall`: the call runs right there. If it had one, the call window would open a call window, and we'd still be closing them.

## When the webview says no

So far, the pages asked and the platform answered. But a page also uses the browser without asking anyone: it clicks a link, opens a tab, accepts a file. A webview looks like a browser, right up to the moment it doesn't.

**Downloads.** The webview saves nothing by itself. The pages create a link with a `download` attribute and call `click()` on it, as everyone does. The desktop replaces `click`:

```ts {file="desktop/frontend/src/downloads.ts"}
const click = HTMLAnchorElement.prototype.click;
HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    if (!download(this)) click.call(this);
};
```

`download` sends the bytes to Go, which writes the file in the Downloads folder.

**A tab that doesn't exist.** To show an exported document, the page opens an empty tab, writes a short text in it while you wait, then gives it the file's address. The desktop has no tabs. So `window.open()` returns an object that plays the part:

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

When the page sets `location.href`, `show` fetches the file and has the system open it. The page believes it has a tab. We haven't had the heart to tell it.

**Files dropped on the page.** The runtime of Wails listens to every file dragged over the window and refuses the drop when Go hasn't asked for it. Ours should go to the page: an image into a document, a file into a chat. Putting the previous value back isn't enough, since WebKit then reads it as a refusal. So, for the duration of one event, the property can be read but not written:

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

**Sleep.** When the computer wakes up, the webview says nothing. Go notices, and the page receives the `resume` event a browser would have sent:

```ts {file="desktop/frontend/src/wake.ts"}
Events.On(EVENT_WOKE, () => {
    document.dispatchEvent(new Event('resume'));
});
```

None of these patches is known to the pages. They all live in the desktop's repository, next to the webview that needs them. It isn't our most elegant code. But it is in one place, and it is ashamed in private.

## From one repository to the other

The two apps live in two repositories. A single one would have made sharing code simpler, but we care about this separation, for three reasons:

- **To each its own rules.** Each project has its linters, its CI and its images, made to measure. A TypeScript and React project shouldn't have to speak Go. If it wants to learn, it can do so in its spare time.
- **Contributing should stay simple.** To fix a web page, nobody should have to install, build and test a desktop app.
- **The packages shouldn't have a favourite.** We want them as open and generic as possible. With the desktop app in the same repository, they would end up designed around it. It has to stay a user like any other.

So the pages travel through npm. The package ships its TypeScript sources, and the desktop builds them with its own Vite. Its stylesheet starts from the web app's too:

```css {file="desktop/frontend/src/styles.css"}
@import '@busypeople/app/styles.css';
@source "./";
@source "../node_modules/@busypeople/ui/src";
```

The last line tells Tailwind to look for class names in our package.

In the web repository, everything is a neighbour, and a missing dependency can go unnoticed: some other package has it. The one who finds out is the consumer. So a check plays the consumer: it packs the packages as for npm, writes a tiny app in a temporary folder, installs them there, then type-checks and builds it.

```ts {file="web/packages/githooks/src/check-packages.ts"}
const tarballs = pack(root, join(dir, 'packs'));
const app = join(dir, 'app');
writeConsumer(root, app, tarballs);

run(app, 'pnpm', 'install', '--no-frozen-lockfile');
run(app, 'pnpm', 'exec', 'tsc', '--noEmit', '-p', '.');
run(app, 'pnpm', 'exec', 'vite', 'build', '--logLevel', 'warn');
```

That tiny app is also the shortest documentation of `IPlatform`: about twenty lines are enough to run all our pages somewhere else.

## What it doesn't guarantee

**Nothing stops a page from cheating.** "Pages never use `window.location`" is written in [our guide](https://github.com/busypeopleapp/web/blob/next/skills/project-layout/SKILL.md), but no lint rule checks it. A page that forgets works perfectly in the browser, which is exactly the problem. That lint rule is on our to-do list, which is long. Very long. If you feel like it, [contributions are welcome](https://github.com/busypeopleapp/web/blob/next/CONTRIBUTING.md).

**The interface checks shapes, not behaviour.** `openExternal` leaves the page in a browser, and stays on it in the desktop app. Same signature, two different lives for the code on the next line.

**The abstraction has a door marked "staff only".** `kind` tells a page which platform it runs on, and a few pages use it. For instance, the preferences only offer the browser's notifications in a browser. It's handy, so it needs watching.

**A build is not a click.** The check above proves that the pages build outside their repository. It doesn't open them in a webview, and there isn't a single one: Wails uses the one of each system. The shared pages have their tests in the web repository, and the desktop's Go code has its own. In between, the desktop's own frontend has no automated tests yet. If the fake tab stops being convincing, no robot will tell us.

**The two apps don't move together.** The desktop ships the pages it was built with, at a fixed version of the packages. A bug fixed on the web this morning stays in the desktop app until we update them there and release it.

## Try it

Both repositories are public. This builds our pages in an app that isn't ours, with Node.js and pnpm installed:

```sh
git clone https://github.com/busypeopleapp/web.git && cd web
pnpm bootstrap        # dependencies and generated code
pnpm check-packages   # packs the packages, builds a tiny app with them
```

Or read the code, side by side if you can:

- [`platform/context.ts`](https://github.com/busypeopleapp/web/blob/next/packages/app/src/platform/context.ts), what the pages may ask;
- [`web-platform.ts`](https://github.com/busypeopleapp/web/blob/next/apps/web/src/web-platform.ts), the browser's answers;
- [`platform.ts`](https://github.com/busypeopleapp/desktop/blob/next/frontend/src/workspace/platform.ts) and [`transport.ts`](https://github.com/busypeopleapp/desktop/blob/next/frontend/src/workspace/transport.ts), the desktop's;
- [`downloads.ts`](https://github.com/busypeopleapp/desktop/blob/next/frontend/src/downloads.ts), for the tab that doesn't exist. Please don't tell the page.
