// Light or dark as picked in Settings, set before the page draws. System leaves it to the phone.
try {
  const t = JSON.parse(localStorage.getItem('hub.theme'));
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
} catch {}
