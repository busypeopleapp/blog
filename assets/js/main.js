{
  const root = document.documentElement;
  const texts = document.currentScript.dataset;
  const night = matchMedia('(prefers-color-scheme: dark)');
  const phone = matchMedia('(width < 700px)');
  const isDark = () => (root.dataset.theme ? root.dataset.theme === 'dark' : night.matches);

  // Theme: follows the device until the reader chooses.
  document.querySelector('[data-theme-toggle]')?.addEventListener('click', () => {
    const theme = isDark() ? 'light' : 'dark';
    root.dataset.theme = theme;
    try { localStorage.setItem('bp-theme', theme); } catch {}
  });

  // Copy a code block.
  for (const button of document.querySelectorAll('[data-copy-code]')) {
    button.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(button.closest('.code').querySelector('code').textContent);
        button.textContent = texts.copied;
        setTimeout(() => (button.textContent = texts.copy), 1600);
      } catch {}
    });
  }

  // Contents: closed on small screens, and the current section is marked.
  const heads = [...document.querySelectorAll('article h2[id]')];
  const toc = document.querySelector('.toc details');
  if (toc) {
    const wide = matchMedia('(width >= 1080px)');
    const fit = () => (toc.open = wide.matches);
    fit();
    wide.addEventListener('change', fit);
    const links = new Map([...toc.querySelectorAll('a')].map((a) => [decodeURIComponent(a.hash.slice(1)), a]));
    let current;
    const mark = () => {
      const id = heads.findLast((h) => h.getBoundingClientRect().top < innerHeight * 0.3)?.id;
      if (id === current) return;
      links.get(current)?.removeAttribute('aria-current');
      links.get(id)?.setAttribute('aria-current', 'true');
      current = id;
    };
    addEventListener('scroll', mark, { passive: true });
    mark();
  }

  // Comments: giscus is loaded when the reader asks, or comes back from signing in to GitHub.
  // The choice is kept: on the next articles, it is loaded as the reader gets close to the comments.
  const open = document.querySelector('[data-comments]');
  if (open) {
    const giscus = 'https://giscus.app';
    const close = document.querySelector('[data-comments-close]');
    const theme = () => (isDark() ? 'transparent_dark' : 'noborder_light');
    const remember = (yes) => {
      try { yes ? localStorage.setItem('bp-comments', 'open') : localStorage.removeItem('bp-comments'); } catch {}
    };
    const remembered = () => {
      try { return localStorage.getItem('bp-comments') === 'open'; } catch { return false; }
    };
    const near = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && show(), { rootMargin: '600px' });
    const hide = () => {
      near.disconnect();
      for (const el of document.querySelectorAll('.comments script, .giscus')) el.remove();
      open.hidden = false;
      close.hidden = true;
    };
    const show = () => {
      near.disconnect();
      if (document.querySelector('.comments script')) return;
      const script = document.createElement('script');
      Object.assign(script.dataset, open.dataset, {
        mapping: 'pathname', strict: '1', reactionsEnabled: '1', inputPosition: 'top', theme: theme(),
      });
      script.src = `${giscus}/client.js`;
      script.crossOrigin = 'anonymous';
      script.onerror = hide;
      open.hidden = true;
      close.hidden = false;
      close.before(script);
    };
    const repaint = () => document.querySelector('iframe.giscus-frame')?.contentWindow
      .postMessage({ giscus: { setConfig: { theme: theme() } } }, giscus);
    open.hidden = false;
    open.addEventListener('click', () => { remember(true); show(); close.focus({ preventScroll: true }); });
    close.addEventListener('click', () => { remember(false); hide(); open.focus(); });
    night.addEventListener('change', repaint);
    new MutationObserver(repaint).observe(root, { attributeFilter: ['data-theme'] });
    if (new URLSearchParams(location.search).has('giscus')) show();
    else if (remembered()) near.observe(open);
  }

  // Mermaid diagrams: drawn with the page's colours, again when the theme changes.
  // Mermaid is heavy: it is loaded as the reader gets close to the first diagram.
  // On a phone, left-to-right flowcharts are drawn top to bottom, or they would be unreadable.
  // Sequence diagrams get narrower boxes, closer together.
  const diagrams = [...document.querySelectorAll('.mermaid')].map((el) => ({
    el,
    text: el.textContent,
    // Named after its section, for screen readers.
    label: [texts.diagram, heads.findLast((h) => h.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)?.textContent.trim()]
      .filter(Boolean).join(' '),
  }));
  const draw = async () => {
    if (!window.mermaid || !diagrams.length) return;
    await document.fonts.load('16px Inter').catch(() => {});
    const dark = isDark();
    const [ink, box, edge, line, group] = dark
      ? ['#f3fafe', '#0a2f49', '#5bc5f4', '#9fb4c6', '#1d2b37']
      : ['#0b1b2b', '#ffffff', '#0872b9', '#40566a', '#dcedf7'];
    mermaid.initialize({
      startOnLoad: false,
      theme: 'base',
      darkMode: dark,
      fontFamily: 'Inter, system-ui, sans-serif',
      themeVariables: {
        fontSize: '15px', textColor: ink, lineColor: line, background: 'transparent',
        primaryColor: box, primaryTextColor: ink, primaryBorderColor: edge,
        clusterBkg: group, clusterBorder: 'transparent', titleColor: ink,
        edgeLabelBackground: dark ? '#17212a' : '#eef7fc',
        actorBkg: box, actorBorder: edge, actorTextColor: ink, actorLineColor: line,
        signalColor: line, signalTextColor: ink, sequenceNumberColor: ink,
        noteBkgColor: '#5bc5f4', noteTextColor: '#0b1b2b', noteBorderColor: '#5bc5f4',
      },
      flowchart: { useMaxWidth: false, curve: 'basis', padding: 14, rankSpacing: 34 },
      sequence: { useMaxWidth: false, mirrorActors: false, ...(phone.matches && { width: 110, actorMargin: 16, diagramMarginX: 4 }) },
    });
    for (const { el, text } of diagrams) {
      el.removeAttribute('data-processed');
      el.textContent = phone.matches ? text.replace(/^(\s*(?:flowchart|graph)) LR/, '$1 TB') : text;
    }
    await mermaid.run({ nodes: diagrams.map((d) => d.el), suppressErrors: true });
    // Never shrink the text under about 9px: a diagram that is still too wide scrolls.
    for (const { el, label } of diagrams) {
      const svg = el.querySelector('svg');
      svg?.setAttribute('aria-label', label);
      if (svg) svg.style.minWidth = `${Math.round(svg.viewBox.baseVal.width * 0.62)}px`;
    }
  };
  let queue = Promise.resolve();
  const redraw = () => (queue = queue.then(draw, draw));
  if (diagrams.length) {
    const near = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      near.disconnect();
      const script = document.createElement('script');
      script.src = texts.mermaid;
      script.onload = redraw;
      document.head.append(script);
    }, { rootMargin: '1500px' });
    for (const { el } of diagrams) near.observe(el);
  }
  night.addEventListener('change', redraw);
  phone.addEventListener('change', redraw);
  new MutationObserver(redraw).observe(root, { attributeFilter: ['data-theme'] });
}
