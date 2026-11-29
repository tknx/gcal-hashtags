// Shared tag parsing + color storage. Loaded by both the content script and the popup.
// Exposes a single global: GCT.
// eslint-disable-next-line no-var
var GCT = (() => {
  'use strict';

  // A tag is "#" (or full-width "＃") + a letter, then letters/marks/numbers/_/-.
  // It must start the string or follow whitespace, so "C#" or "foo#bar" are not tags.
  // Starting with a letter keeps "#1", "#2024-25", "Apt #2B", "Lane #4A" as plain text;
  // requiring 2+ characters keeps "Court #B" as plain text. A single non-Latin character is
  // allowed, since one CJK character is a whole word ("#家", "#剣").
  const TAG_RE = /(^|\s)[#＃](\p{L}[\p{L}\p{M}\p{N}_-]*)/gu;
  const MIN_LEN = 2;
  const TRAILING_PUNCT = /^[.,;:!?)\]}…]/u;

  function cleanName(name) {
    const clean = name.replace(/-+$/, ''); // "#fencing-" -> "fencing"
    // Same rule as TAG_RE: a letter, then letters/marks/numbers/_/- (validates saved names too).
    if (!clean || !/^\p{L}[\p{L}\p{M}\p{N}_-]*$/u.test(clean)) return null;
    // One Latin letter ("#B", "#é") is too likely to be a room/court/grade; one CJK character is a word.
    if ([...clean].length < MIN_LEN && /^\p{Script=Latin}$/u.test(clean)) return null;
    return clean;
  }

  function keyOf(label) {
    return label.normalize('NFC').toLowerCase();
  }

  /** Parse a title into { title, tags: [{key, label}] }. key is NFC + lowercase. */
  function parse(text) {
    const src = String(text).normalize('NFC');
    const tags = [];
    const seen = new Set();
    let found = false;
    const stripped = src.replace(TAG_RE, (m, pre, name, offset, whole) => {
      const clean = cleanName(name);
      if (!clean) return m;
      found = true;
      const key = keyOf(clean);
      if (!seen.has(key)) {
        seen.add(key);
        tags.push({ key, label: clean });
      }
      // Keep exactly one separator: drop ours if the tag is followed by whitespace,
      // punctuation or the end of the string ("Practice #x." -> "Practice.").
      const rest = whole.slice(offset + m.length);
      const next = rest.charAt(0);
      if (!next || /\s/.test(next) || TRAILING_PUNCT.test(rest)) return '';
      return pre;
    });
    if (!found) return { title: String(text), tags };
    return { title: stripped.trim(), tags };
  }

  /** Quick check without allocating results. */
  function hasTag(text) {
    if (!text || (!text.includes('#') && !text.includes('＃'))) return false;
    for (const m of String(text).matchAll(TAG_RE)) if (cleanName(m[2])) return true;
    return false;
  }

  const PALETTE = [
    '#1a73e8', '#d93025', '#188038', '#e37400', '#9334e6',
    '#12a4af', '#e52592', '#5f6368', '#795548', '#3f51b5',
    '#689f38', '#c2185b',
  ];

  function defaultColor(key) {
    let h = 0;
    for (const ch of key) h = (Math.imul(h, 31) + ch.codePointAt(0)) >>> 0;
    return PALETTE[h % PALETTE.length];
  }

  const HEX_RE = /^#[0-9a-f]{6}$/i;
  function isHex(c) {
    return typeof c === 'string' && HEX_RE.test(c);
  }

  /** Black or white text, whichever has more contrast on the given background. */
  function textColorFor(hex) {
    const n = parseInt(hex.slice(1), 16);
    const lin = (v) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    const L = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
    // Contrast vs white, and vs #202124 (relative luminance ≈ 0.0152).
    return (1.05 / (L + 0.05)) >= ((L + 0.05) / 0.0652) ? '#ffffff' : '#202124';
  }

  // ---- storage ----
  // Colors: chrome.storage.sync, one item per tag ("c:<key>") so they follow you across machines.
  // Known tags (labels for the popup/autocomplete): chrome.storage.local "known" = { key: {label} }.
  // All maps are null-prototype objects so tags like "constructor" or "__proto__" behave.
  const COLOR_PREFIX = 'c:';
  const dict = (src) => Object.assign(Object.create(null), src || {});

  async function loadColors() {
    const all = await chrome.storage.sync.get(null);
    const out = dict();
    for (const [k, v] of Object.entries(all)) {
      if (k.startsWith(COLOR_PREFIX) && isHex(v)) out[k.slice(COLOR_PREFIX.length)] = v.toLowerCase();
    }
    return out;
  }

  function setColor(key, color) {
    if (!isHex(color)) return Promise.resolve();
    return chrome.storage.sync.set({ [COLOR_PREFIX + key]: color.toLowerCase() });
  }

  function resetColor(key) {
    return chrome.storage.sync.remove(COLOR_PREFIX + key);
  }

  function colorFor(key, colors) {
    const c = colors && Object.hasOwn(colors, key) ? colors[key] : null;
    return isHex(c) ? c : defaultColor(key);
  }

  async function loadKnown() {
    const { known } = await chrome.storage.local.get('known');
    return dict(known && typeof known === 'object' ? known : null);
  }

  return {
    parse, hasTag, keyOf, cleanName, defaultColor, textColorFor, isHex, colorFor, dict,
    loadColors, setColor, resetColor, loadKnown, COLOR_PREFIX,
  };
})();
