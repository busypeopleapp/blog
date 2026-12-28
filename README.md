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

## Files

- `assets/css/main.css`: the whole design, with its colours at the top.
- `assets/js/main.js`: theme, copy buttons, table of contents, diagrams.
- `i18n/`: the texts of the interface.
- `static/`: fonts (Rubik, Inter, JetBrains Mono, under the SIL Open Font License) and Mermaid, hosted by the site itself: readers' browsers call no other host.
- `tools/cover-openapi.py`: draws the picture of the OpenAPI article.
- `tools/share-images.py`: draws the pictures shown when a page is shared, in `assets/share/`. Run it for each new article, and again when its title or cover changes.

## License

[MIT](LICENSE.md). The fonts and Mermaid keep their own licences.
