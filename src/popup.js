(() => {
  'use strict';
  const list = document.getElementById('list');
  const empty = document.getElementById('empty');
  const err = document.getElementById('err');
  const newTag = document.getElementById('newTag');
  const newColor = document.getElementById('newColor');
  const cornerSel = document.getElementById('corner');
  let colors = GCT.dict();
  let known = GCT.dict();
  let colorPicked = false; // only apply the Add form's color if the user actually chose one

  function showErr(msg) {
    err.textContent = msg;
    err.hidden = !msg;
  }

  async function load() {
    const [c, k, opt] = await Promise.all([GCT.loadColors(), GCT.loadKnown(), chrome.storage.sync.get('opt:corner')]);
    colors = c;
    known = k;
    cornerSel.value = opt['opt:corner'] === 'right' ? 'right' : 'left';
    render();
  }

  function render() {
    // Don't rebuild under an open color picker.
    if (document.activeElement && document.activeElement.type === 'color') return;
    const keys = new Set([...Object.keys(known), ...Object.keys(colors)]);
    const sorted = [...keys].sort((a, b) => a.localeCompare(b));
    list.textContent = '';
    empty.hidden = sorted.length > 0;
    for (const key of sorted) list.appendChild(row(key, known[key]?.label || key));
  }

  function paint(chip, bg) {
    chip.style.backgroundColor = bg;
    chip.style.color = GCT.textColorFor(bg);
  }

  async function guarded(fn) {
    try {
      showErr('');
      await fn();
    } catch (e) {
      showErr(`Couldn't save: ${e.message || e}`);
    }
  }

  function row(key, label) {
    const li = document.createElement('li');
    const chip = document.createElement('span');
    chip.className = 'chip';
    chip.textContent = label;
    chip.title = `#${label}`;
    const spacer = document.createElement('span');
    spacer.className = 'spacer';

    const color = document.createElement('input');
    color.type = 'color';
    color.setAttribute('aria-label', `Color for ${label}`);
    color.value = GCT.colorFor(key, colors);
    paint(chip, color.value);
    color.addEventListener('input', () => paint(chip, color.value));
    color.addEventListener('change', () => guarded(async () => {
      colors[key] = color.value.toLowerCase();
      await GCT.setColor(key, color.value);
      color.blur();
      render();
    }));

    li.append(chip, spacer, color);

    if (Object.hasOwn(colors, key)) {
      const reset = document.createElement('button');
      reset.className = 'link';
      reset.textContent = 'Reset';
      reset.title = 'Go back to the automatic color';
      reset.addEventListener('click', () => guarded(async () => {
        delete colors[key];
        await GCT.resetColor(key);
        render();
      }));
      li.append(reset);
    }

    const forget = document.createElement('button');
    forget.className = 'link danger';
    forget.textContent = 'Forget';
    forget.title = 'Remove from this list and drop its custom color. Events are not changed; the tag reappears if still used.';
    forget.addEventListener('click', () => guarded(async () => {
      const stored = await GCT.loadKnown(); // re-read so we don't overwrite tags recorded meanwhile
      delete stored[key];
      known = stored;
      delete colors[key];
      await Promise.all([chrome.storage.local.set({ known: stored }), GCT.resetColor(key)]);
      render();
    }));
    li.append(forget);
    return li;
  }

  newColor.addEventListener('input', () => { colorPicked = true; });

  document.getElementById('add').addEventListener('submit', (e) => {
    e.preventDefault();
    const raw = newTag.value.trim().replace(/^[#＃]+/, '');
    const { tags } = GCT.parse(`#${raw}`);
    if (!raw || tags.length !== 1 || tags[0].label !== raw.normalize('NFC').replace(/-+$/, '')) {
      showErr('Tags start with a letter, use letters, numbers, _ or - (no spaces), and are at least 2 characters (one is fine for CJK).');
      return;
    }
    guarded(async () => {
      const { key, label } = tags[0];
      const stored = await GCT.loadKnown();
      const isNew = !Object.hasOwn(stored, key) && !Object.hasOwn(colors, key);
      stored[key] = { ...(stored[key] || {}), label }; // re-adding with new capitalization updates it
      known = stored;
      const writes = [chrome.storage.local.set({ known: stored })];
      // New tag: store the chosen color. Existing tag: keep its color unless the picker was touched.
      if (colorPicked || isNew) {
        colors[key] = newColor.value.toLowerCase();
        writes.push(GCT.setColor(key, colors[key]));
      }
      await Promise.all(writes);
      newTag.value = '';
      colorPicked = false;
      render();
    });
  });

  cornerSel.addEventListener('change', () => guarded(() => chrome.storage.sync.set({ 'opt:corner': cornerSel.value })));

  // Stay in sync with calendar tabs recording new tags, and with other popups/devices.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.known) {
      const nv = changes.known.newValue;
      known = GCT.dict(nv && typeof nv === 'object' ? nv : null);
      render();
    } else if (area === 'sync') {
      let touched = false;
      if (changes['opt:corner']) cornerSel.value = changes['opt:corner'].newValue === 'right' ? 'right' : 'left';
      for (const [k, { newValue }] of Object.entries(changes)) {
        if (!k.startsWith(GCT.COLOR_PREFIX)) continue;
        const key = k.slice(GCT.COLOR_PREFIX.length);
        if (GCT.isHex(newValue)) colors[key] = newValue.toLowerCase(); else delete colors[key];
        touched = true;
      }
      if (touched) render();
    }
  });

  load().catch((e) => showErr(`Couldn't load: ${e.message || e}`));
})();
