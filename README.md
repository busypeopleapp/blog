# BusyPeople technical blog

The articles and the theme of [blog.busypeople.app](https://blog.busypeople.app), in English and French. Built with [Hugo](https://gohugo.io) 0.173.2 or later, the standard edition.

```sh
brew install hugo
hugo server -D -F   # http://localhost:1313, drafts and future articles included
hugo                # writes public/
```

In VS Code, "Run and Debug" has the same: "Blog: all articles", and "Blog: as published today", without drafts and future articles.

## Writing an article

Create `content/posts/<slug>/index.en.md` and `index.fr.md`. The address is `/<language>/<slug>/`.

| Front matter | Effect |
| --- | --- |
| `title`, `description`, `tags` | the opening of the page |
| `date` | the day the article goes online, Paris time |
| `mark` | word of the title to put on the marker (optional) |
| `cover` | full-width picture, a file of the same folder (optional). A transparent PNG in `#0872b9` and white works on both themes |
| `cover: <name>` | or a picture drawn in HTML, `layouts/_partials/covers/<name>.html`. The lists show it too, scaled down: size it with `cqi` and `@container cover`, not `vw` and `@media` |
| `coverCaption` | text under the picture (optional) |
| `draft: true` | never published while it's there |

- Code blocks show their language. To show a file name instead: ` ```go {file="cmd/specs/main.go"} `.
- ` ```mermaid ` blocks are drawn in the page's colours. Left-to-right flowcharts turn top to bottom on phones.

## Publishing

Every push to `main` builds the site and publishes it on GitHub Pages (`.github/workflows/deploy.yml`). Pull requests only build it.

An article dated in the future stays hidden until its day: the site is also built every morning, around 6:15 in Paris (7:15 in summer). To publish at once, set today's date and push. The **Deploy** workflow can also be run by hand, from the Actions tab.

Once, in the settings of the repository, **Pages**: choose "GitHub Actions" as the source, set `blog.busypeople.app` as the custom domain, then "Enforce HTTPS" when the certificate is ready.

## Comments

They are kept in this repository's Discussions by [giscus](https://giscus.app), one discussion per article and language, opened by the first comment. giscus is loaded only when a reader presses the button; their browser remembers it (`bp-comments` in `localStorage`) and opens the comments of the next articles, until they hide them. The identifiers are in `hugo.yaml`, and `giscus.json` lists the sites allowed to show them. The [giscus app](https://github.com/apps/giscus) must be installed on the repository.

## Visits

They are counted by [GoatCounter](https://www.goatcounter.com), without cookies, when `goatcounter` in `hugo.yaml` holds a site code. The script is served by the blog itself (`static/js/goatcounter-5.js`, their `count.v5.js` unchanged), only in production builds, and the footer then says what is counted. To leave your own visits out, open the blog once with `#toggle-goatcounter` at the end of the address, in each browser you use.

## Files

- `assets/css/main.css`: the whole design, with its colours at the top.
- `assets/js/main.js`: theme, copy buttons, table of contents, diagrams.
- `i18n/`: the texts of the interface.
- `static/`: fonts (Rubik, Inter, JetBrains Mono, under the SIL Open Font License), Mermaid and the GoatCounter script, hosted by the site itself: readers' browsers call no other host, except GoatCounter to count the visit, and GitHub and giscus if they ask for the comments.
- `tools/cover-openapi.py`: draws the picture of the OpenAPI article.
- `tools/share-images.py`: draws the pictures shown when a page is shared, in `assets/share/`. Run it for each new article, and again when its title or cover changes.

## License

[MIT](LICENSE.md), articles included: copy them, share them, translate them, as long as you keep the copyright and license notice. The fonts, Mermaid and the GoatCounter script (ISC) keep their own licences.
