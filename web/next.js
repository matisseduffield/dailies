// After today's game: a link on to the next one not played yet, so a morning's
// games run one into the next. Each game calls showNext() from its result.
(function (root) {
  const GAMES = [['slugle', 'Slugle'], ['hunch', 'Hunch'], ['sorted', 'Sorted'], ['reach', 'Reach'], ['cluey', 'Cluey'], ['mend', 'Mend'], ['dated', 'Dated'], ['overland', 'Overland'], ['splice', 'Splice'], ['shunt', 'Shunt']];

  function played(id) {
    try {
      const result = JSON.parse(localStorage.getItem('hub.' + id));
      return !!result && result.date === Clock.now().toDateString() && !result.started;
    } catch { return false; }
  }

  // Today's game begun but not finished: the home screen says Started. Never
  // over today's result, and only from today's game, never Practice.
  root.markStarted = id => {
    const day = Clock.now().toDateString();
    try {
      const result = JSON.parse(localStorage.getItem('hub.' + id));
      if (result && result.date === day) return;
      localStorage.setItem('hub.' + id, JSON.stringify({ date: day, started: true }));
      // Today's reminder is no longer wanted/* ios:cut */ (in the iPhone app)/* ios:end */.
      /* ios:cut */ if (root.ladderRemind) /* ios:end */ root.ladderRemind();
    } catch {}
  };

  root.showNext = (link, here, show = true) => {
    const at = GAMES.findIndex(g => g[0] === here);
    const rest = [...GAMES.slice(at + 1), ...GAMES.slice(0, at)];
    const next = show && rest.find(g => !played(g[0]));
    link.hidden = !next;
    if (!next) return;
    link.href = `../${next[0]}/index.html`;
    link.textContent = `Play ${next[1]} next`;
    // Replacing this page keeps Back going to the home screen, not the last game.
    link.onclick = e => { e.preventDefault(); location.replace(link.href); };
  };

  // The result's foot reads "streak · next game" on one line. When it won't
  // fit, the parts stack without the dot instead of a line starting with one.
  // Measured unstacked each time, so taking the dot out can't flip it back.
  /* ios:cut */ if (root.document) /* ios:end */ for (const foot of root.document.querySelectorAll('.result-foot')) {
    const fit = () => {
      foot.classList.remove('stack');
      const parts = [...foot.children];
      foot.classList.toggle('stack', parts.some(p => p.offsetTop !== parts[0].offsetTop));
    };
    new MutationObserver(fit).observe(foot, { childList: true });
    new ResizeObserver(fit).observe(foot);
  }

  // The date beside the tabs, its weekday (and the comma beside it) in a span of its
  // own: a narrow phone, or a large font, has room for the number and the date but
  // not the weekday too, and the header drops it rather than wrap the date's last
  // word onto a line of its own.
  root.dateParts = (format, date) => {
    const out = [];
    for (const p of format.formatToParts(date)) {
      const last = out[out.length - 1];
      if (p.type === 'weekday') {
        const span = root.document.createElement('span');
        span.className = 'weekday';
        span.textContent = p.value;
        // A separator before it, when the weekday comes last, goes with it.
        if (typeof last === 'string' && out.length > 1) { out.pop(); span.textContent = last + p.value; }
        out.push(span);
      } else if (p.type === 'literal' && last && last.className === 'weekday' && out.length === 1) {
        last.textContent += p.value;
      } else out.push(p.value);
    }
    return out;
  };
  // Measured both ways each time, so dropping the weekday can't flip it back.
  const meta = /* ios:cut */ root.document && /* ios:end */ root.document.getElementById('meta');
  if (meta) {
    const fit = () => {
      if (!meta.querySelector('.weekday')) return meta.classList.remove('short');
      meta.classList.add('short');
      const short = meta.offsetHeight;
      meta.classList.remove('short');
      if (meta.offsetHeight > short) meta.classList.add('short');
    };
    new MutationObserver(fit).observe(meta, { childList: true, subtree: true });
    new ResizeObserver(fit).observe(meta.parentElement);
  }

  // ---- Movement ----
  // Only as something opens or is tapped. Reduce Motion turns it all off.
  const doc = root.document;
  const moving = () => !root.matchMedia('(prefers-reduced-motion: reduce)').matches && !!doc.body.animate;
  if (doc && doc.body) {
    // Opened from the home screen: the game slides in from the right (and Back slides home in from the left).
    let went = false;
    try { went = Date.now() - (+root.localStorage.getItem('hub.went') || 0) < 5000; } catch {}
    const app = doc.querySelector('.app');
    if (went && app && moving()) app.animate([{ opacity: .4, transform: 'translateX(28px)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2,.8,.2,1)' });
    // Stats as they open: the numbers count up and the bars grow one after another.
    new MutationObserver(list => {
      for (const { target: d } of list) {
        if (!d.open || !d.querySelector('.numbers, .dist')) continue;
        d.querySelectorAll('.dist .bar').forEach((b, i) => b.style.setProperty('--i', i));
        if (moving()) d.querySelectorAll('.num b').forEach(countUp);
      }
    }).observe(doc.body, { attributes: true, attributeFilter: ['open'], subtree: true });
    // Today | Practice: the lit side slides across to the one tapped.
    doc.addEventListener('click', e => {
      const t = e.target.closest && e.target.closest('.tabs .tab'), bar = t && t.parentNode, was = bar && bar.querySelector('[aria-selected="true"]');
      if (!was || was === t || !moving()) return;
      const from = was.getBoundingClientRect();
      root.requestAnimationFrame(() => {
        const on = bar.querySelector('[aria-selected="true"]');
        if (!on || on === was) return;
        const to = on.getBoundingClientRect(), at = bar.getBoundingClientRect(), cs = root.getComputedStyle(on), pill = doc.createElement('i');
        pill.className = 'tab-pill';
        pill.style.cssText = `left: ${to.left - at.left}px; top: ${to.top - at.top}px; width: ${to.width}px; height: ${to.height}px; background: ${cs.backgroundImage === 'none' ? cs.backgroundColor : cs.backgroundImage}; box-shadow: ${cs.boxShadow}`;
        bar.append(pill); bar.classList.add('sliding');
        pill.animate([{ transform: `translateX(${from.left - to.left}px)`, width: from.width + 'px' }, { transform: 'none', width: to.width + 'px' }], { duration: 260, easing: 'cubic-bezier(.3,.8,.2,1)' })
          .finished.catch(() => {}).then(() => { pill.remove(); if (!bar.querySelector('.tab-pill')) bar.classList.remove('sliding'); });
      });
    }, true);
  }
  // 12, 83%: from nothing up to itself.
  function countUp(e) {
    const end = e.textContent, m = /^(\d{1,4})(%?)$/.exec(end), to = m ? +m[1] : 0;
    if (to < 2 || e.children.length) return;
    let start = 0;
    const step = now => {
      if (!e.isConnected) return;
      if (!start) start = now + 100;
      const k = Math.max(0, Math.min(1, (now - start) / 600));
      e.textContent = k < 1 ? Math.round(to * (1 - Math.pow(1 - k, 3))) + m[2] : end;
      if (k < 1) root.requestAnimationFrame(step);
    };
    e.textContent = '0' + m[2];
    root.requestAnimationFrame(step);
  }
})(this);
