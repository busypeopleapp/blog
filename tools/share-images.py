"""Draws the pictures shown when a page is shared: its title and its cover, 1200 x 630, one per language.
Usage: python3 tools/share-images.py [--out DIR] [--hugo ARGS] <chromium> [slug ...]
Without a slug: every article and the home page.
<chromium> is a Chromium that runs headless, such as Playwright's headless shell. Writes <out>/<language>/<slug>.png."""
import argparse, functools, http.server, pathlib, shlex, subprocess, sys, tempfile, threading

ROOT = pathlib.Path(__file__).resolve().parent.parent
LANGUAGES = ("en", "fr")
FRAME = """<style>
  :root { color-scheme: light; }
  html, body { width: 1200px; height: 630px; overflow: hidden; }
  * { animation: none !important; }
  nav, .lead + .meta, figcaption, .read, .posts, .foot, .skip { display: none !important; }
  .hero { display: flex; flex-direction: column; height: 630px; background-size: 100% 76px; }
  .hero > * { flex: none; }
  .wrap { max-width: none; padding-inline: 56px; }
  .top { height: 76px; }
  .brand { zoom: 1.3; }
  .open { padding-block: 40px 0; }
  h1 { max-width: none; font-size: 62px; }
  .lead { font-size: 30px; }
  .cover ~ *, .has-cover .lead { display: none; }
  .hero > .cover { flex: 1; position: relative; margin-block: 24px 28px; }
  .cover > div { position: absolute; inset: 50% 0 auto; padding-block: 0 !important; }
</style><script>
  addEventListener('load', () => document.fonts.ready.then(() => {
    const cover = document.querySelector('.cover'), drawing = cover?.firstElementChild;
    if (!drawing) return document.querySelector('.open').style.marginBlock = 'auto';
    document.body.classList.add('has-cover');
    const scale = Math.min(1, cover.clientHeight / drawing.offsetHeight);
    drawing.style.transform = `translateY(-50%) scale(${scale})`;
  }));
</script></head>"""


class Handler(http.server.SimpleHTTPRequestHandler):
    """Serves the built site, its pages framed for the picture."""

    def do_GET(self):
        page = pathlib.Path(self.directory, self.path.strip("/"), "index.html")
        if not page.is_file():
            return super().do_GET()
        body = page.read_text("utf-8").replace("</head>", FRAME, 1).encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", type=pathlib.Path, default=ROOT / "assets/share")
    parser.add_argument("--hugo", default="", help="more arguments for hugo")
    parser.add_argument("chromium")
    parser.add_argument("slug", nargs="*")
    args = parser.parse_args()
    chromium, slugs = args.chromium, args.slug
    if not slugs:
        slugs = ["home"] + sorted(p.name for p in (ROOT / "content/posts").iterdir() if p.is_dir())
    with tempfile.TemporaryDirectory() as tmp:
        site = f"{tmp}/site"
        subprocess.run(["hugo", "--quiet", "--buildFuture", "--destination", site, *shlex.split(args.hugo)], cwd=ROOT, check=True)
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Handler, directory=site))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        for language in LANGUAGES:
            (args.out / language).mkdir(parents=True, exist_ok=True)
            for slug in slugs:
                path = f"{language}/" if slug == "home" else f"{language}/{slug}/"
                if not pathlib.Path(site, path, "index.html").is_file():
                    print(f"no such page: {path}", file=sys.stderr)
                    continue
                picture = args.out.resolve() / language / f"{slug}.png"
                subprocess.run([chromium, "--headless", f"--user-data-dir={tmp}/profile", "--hide-scrollbars",
                                "--window-size=1200,630", "--virtual-time-budget=5000", f"--screenshot={picture}",
                                f"http://127.0.0.1:{server.server_port}/{path}"],
                               check=True, stderr=subprocess.DEVNULL, timeout=60)
                print(picture)


main()
