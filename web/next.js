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
})(this);
