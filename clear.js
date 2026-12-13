(async () => {
  const GAMES = [
    { name: 'Fallout 4', slug: 'fallout4', product: 'FALLOUT4' },
    { name: 'Skyrim Special Edition', slug: 'skyrim', product: 'SKYRIM' },
    { name: 'Starfield', slug: 'starfield', product: 'STARFIELD' }
  ];
  const TOKEN_OVERRIDE = '';
  const BNET_KEY_OVERRIDE = '';
  const DRY_RUN = true;
  const SKIP_AUTHOR = /bethesda/i;
  const REQUEST_DELAY = 400;
  const PAGE_SETTLE_DELAY = 800;
  const PAGE_POLL_INTERVAL = 250;
  const PAGE_POLL_ATTEMPTS = 40;
  const CHOICE_KEY = 'clearLibraryGameChoice';

  const sleep = ms => new Promise(r => setTimeout(r, ms));

  let game = GAMES.find(g => g.slug === sessionStorage.getItem(CHOICE_KEY));
  if (!game) {
    const menu = GAMES.map((g, i) => `${i + 1}. ${g.name}`).join('\n');
    const pick = parseInt(prompt(`Clear the Creations library for which game?\n\n${menu}\n\nEnter a number:`), 10);
    game = GAMES[pick - 1];
    if (!game) return console.warn('No valid game selected. Cancelled.');
  }

  const libraryPath = `/en/${game.slug}/library`;
  if (!location.pathname.startsWith(libraryPath)) {
    sessionStorage.setItem(CHOICE_KEY, game.slug);
    console.log(`Opening ${game.name} library. Paste and run the script again once it loads.`);
    location.href = `https://creations.bethesda.net${libraryPath}`;
    return;
  }
  sessionStorage.removeItem(CHOICE_KEY);

  if (!confirm(`${DRY_RUN ? '[DRY RUN] ' : ''}Clear all community mods from your ${game.name} library?\nCreation Club items will be kept.`)) {
    return console.log('Cancelled.');
  }

  let token = TOKEN_OVERRIDE;
  let bnetKey = BNET_KEY_OVERRIDE;
  let product = '';

  const grab = (name, value) => {
    if (!value) return;
    const n = name.toLowerCase();
    if (!token && n === 'authorization' && value.startsWith('Bearer ')) token = value.slice(7);
    if (!bnetKey && n === 'x-bnet-key') bnetKey = value;
    if (!product && n === 'x-bnet-product') product = value;
  };
  const grabAll = headers => {
    if (!headers) return;
    if (headers instanceof Headers) headers.forEach((v, k) => grab(k, v));
    else if (Array.isArray(headers)) headers.forEach(([k, v]) => grab(k, v));
    else Object.entries(headers).forEach(([k, v]) => grab(k, v));
  };

  const origFetch = window.fetch;
  const origSetHeader = XMLHttpRequest.prototype.setRequestHeader;
  window.fetch = function (input, init) {
    grabAll(init?.headers);
    if (input instanceof Request) grabAll(input.headers);
    return origFetch.apply(this, arguments);
  };
  XMLHttpRequest.prototype.setRequestHeader = function (k, v) {
    grab(k, v);
    return origSetHeader.apply(this, arguments);
  };

  if (!token) {
    for (const store of [localStorage, sessionStorage]) {
      for (let i = 0; i < store.length && !token; i++) {
        const m = (store.getItem(store.key(i)) || '').match(/eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+/);
        if (m) token = m[0];
      }
    }
  }

  const firstHref = () => document.querySelector('a[aria-label="Open"]')?.getAttribute('href');
  const waitForPageChange = async prev => {
    for (let i = 0; i < PAGE_POLL_ATTEMPTS; i++) {
      await sleep(PAGE_POLL_INTERVAL);
      if (firstHref() && firstHref() !== prev) return true;
    }
    return false;
  };

  for (let i = 0; i < PAGE_POLL_ATTEMPTS && !firstHref(); i++) await sleep(PAGE_POLL_INTERVAL);

  const page1 = document.querySelector('button[aria-label="page 1"], button[aria-label="Go to page 1"]');
  if (page1 && !page1.getAttribute('aria-current')) {
    const prev = firstHref();
    page1.click();
    await waitForPageChange(prev);
    await sleep(PAGE_SETTLE_DELAY);
  }

  const mods = new Map();
  let skipped = 0;

  while (true) {
    for (const link of document.querySelectorAll('a[aria-label="Open"]')) {
      const id = link.getAttribute('href').match(/details\/([0-9a-f-]{36})/i)?.[1];
      if (!id || mods.has(id)) continue;
      const author = link.closest('.MuiPaper-root')?.querySelector('[class*="UsernameAndMarketplace"]')?.textContent || '';
      if (SKIP_AUTHOR.test(author)) { skipped++; continue; }
      mods.set(id, link.title);
    }

    const next = document.querySelector('button[aria-label="Go to next page"]');
    if (!next || next.disabled || next.classList.contains('Mui-disabled')) break;
    const prev = firstHref();
    next.click();
    if (!(await waitForPageChange(prev))) break;
    await sleep(PAGE_SETTLE_DELAY);
  }

  window.fetch = origFetch;
  XMLHttpRequest.prototype.setRequestHeader = origSetHeader;

  product = product || game.product;
  console.log(`${game.name}: ${mods.size} mods to remove, skipping ${skipped} Creation Club items.`);
  console.log(`Token: ${token ? 'captured' : 'MISSING'} | Key: ${bnetKey ? 'captured' : 'MISSING'} | Product: ${product}`);

  if (!token || !bnetKey) {
    return console.warn('Could not capture auth. Hover a mod, click (-) once, then run this again.');
  }

  let ok = 0, failed = 0;
  for (const [id, title] of mods) {
    if (DRY_RUN) { console.log(`WOULD REMOVE: ${title}`); continue; }

    const res = await origFetch(`https://api.bethesda.net/ugcmods/v2/content/${id}/preference`, {
      method: 'PUT',
      headers: {
        'authorization': `Bearer ${token}`,
        'x-bnet-key': bnetKey,
        'x-bnet-product': product,
        'content-type': 'application/json'
      },
      body: JSON.stringify({ preferences: { subscribe: false } })
    });

    if (res.ok) { ok++; console.log(`Removed: ${title}`); }
    else { failed++; console.warn(`FAILED (${res.status}): ${title}`); }
    await sleep(REQUEST_DELAY);
  }

  console.log(DRY_RUN
    ? 'Dry run done. Set DRY_RUN = false to remove.'
    : `Done. Removed ${ok}, failed ${failed} from ${game.name}. Refresh to check.`);
})();
