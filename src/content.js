// Content script for calendar.google.com.
// Finds event titles containing #hashtags, strips the hashtags from the displayed title,
// and renders them as colored chips. Adds a floating tag panel (filtering + tag views)
// and #tag autocomplete in event title inputs.
//
// DOM facts this relies on (checked against Google Calendar web, Nov 2026):
//   - Every rendered event has an outer element with [data-eventchip] and/or [data-eventid].
//     The schedule view nests an inner [data-eventid] (holding the title) inside [data-eventchip].
//   - In grid views the chip holds the visible title as one text node, plus an accessibility
//     summary text node like "5am to 7am, <title>, Calendar: X, <location>, ...".
//     We use that summary to identify which visible node is the title (", <title>," segment,
//     earliest position), and never modify the summary itself.
//   - Event details popup title: [role=dialog] [role=heading][aria-level="1"].
//   - Title inputs: input[aria-label="Title"] (full editor), input[aria-label="Add title"] (quick create).
// Google's obfuscated class names are deliberately not used.
(() => {
  'use strict';
  if (window.__gctLoaded) return;
  window.__gctLoaded = true;

  const ROOT_SEL = '[data-eventchip], [data-eventid]';
  const HEADING_SEL = '[role="dialog"] [role="heading"][aria-level="1"]';
  const SEARCH_PATH = /\/r\/search\b/;

  /** title text node -> { orig, stripped, tags } */
  const processed = new WeakMap();
  let colors = GCT.dict();
  let known = GCT.dict();
  let corner = 'left';
  const filter = { selected: new Set(), match: 'any', hide: false, fromView: false, fromViewQuery: null, fromViewAt: 0 };
  let dead = false;
  let darkPage = false; // cached; refreshed when the panel opens or a pass runs with it open
  let resizeTimer = null;
  const lifetime = new AbortController(); // aborting removes every page listener we added
  const L = (opts = {}) => ({ ...opts, signal: lifetime.signal });

  const alive = () => {
    if (dead) return false;
    try { if (chrome.runtime?.id) return true; } catch { /* context invalidated */ }
    teardown();
    return false;
  };

  // ---------- title discovery ----------

  function textNodes(scope) {
    const out = [];
    const w = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        const p = n.parentElement;
        if (!p) return NodeFilter.FILTER_REJECT;
        if (scope.matches(ROOT_SEL) && p.closest(HEADING_SEL)) return NodeFilter.FILTER_REJECT;
        // A tag-only title ("#fencing") is stripped to "", so keep nodes we're tracking.
        if (liveRec(n)) return NodeFilter.FILTER_ACCEPT;
        return n.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      },
    });
    let n;
    while ((n = w.nextNode())) out.push(n);
    return out;
  }

  /** The record for n if n currently shows our stripped text, else null. */
  function liveRec(n) {
    const r = processed.get(n);
    return r && n.nodeValue === r.stripped ? r : null;
  }

  /** Position of "<t>" in the summary as a comma-separated segment ("…, t," or "t, …" at the
   *  start, or the whole thing); -1 if absent. */
  function segmentPos(summary, t) {
    if (!t) return -1;
    if (summary === t || summary.startsWith(`${t},`)) return 0;
    let from = 0;
    for (;;) {
      const i = summary.indexOf(`, ${t}`, from);
      if (i < 0) return -1;
      const after = summary.charAt(i + 2 + t.length);
      if (after === ',' || after === '') return i;
      from = i + 1;
    }
  }

  /** Returns the text node holding this root's title, or null. */
  function findTitle(root) {
    // Schedule/search view: title is the first text inside a nested [data-eventid].
    // (Week view also nests an *empty* [data-eventid] in each chip, so only use one that has text.)
    for (const inner of root.querySelectorAll('[data-eventid]')) {
      const first = textNodes(inner)[0];
      if (first) return first;
    }

    const nodes = textNodes(root);
    if (!nodes.length) return null;
    // The summary is the longest node; we never treat it as the title.
    const eff = (n) => liveRec(n)?.orig ?? n.nodeValue;
    let summary = nodes[0];
    for (const n of nodes) if (eff(n).length > eff(summary).length) summary = n;
    const S = summary.nodeValue;
    let best = null;
    let bestPos = Infinity;
    for (const n of nodes) {
      if (n === summary) continue;
      const rec = liveRec(n);
      let pos = rec ? segmentPos(S, rec.orig) : -1;
      if (rec && pos < 0) {
        // Summary no longer has the tagged title: the event was renamed. Forget our record.
        processed.delete(n);
        pos = segmentPos(S, n.nodeValue);
      } else if (!rec) {
        pos = segmentPos(S, n.nodeValue);
      }
      if (pos >= 0 && pos < bestPos) { best = n; bestPos = pos; }
      if (pos === 0 && best === n) break;
    }
    if (best) return best;
    // No summary relationship (unknown layout): fall back only if exactly one node is tagged.
    const tagged = nodes.filter((n) => n !== summary && (liveRec(n) || GCT.hasTag(n.nodeValue)));
    return tagged.length === 1 ? tagged[0] : null;
  }

  // ---------- decoration ----------

  /** Strip tags from the node if needed; returns its record (or null if untagged). */
  function apply(n) {
    let rec = liveRec(n);
    if (rec) return rec;
    processed.delete(n);
    if (!GCT.hasTag(n.nodeValue)) return null;
    const parsed = GCT.parse(n.nodeValue);
    if (!parsed.tags.length) return null;
    rec = { orig: n.nodeValue, stripped: parsed.title, tags: parsed.tags };
    processed.set(n, rec);
    n.nodeValue = rec.stripped;
    return rec;
  }

  // ---------- rendering: CSS-drawn chips, no elements inserted into Google's markup ----------
  //
  // Google Calendar's renderer deletes any element it didn't create from an event box whenever
  // the event is clicked or re-rendered, but it keeps attributes and title text edits.
  // So we never insert elements there. Instead we set a data attribute on one of Google's
  // elements and a stylesheet we own draws the chips as an SVG image in that element's
  // ::after pseudo-element. Nothing for Google to remove, nothing to repair.
  //
  //   inline: title's parent element  [data-gct-i]::after  (soft chips, or colored dots when
  //           tight, right after the title)
  //   footer: box's visual container  [data-gct-f]::after  (soft chips along the bottom of tall boxes;
  //           dots instead when the box is too narrow for whole labels)
  //   block:  popup heading           [data-gct-b]::after  (solid chips on their own line)
  //   edge:   title's parent element  [data-gct-e]::after  (single-line box with no room even for
  //           dots after the title: dots pinned to the right end of the title line)
  //
  // Event boxes use "soft" chips: a pill tinted from the event's own color with a colored dot and
  // the label, so they read the same on any event color. Solid tag-colored chips are kept for the
  // popup, where there's room and nothing else competes.

  const FOOTER_MIN_HEIGHT = 44; // px; shorter boxes keep chips on the title line
  const FAMILY = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
  const STYLE = {
    inline: { size: 10.5, h: 15, padX: 6, gap: 3, dot: 6, dotGap: 4 },
    footer: { size: 10.5, h: 15, padX: 6, gap: 3, dot: 6, dotGap: 4 },
    block: { size: 13, h: 22, padX: 10, gap: 6 },
    dots: { h: 15, d: 8, gap: 3 },
    edge: { h: 15, d: 8, gap: 3 },
    fdots: { h: 15, d: 8, gap: 3 },
  };
  const SOFT = { inline: true, footer: true };
  const DOTS = { dots: true, edge: true, fdots: true };
  const ATTR = { inline: 'data-gct-i', footer: 'data-gct-f', block: 'data-gct-b', dots: 'data-gct-i', edge: 'data-gct-e', fdots: 'data-gct-f' };
  const ATTRS = [...new Set(Object.values(ATTR))];
  const MARK_SEL = '[data-gct-i], [data-gct-f], [data-gct-b], [data-gct-e], [data-gct-fbg], [data-gct-ebg]';

  let chipSheet = null; // <style> we own, in <head>; rules go in via insertRule (no re-parse)
  const rules = new Map(); // rule key -> { id, layout }
  const cssRules = []; // every rule text inserted, replayed if the <style> is ever re-attached
  let ruleSeq = 0;
  const MAX_RULES = 600; // past this (resizes, color edits), start over and re-decorate
  const measureCtx = document.createElement('canvas').getContext('2d');

  function sheet() {
    if (!chipSheet) {
      chipSheet = document.createElement('style');
      chipSheet.id = 'gct-chip-style';
    }
    if (!chipSheet.isConnected) {
      (document.head || document.documentElement).appendChild(chipSheet);
      // A re-attached <style> gets a fresh, empty CSSOM sheet: replay our rules into it.
      for (const css of cssRules) insert(css, false);
    }
    return chipSheet;
  }

  function insert(css, remember = true) {
    const sh = sheet().sheet;
    try {
      if (sh) sh.insertRule(css, sh.cssRules.length);
      else chipSheet.appendChild(document.createTextNode(css));
    } catch (e) { console.warn('[gcal-hashtags] bad rule', e); }
    if (remember) cssRules.push(css);
  }

  /** Drop every generated rule and re-decorate everything (bounded memory). */
  function resetRules() {
    rules.clear(); byId.clear(); bgRules.clear(); edgeBgRules.clear(); cssRules.length = 0; ruleSeq = 0;
    if (chipSheet) { chipSheet.remove(); chipSheet = null; }
    for (const el of document.querySelectorAll(MARK_SEL)) {
      for (const at of [...ATTRS, 'data-gct-fbg', 'data-gct-ebg']) el.removeAttribute(at);
    }
    needFull = true;
  }

  const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
  const graphemes = (t) => (segmenter ? [...segmenter.segment(t)].map((x) => x.segment) : [...t]);
  const xml = (t) => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

  /** "rgb(a, b, c)", "rgba(...)" or "#rrggbb" -> [r, g, b] (null if unreadable or transparent). */
  function rgbOf(c) {
    if (!c) return null;
    let m = /^#([0-9a-f]{6})$/i.exec(c);
    if (m) { const n = parseInt(m[1], 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
    m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+%?))?/.exec(c);
    if (!m) return null;
    if (m[4] !== undefined && parseFloat(m[4]) === 0) return null;
    return [+m[1], +m[2], +m[3]];
  }
  const hex = (rgb) => `#${rgb.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')}`;
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  function luminance(rgb) {
    const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
  }

  /** Soft-chip pill and label colors for chips drawn on top of background `bg`. */
  function softColors(bg) {
    const rgb = rgbOf(bg) || [255, 255, 255];
    const L = luminance(rgb);
    if (L > 0.6) return { pill: hex(mix(rgb, [0, 0, 0], 0.08)), fg: '#3c4043' }; // white page, pale event
    if (L < 0.04) return { pill: hex(mix(rgb, [255, 255, 255], 0.14)), fg: '#e8eaed' }; // dark page
    const pill = mix(rgb, [0, 0, 0], 0.24);
    return { pill: hex(pill), fg: GCT.textColorFor(hex(pill)) };
  }

  /** Lay out chips (wrapping at maxW) and build an SVG. Returns { uri, w, h, boxes }. */
  function layoutChips(tags, mode, maxW, bg) {
    const st = STYLE[mode];
    const boxes = [];
    let parts;
    let w = 0, h = st.h;
    if (DOTS[mode]) {
      // Colored dots only: no labels, never wraps.
      let x = 0;
      parts = tags.map((t) => {
        const cx = x + st.d / 2;
        boxes.push({ x, y: 0, w: st.d, tag: t, label: t.label });
        x += st.d + st.gap;
        return `<circle cx="${cx + 0.5}" cy="${st.h / 2}" r="${st.d / 2 - 0.5}" fill="${GCT.colorFor(t.key, colors)}" stroke="rgba(0,0,0,0.28)" stroke-width="1"/>`;
      });
      w = Math.max(0, x - st.gap) + 1;
    } else {
      const soft = !!SOFT[mode];
      const lead = soft ? st.dot + st.dotGap : 0; // dot before the label
      if (measureCtx) measureCtx.font = `500 ${st.size}px ${FAMILY}`;
      const textW = (t) => (measureCtx ? measureCtx.measureText(t).width : t.length * st.size * 0.6);
      let x = 0, y = 0;
      for (const t of tags) {
        let label = t.label;
        // Ellipsize a single tag that wouldn't fit the box width on its own.
        if (Number.isFinite(maxW) && textW(label) + lead + st.padX * 2 > maxW) {
          // Trim whole graphemes so we never split a surrogate pair or a combining mark.
          const g = graphemes(label);
          while (g.length > 1 && textW(`${g.join('')}…`) + lead + st.padX * 2 > maxW) g.pop();
          label = `${g.join('')}…`;
        }
        const cw = Math.ceil(textW(label)) + lead + st.padX * 2;
        // Footer and popup strips wrap to new rows; inline chips stay on one line.
        if ((mode === 'footer' || mode === 'block') && x > 0 && x + cw > maxW) { x = 0; y += st.h + st.gap; }
        boxes.push({ x, y, w: cw, tag: t, label });
        x += cw + st.gap;
        w = Math.max(w, x - st.gap);
      }
      h = y + st.h;
      const sc = soft ? softColors(bg) : null;
      const font = `font-family='${FAMILY.replace(/"/g, '')}' font-size="${st.size}" font-weight="500"`;
      parts = boxes.map(({ x: bx, y: by, w: bw, tag, label }) => {
        const color = GCT.colorFor(tag.key, colors);
        const r = st.h / 2;
        if (soft) {
          const cx = bx + st.padX - 1 + st.dot / 2;
          return `<rect x="${bx}" y="${by}" width="${bw}" height="${st.h}" rx="${r}" fill="${sc.pill}"/>`
            + `<circle cx="${cx}" cy="${by + st.h / 2}" r="${st.dot / 2}" fill="${color}" stroke="${sc.fg}" stroke-opacity="0.55" stroke-width="1"/>`
            + `<text x="${bx + st.padX - 1 + lead}" y="${by + st.h / 2}" dy="0.35em" fill="${sc.fg}" ${font}>${xml(label)}</text>`;
        }
        const fg = GCT.textColorFor(color);
        return `<rect x="${bx + 0.5}" y="${by + 0.5}" width="${bw - 1}" height="${st.h - 1}" rx="${r - 0.5}" fill="${color}" stroke="rgba(0,0,0,0.12)"/>`
          + `<text x="${bx + bw / 2}" y="${by + st.h / 2}" dy="0.35em" text-anchor="middle" fill="${fg}" ${font}>${xml(label)}</text>`;
      });
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${parts.join('')}</svg>`;
    return { uri: `data:image/svg+xml,${encodeURIComponent(svg)}`, w, h, boxes };
  }

  /** Ensure a CSS rule exists for this chip set in this mode; returns its id. */
  function ruleFor(tags, mode, maxW, flush = false, bg = '') {
    const sig = tags.map((t) => `${t.label}:${GCT.colorFor(t.key, colors)}`).join('|');
    const key = `${mode}|${maxW}|${flush}|${SOFT[mode] ? bg : ''}|${sig}`;
    let r = rules.get(key);
    if (r) return r.id;
    return makeRule(tags, mode, maxW, flush, key, bg);
  }

  function chipWidth(tags, mode, maxW, bg) {
    return layoutChips(tags, mode, maxW, bg).w;
  }

  function makeRule(tags, mode, maxW, flush, key, bg) {
    const L = layoutChips(tags, mode, maxW, bg);
    const id = String(++ruleSeq);
    const a = ATTR[mode];
    const img = `url("${L.uri}") no-repeat`;
    let css;
    if (mode === 'inline' || mode === 'dots') {
      css = `[${a}="${id}"]::after{content:"";display:inline-block;width:${L.w}px;height:${L.h}px;margin-left:${flush ? 0 : 5}px;vertical-align:middle;background:${img};}`;
    } else if (mode === 'edge') {
      // No `top`: the box keeps its static position, i.e. the title's own line, so it never
      // lands on the time line below. Its height is that line's, with the dots centered in it.
      css = `[${a}="${id}"]::after{content:"";position:absolute;right:3px;z-index:1;width:${L.w}px;height:${L.h}px;height:1lh;padding-left:5px;pointer-events:none;background:${img} right center;}`;
    } else if (mode === 'footer' || mode === 'fdots') {
      css = `[${a}="${id}"]::after{content:"";position:absolute;left:0;right:0;bottom:0;z-index:1;height:${L.h + 7}px;pointer-events:none;background:${img} 4px 3px;}`;
    } else {
      css = `[${a}="${id}"]::after{content:"";display:block;width:${L.w}px;height:${L.h}px;margin:6px 0 2px;cursor:pointer;background:${img};}`;
    }
    insert(css);
    rules.set(key, { id, layout: L });
    byId.set(`${mode}:${id}`, L);
    return id;
  }
  const byId = new Map(); // "mode:id" -> layout (for popup chip clicks)

  /** Edge dots sit on the bar's own color so they cover the end of the (clipped) title. */
  const edgeBgRules = new Map(); // color -> id
  function edgeBgRuleFor(color) {
    let id = edgeBgRules.get(color);
    if (id) return id;
    id = String(edgeBgRules.size + 1);
    edgeBgRules.set(color, id);
    insert(`[data-gct-e][data-gct-ebg="${id}"]::after{background-color:${color};}`);
    return id;
  }

  /** Footer strips are painted in the event's own color so they cover overflowing text. */
  const bgRules = new Map(); // "color|radius" -> id
  function bgRuleFor(color, radius) { // radius = "<bottom-right> <bottom-left>"
    const key = `${color}|${radius}`;
    let id = bgRules.get(key);
    if (id) return id;
    id = String(bgRules.size + 1);
    bgRules.set(key, id);
    insert(`[data-gct-f][data-gct-fbg="${id}"]::after{background-color:${color};border-radius:0 0 ${radius};}`);
    return id;
  }

  /** Set attr=value on el (only if changed); clear our marks on other elements in scope. */
  function mark(scope, el, attr, value, extra) {
    const marked = [...scope.querySelectorAll(MARK_SEL)];
    if (scope.matches(MARK_SEL)) marked.push(scope);
    for (const m of marked) {
      if (m === el) continue;
      if (scope.matches(ROOT_SEL) && m.closest(HEADING_SEL)) continue;
      for (const at of ATTRS) m.removeAttribute(at);
      m.removeAttribute('data-gct-fbg');
      m.removeAttribute('data-gct-ebg');
    }
    if (!el) return;
    for (const at of ATTRS) if (at !== attr && el.hasAttribute(at)) el.removeAttribute(at);
    if (el.getAttribute(attr) !== value) el.setAttribute(attr, value);
    for (const [name, v] of [['data-gct-fbg', extra && extra.fbg], ['data-gct-ebg', extra && extra.ebg]]) {
      if (v) { if (el.getAttribute(name) !== v) el.setAttribute(name, v); }
      else if (el.hasAttribute(name)) el.removeAttribute(name);
    }
  }

  /** The element whose ::after draws the footer strip: the box's visual container. */
  function footerHost(root, titleNode) {
    for (let el = titleNode.parentElement; el && el !== root; el = el.parentElement) {
      if (el.parentElement === root) return el;
    }
    return null;
  }

  /** All layout/style reads for a root, done before any DOM writes in the pass. */
  /** The OUTERMOST ancestor (title -> root) that clips overflow, and the first opaque background.
   *  Measured: the spans right around the title shrink-wrap it and clip too, so the space that
   *  actually limits the line is the outermost clipping box (e.g. the whole all-day bar). */
  function lineInfo(root, n) {
    let clip = null, bg = null;
    for (let e = n.parentElement; e && e !== root.parentElement; e = e.parentElement) {
      const cs = getComputedStyle(e);
      // The ::after must anchor to the event box itself: bail if anything in between would
      // become its containing block instead.
      if (e !== root && (cs.position !== 'static' || cs.transform !== 'none' || /paint|layout|strict|content/.test(cs.contain))) return null;
      if (cs.overflow !== 'visible') clip = e;
      if (!bg && cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent') bg = cs.backgroundColor;
    }
    if (!clip) return null;
    // Width of the title as it will read once stripped (estimate if not stripped yet).
    const range = document.createRange();
    range.selectNodeContents(n);
    let textW = range.getBoundingClientRect().width;
    const rec = liveRec(n);
    if (!rec && GCT.hasTag(n.nodeValue)) {
      const stripped = GCT.parse(n.nodeValue).title;
      textW *= n.nodeValue.length ? stripped.length / n.nodeValue.length : 0;
    }
    const left = range.getBoundingClientRect().left - clip.getBoundingClientRect().left;
    return { room: clip.clientWidth - Math.max(0, left) - 4, textW, bg: bg || pageBg() };
  }

  function pageBg() {
    for (const el of [document.body, document.documentElement]) {
      const c = el && getComputedStyle(el).backgroundColor;
      if (c && c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent') return c;
    }
    return '#ffffff';
  }

  function readGeometry(root) {
    const height = root.offsetHeight;
    if (height < FOOTER_MIN_HEIGHT) {
      const n = findTitle(root);
      const line = n && getComputedStyle(root).position === 'absolute' && (liveRec(n) || GCT.hasTag(n.nodeValue))
        ? lineInfo(root, n) : null;
      // What the title-line chips are drawn on: the event's own fill, else the page.
      let bg = line && line.bg;
      if (!bg) { const c = getComputedStyle(root).backgroundColor; bg = rgbOf(c) ? c : pageBg(); }
      return { footer: false, width: root.offsetWidth, line, bg };
    }
    const cs = getComputedStyle(root);
    // Footer strips need a positioned box with a plain fill; striped (declined/tentative)
    // or patterned boxes keep chips inline rather than getting a mismatched solid bar.
    const footer = cs.position === 'absolute' && (!cs.backgroundImage || cs.backgroundImage === 'none')
      && cs.backgroundColor !== 'rgba(0, 0, 0, 0)';
    const bg = rgbOf(cs.backgroundColor) ? cs.backgroundColor : pageBg();
    return { footer, width: root.offsetWidth, bg,
      radius: `${cs.borderBottomRightRadius} ${cs.borderBottomLeftRadius}` };
  }

  const isMonthView = () => /\/r\/month(\/|$)/.test(location.pathname);

  function decorateRoot(root, seen, geo) {
    const n = findTitle(root);
    const rec = n ? apply(n) : null;
    if (!rec) {
      mark(root, null);
    } else {
      const host = geo.footer ? footerHost(root, n) : null;
      if (isMonthView()) {
        // Month view is too dense for chips: titles stay clean, tags still drive the filter.
        mark(root, null);
      } else if (host) {
        const maxW = Math.max(40, Math.floor((geo.width - 8) / 8) * 8);
        // Narrow box (e.g. overlapping events side by side): labels that would be cut to a
        // letter or two read worse than plain dots, so show dots instead.
        const cut = layoutChips(rec.tags, 'footer', maxW, geo.bg).boxes.some((b) => b.label !== b.tag.label);
        const id = cut ? ruleFor(rec.tags, 'fdots', maxW) : ruleFor(rec.tags, 'footer', maxW, false, geo.bg);
        const fbg = bgRuleFor(geo.bg, geo.radius);
        mark(root, host, ATTR.footer, id, { fbg });
      } else {
        // Tag-only title: no gap before the chips. Clamp to the box so one long tag can't spill out.
        const maxW = geo.width ? Math.max(40, Math.floor((geo.width - 8) / 8) * 8) : Infinity;
        const flush = rec.stripped === '';
        const line = geo.line;
        const used = line ? line.textW + (flush ? 0 : 5) : 0;
        // Labeled chips if they fit after the title, else colored dots, else dots pinned to the
        // right end of the title line (over the clipped end of a long title).
        if (!line || used + chipWidth(rec.tags, 'inline', maxW, geo.bg) <= line.room) {
          mark(root, n.parentElement, ATTR.inline, ruleFor(rec.tags, 'inline', maxW, flush, geo.bg));
        } else if (used + chipWidth(rec.tags, 'dots', maxW) <= line.room) {
          mark(root, n.parentElement, ATTR.dots, ruleFor(rec.tags, 'dots', maxW, flush));
        } else {
          mark(root, n.parentElement, ATTR.edge, ruleFor(rec.tags, 'edge', maxW), { ebg: edgeBgRuleFor(line.bg) });
        }
      }
      for (const t of rec.tags) seen.set(t.key, t.label);
    }
    const keys = new Set();
    if (rec) for (const t of rec.tags) keys.add(t.key);
    setRootTags(root, keys);
  }

  const headingWidth = new WeakMap(); // read in the layout-read phase of run()
  function decorateHeading(h, seen) {
    const n = textNodes(h)[0];
    const rec = n ? apply(n) : null;
    if (!rec) { mark(h, null); return; }
    const id = ruleFor(rec.tags, 'block', headingWidth.get(h) || 400);
    mark(h, h, ATTR.block, id);
    for (const t of rec.tags) seen.set(t.key, t.label);
  }

  /** Popup chips are drawn by CSS, so map a click on the heading's chip line to a tag.
   *  The ::after block shows up in the heading's getClientRects() as its own box of exactly
   *  the chip-line height (verified in Chrome), which works for tag-only titles too. */
  document.addEventListener('click', (e) => {
    if (dead) return;
    const h = e.target instanceof Element && e.target.closest('[data-gct-b]');
    if (!h) return;
    const lay = byId.get(`block:${h.getAttribute(ATTR.block)}`);
    if (!lay) return;
    // The ::after block is the last box in the heading; take the last rect of exactly its height.
    let strip = [...h.getClientRects()].reverse().find((r) => r.width >= 8 && Math.abs(r.height - lay.h) < 1.5);
    if (!strip) {
      // Heading isn't display:inline in this dialog variant: the chips sit at the bottom of its box.
      const b = h.getBoundingClientRect();
      strip = { left: b.left, top: b.bottom - lay.h };
    }
    const x = e.clientX - strip.left, y = e.clientY - strip.top;
    const hit = lay.boxes.find((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + STYLE.block.h);
    if (!hit) return;
    e.preventDefault();
    e.stopPropagation();
    openTagView(hit.tag, h.closest('[role="dialog"]'));
  }, L({ capture: true }));

  function setRootTags(root, keys) {
    if (!root.hasAttribute('data-gct-root')) root.setAttribute('data-gct-root', '');
    const v = [...keys].sort().join(' ');
    if ((root.getAttribute('data-gct-tags') || '') !== v) {
      if (v) root.setAttribute('data-gct-tags', v);
      else root.removeAttribute('data-gct-tags');
    }
  }

  // ---------- filtering (one generated stylesheet; survives Google rewriting className) ----------

  let filterStyle = null;
  let filterSig = '';
  function applyFilter() {
    const sel = [...filter.selected].sort();
    const sig = `${sel.join(' ')}|${filter.match}|${filter.hide}`;
    if (sig === filterSig) return;
    filterSig = sig;
    if (!filterStyle) {
      filterStyle = document.createElement('style');
      filterStyle.id = 'gct-filter-style';
      (document.head || document.documentElement).appendChild(filterStyle);
    }
    if (!sel.length) { filterStyle.textContent = ''; return; }
    const not = (k) => `:not([data-gct-tags~="${CSS.escape(k)}"])`;
    const selectors = filter.match === 'all'
      ? sel.map((k) => `[data-gct-root]${not(k)}`)
      : [`[data-gct-root]${sel.map(not).join('')}`];
    const rule = filter.hide ? 'display: none !important;' : 'opacity: 0.15 !important;';
    filterStyle.textContent = `${selectors.join(',\n')} { ${rule} }`;
  }

  // ---------- main pass (incremental) ----------

  let needFull = true;
  const dirty = new Set();

  function outermostRoot(el) {
    let r = el.closest(ROOT_SEL);
    if (!r) return null;
    for (let p = r.parentElement && r.parentElement.closest(ROOT_SEL); p; p = p.parentElement && p.parentElement.closest(ROOT_SEL)) r = p;
    return r;
  }

  function collectRoots() {
    const roots = new Set();
    if (needFull) {
      for (const el of document.querySelectorAll(ROOT_SEL)) {
        if (!(el.parentElement && el.parentElement.closest(ROOT_SEL))) roots.add(el);
      }
    } else {
      for (const node of dirty) {
        const el = node.nodeType === 1 ? node : node.parentElement;
        if (!el || !el.isConnected) continue;
        const r = outermostRoot(el);
        if (r) roots.add(r);
        else for (const c of el.querySelectorAll(ROOT_SEL)) {
          if (!(c.parentElement && c.parentElement.closest(ROOT_SEL))) roots.add(c);
        }
      }
    }
    needFull = false;
    dirty.clear();
    return roots;
  }

  function run() {
    if (!alive()) return;
    const q = SEARCH_PATH.test(location.pathname) ? new URLSearchParams(location.search).get('q') : null;
    const settling = Date.now() - (filter.fromViewAt || 0) < 2500; // our own navigation in flight
    if (filter.fromView && !settling && (q == null || GCT.keyOf(q) !== GCT.keyOf(filter.fromViewQuery || ''))) {
      // Left the tag view, or ran a different search: drop the tag view's filter.
      filter.selected.clear();
      filter.hide = false;
      filter.fromView = false;
    }
    if (rules.size > MAX_RULES) resetRules(); // before collecting, so this pass redraws everything
    const seen = new Map();
    const fullPass = needFull;
    const roots = [...collectRoots()];
    // Read layout for all roots first, then write, to avoid layout thrashing.
    const headings = [...document.querySelectorAll(HEADING_SEL)];
    const geo = roots.map(readGeometry);
    for (const h of headings) headingWidth.set(h, Math.max(120, Math.floor((h.parentElement?.clientWidth || 400) / 8) * 8));
    if (panel.isOpen() || fullPass) darkPage = pageIsDark(); // full passes catch theme switches
    roots.forEach((r, i) => decorateRoot(r, seen, geo[i]));
    for (const h of headings) decorateHeading(h, seen);
    if (chipSheet && !chipSheet.isConnected) sheet();
    applyFilter();
    rememberTags(seen);
    panel.refresh();
    // Everything queued since the pass began was caused by our own writes (JS is single-threaded),
    // so drop it instead of running a second, no-op pass.
    observer.takeRecords();
  }

  let scheduled = false;
  function schedule() {
    if (scheduled || dead) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      try { run(); } catch (e) { console.warn('[gcal-hashtags]', e); }
    });
  }

  const isOurNode = (n) => n.nodeType === 1 && !!n.id?.startsWith('gct-');

  // Run synchronously inside the observer callback. MutationObserver callbacks are microtasks,
  // so this happens before the browser paints: when Google re-renders an event (e.g. on click)
  // and drops our chips or restores the raw "#tag" title, we put them back in the same frame,
  // with no visible flash. Our own DOM writes queue one more callback, which is a no-op.
  // Guard: if something keeps fighting us, fall back to once-per-frame updates.
  let syncRuns = 0;
  let syncResetQueued = false;
  function runNow() {
    if (dead) return;
    if (++syncRuns > 25) { schedule(); return; }
    if (!syncResetQueued) {
      syncResetQueued = true;
      setTimeout(() => { syncRuns = 0; syncResetQueued = false; }, 0);
    }
    try { run(); } catch (e) { console.warn('[gcal-hashtags]', e); }
  }

  const observer = new MutationObserver((records) => {
    let any = false;
    for (const r of records) {
      if (r.type === 'attributes') {
        // Only style/class changes on event boxes we decorate matter (recolor, drag-resize, RSVP stripes).
        if (r.target.hasAttribute && r.target.hasAttribute('data-gct-tags')) { dirty.add(r.target); any = true; }
        continue;
      }
      if (r.type === 'childList') {
        // Skip records that only *add* our own nodes. Removals of our nodes still count:
        // that's Google tearing out a chip container during a re-render, which needs repair.
        if (!r.removedNodes.length && r.addedNodes.length && [...r.addedNodes].every(isOurNode)) continue;
        const t = r.target.nodeType === 1 ? r.target : r.target.parentElement;
        if (t && t.id && t.id.startsWith('gct-')) continue; // our own <style> elements growing
        for (const a of r.addedNodes) if (!isOurNode(a)) dirty.add(a);
      }
      dirty.add(r.target);
      any = true;
    }
    if (any) runNow();
  });

  // ---------- persistence of seen tags ----------

  let rememberTimer = null;
  const pendingKnown = new Map(); // only newly discovered tags; never rewrite the whole cache
  function rememberTags(seen) {
    for (const [key, label] of seen) {
      if (!Object.hasOwn(known, key)) { known[key] = { label }; pendingKnown.set(key, label); }
    }
    if (!pendingKnown.size || rememberTimer) return;
    rememberTimer = setTimeout(async () => {
      rememberTimer = null;
      if (!alive()) return;
      try {
        // Merge with storage so we don't clobber what another tab or the popup recorded.
        const stored = await GCT.loadKnown();
        let changed = false;
        for (const [k, label] of pendingKnown) if (!Object.hasOwn(stored, k)) { stored[k] = { label }; changed = true; }
        pendingKnown.clear();
        if (changed) await chrome.storage.local.set({ known: stored });
      } catch (e) { console.warn('[gcal-hashtags] save failed', e); }
    }, 1500);
  }

  // ---------- tag views ----------

  function accountBase() {
    const m = location.pathname.match(/^\/calendar\/u\/(\d+)/);
    return m ? `/calendar/u/${m[1]}` : '/calendar';
  }

  let navSeq = 0;
  /** Open the tag view. `fromDialog` is the event-details dialog whose chip was clicked, if any. */
  function openTagView(tag, fromDialog = null) {
    // Google's search ignores "#", so it returns every event mentioning the word;
    // the filter then narrows the results to events actually tagged with it.
    const seq = ++navSeq;
    filter.selected = new Set([tag.key]);
    filter.match = 'any';
    filter.hide = true;
    filter.fromView = true;
    filter.fromViewQuery = tag.label;
    filter.fromViewAt = Date.now();
    const url = `${accountBase()}/r/search?q=${encodeURIComponent(tag.label)}`;
    const startUrl = location.pathname + location.search;
    const go = () => {
      // In-app navigation (no full reload), the same way Calendar's router reacts to history changes.
      history.pushState(null, '', url);
      window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
      needFull = true;
      schedule();
    };
    // When the settle window ends, re-check once, so a stale tag filter can't linger if nothing
    // else on the page changes afterwards.
    setTimeout(() => { if (seq === navSeq) schedule(); }, 2600);
    // Measured: if the event-details popup is still open, Google restores the URL it was opened from
    // when the popup closes, undoing the navigation. So close THAT popup (only when the click came
    // from its chips; never an editor dialog, which could drop a draft) with its own Close button.
    const close = fromDialog && [...fromDialog.querySelectorAll('button, [role="button"]')]
      .find((b) => /^close$/i.test(b.getAttribute('aria-label') || ''));
    const afterClose = (tries = 0) => {
      if (seq !== navSeq) return;
      if (close && fromDialog.isConnected && fromDialog.querySelector('[role="heading"]') && tries < 32) {
        setTimeout(() => afterClose(tries + 1), 25); // up to ~800ms
        return;
      }
      go();
      // If Google still put the popup's original URL back, navigate once more; never override a
      // navigation the user made in the meantime.
      setTimeout(() => {
        if (seq === navSeq && filter.fromView && location.pathname + location.search === startUrl) go();
      }, 1200);
    };
    if (close) close.click();
    afterClose();
  }

  /** Follow Calendar's own theme (not the OS setting) by sampling the page background. */
  function pageIsDark() {
    for (const el of [document.body, document.documentElement]) {
      const m = el && getComputedStyle(el).backgroundColor.match(/\d+(\.\d+)?/g);
      if (m && (m.length < 4 || Number(m[3]) > 0)) {
        const [r, g, b] = m.map(Number);
        return 0.2126 * r + 0.7152 * g + 0.0722 * b < 110;
      }
    }
    return false;
  }

  // Color writes are debounced (some platforms fire change repeatedly while dragging; sync quota is
  // 120 writes/min). Pending writes are per tag and flushed when the page goes away.
  const pendingColors = new Map();
  let colorTimer = null;
  function flushColors() {
    clearTimeout(colorTimer);
    colorTimer = null;
    if (!pendingColors.size || !alive()) return;
    const batch = {};
    for (const [k, v] of pendingColors) batch[GCT.COLOR_PREFIX + k] = v;
    pendingColors.clear();
    chrome.storage.sync.set(batch).catch((e) => console.warn('[gcal-hashtags]', e));
  }
  function queueColorWrite(key, color) {
    pendingColors.set(key, color);
    clearTimeout(colorTimer);
    colorTimer = setTimeout(flushColors, 300);
  }
  window.addEventListener('pagehide', flushColors, L());

  // ---------- floating panel (shadow DOM, isolated from Google's CSS) ----------

  const panel = (() => {
    const host = document.createElement('div');
    host.id = 'gct-panel-host';
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        :host { all: initial; }
        * { box-sizing: border-box; font-family: "Google Sans", Roboto, system-ui, sans-serif; }
        .fab { position: fixed; bottom: 16px; z-index: 2147483000;
          width: 32px; height: 32px; border-radius: 16px; border: none; cursor: pointer;
          background: #fff; color: #3c4043; font-size: 16px; font-weight: 600; opacity: .85;
          box-shadow: 0 1px 3px rgba(60,64,67,.3), 0 4px 8px 3px rgba(60,64,67,.15); }
        .fab:hover, .fab:focus-visible, .fab.on { opacity: 1; }
        .fab.on { background: #1a73e8; color: #fff; }
        .badge { position: absolute; top: -4px; right: -4px; min-width: 16px; height: 16px; padding: 0 4px;
          border-radius: 8px; background: #d93025; color: #fff; font-size: 10px; line-height: 16px; }
        .pane { position: fixed; bottom: 56px; z-index: 2147483000; width: 300px; max-height: 60vh;
          display: none; flex-direction: column; background: #fff; color: #202124; border-radius: 12px;
          box-shadow: 0 1px 3px rgba(60,64,67,.3), 0 4px 8px 3px rgba(60,64,67,.15); font-size: 13px; }
        .left .fab, .left .pane { left: 16px; }
        .right .fab, .right .pane { right: 16px; }
        .pane.open { display: flex; }
        header { padding: 12px 14px 8px; font-weight: 600; font-size: 14px; display: flex; align-items: center; }
        header span { flex: 1; }
        .opts { padding: 0 14px 8px; display: flex; gap: 12px; color: #5f6368; flex-wrap: wrap; }
        .opts label { display: flex; align-items: center; gap: 4px; cursor: pointer; }
        ul { list-style: none; margin: 0; padding: 4px 6px 10px; overflow-y: auto; }
        li { display: flex; align-items: center; gap: 8px; padding: 4px 8px; border-radius: 8px; }
        li:hover { background: #f1f3f4; }
        .chip { padding: 1px 8px; border-radius: 999px; font-weight: 500; font-size: 12px; white-space: nowrap;
          overflow: hidden; text-overflow: ellipsis; max-width: 150px; }
        .grow { flex: 1; min-width: 0; display: flex; align-items: center; }
        input[type=color] { width: 26px; height: 22px; padding: 0; border: 1px solid #dadce0; border-radius: 4px;
          background: none; cursor: pointer; }
        button.link { border: none; background: none; color: #1a73e8; cursor: pointer; font-size: 12px; padding: 2px 4px; }
        button.link:hover { text-decoration: underline; }
        .empty { padding: 4px 14px 14px; color: #5f6368; }
        .note { color: #80868b; font-size: 11px; margin-left: 6px; white-space: nowrap; }
        .dark .fab { background: #3c4043; color: #e8eaed; }
        .dark .fab.on { background: #8ab4f8; color: #202124; }
        .dark .pane { background: #2d2e30; color: #e8eaed; }
        .dark .opts, .dark .empty { color: #bdc1c6; }
        .dark li:hover { background: #3c4043; }
        .dark button.link { color: #8ab4f8; }
        .dark input[type=color] { border-color: #5f6368; }
      </style>
      <div class="wrap left">
        <button class="fab" aria-label="Tag filter" aria-expanded="false" aria-controls="pane" title="Tag filter">#<span class="badge" hidden aria-hidden="true"></span></button>
        <div class="pane" id="pane" role="region" aria-label="Tag filter">
          <header><span>Tags</span><button class="link clear">Clear filter</button></header>
          <div class="opts">
            <label><input type="checkbox" class="hide"> Hide non-matching</label>
            <label><input type="checkbox" class="all"> Match all selected</label>
          </div>
          <ul></ul>
          <div class="empty" hidden>No #tags in this view.</div>
        </div>
      </div>`;
    const $ = (s) => shadow.querySelector(s);
    const wrap = $('.wrap'), fab = $('.fab'), pane = $('.pane'), list = $('ul'), empty = $('.empty'), badge = $('.badge');
    const rows = new Map(); // key -> li

    const isOpen = () => pane.classList.contains('open');
    function setOpen(open) {
      if (open) darkPage = pageIsDark();
      pane.classList.toggle('open', open);
      fab.setAttribute('aria-expanded', String(open));
      if (open) refresh();
    }
    fab.addEventListener('click', () => setOpen(!isOpen()));
    $('.clear').addEventListener('click', () => { filter.selected.clear(); filter.fromView = false; changed(); });
    $('.hide').addEventListener('change', (e) => { filter.hide = e.target.checked; filter.fromView = false; changed(); });
    $('.all').addEventListener('change', (e) => { filter.match = e.target.checked ? 'all' : 'any'; filter.fromView = false; changed(); });
    shadow.addEventListener('keydown', (e) => { if (e.key === 'Escape' && isOpen()) { setOpen(false); fab.focus(); } });

    function changed() { applyFilter(); refresh(); }

    function tagsInView() {
      const m = new Map();
      for (const el of document.querySelectorAll('[data-gct-tags]')) {
        for (const k of el.getAttribute('data-gct-tags').split(' ')) {
          if (!m.has(k)) m.set(k, Object.hasOwn(known, k) && known[k]?.label ? known[k].label : k);
        }
      }
      return m;
    }

    function refresh() {
      if (dead) return;
      if (!host.isConnected) document.documentElement.appendChild(host);
      wrap.className = `wrap ${corner}${darkPage ? ' dark' : ''}`;
      const on = filter.selected.size > 0;
      fab.classList.toggle('on', on);
      badge.hidden = !on;
      badge.textContent = String(filter.selected.size);
      fab.setAttribute('aria-label', on ? `Tag filter (${filter.selected.size} active)` : 'Tag filter');
      $('.hide').checked = filter.hide;
      $('.all').checked = filter.match === 'all';
      if (!isOpen()) return;

      const inView = tagsInView();
      const want = new Map(inView);
      for (const k of filter.selected) {
        if (!want.has(k)) want.set(k, Object.hasOwn(known, k) && known[k]?.label ? known[k].label : k);
      }
      const keys = [...want.keys()].sort((a, b) => a.localeCompare(b));
      for (const [k, li] of rows) if (!want.has(k)) { li.remove(); rows.delete(k); }
      // Insert missing rows in order without moving existing ones (moving would blur focus).
      keys.forEach((k, i) => {
        if (rows.has(k)) return;
        const li = makeRow(k, want.get(k));
        rows.set(k, li);
        const nextKey = keys.slice(i + 1).find((x) => rows.has(x) && rows.get(x).isConnected);
        list.insertBefore(li, nextKey ? rows.get(nextKey) : null);
      });
      for (const k of keys) updateRow(rows.get(k), k, want.get(k), !inView.has(k));
      empty.hidden = keys.length > 0;
    }

    function makeRow(key, label) {
      const li = document.createElement('li');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.setAttribute('aria-label', `Filter to ${label}`);
      cb.addEventListener('change', () => {
        if (cb.checked) filter.selected.add(key); else filter.selected.delete(key);
        filter.fromView = false;
        changed();
      });
      const grow = document.createElement('span');
      grow.className = 'grow';
      const chip = document.createElement('span');
      chip.className = 'chip';
      chip.textContent = label;
      const note = document.createElement('span');
      note.className = 'note';
      note.textContent = 'not in view';
      grow.append(chip, note);
      const color = document.createElement('input');
      color.type = 'color';
      color.setAttribute('aria-label', `Color for ${label}`);
      color.addEventListener('input', () => paint(chip, color.value));
      color.addEventListener('change', () => {
        colors[key] = color.value.toLowerCase();
        needFull = true;
        schedule();
        queueColorWrite(key, colors[key]);
      });
      const view = document.createElement('button');
      view.className = 'link';
      view.textContent = 'View';
      view.setAttribute('aria-label', `Show all ${label} events`);
      li._gct = { cb, chip, note, color, view, label };
      view.addEventListener('click', () => openTagView({ key, label: li._gct.label }));
      li.append(cb, grow, color, view);
      return li;
    }

    function updateRow(li, key, label, offscreen) {
      const { cb, chip, note, color, view } = li._gct;
      if (li._gct.label !== label) {
        li._gct.label = label;
        chip.textContent = label;
        cb.setAttribute('aria-label', `Filter to ${label}`);
        color.setAttribute('aria-label', `Color for ${label}`);
        view.setAttribute('aria-label', `Show all ${label} events`);
      }
      const sel = filter.selected.has(key);
      if (cb.checked !== sel) cb.checked = sel;
      note.hidden = !offscreen;
      const c = GCT.colorFor(key, colors);
      if (shadow.activeElement !== color) {
        if (color.value !== c) color.value = c;
        paint(chip, c);
      }
    }

    function paint(chip, bg) {
      chip.style.backgroundColor = bg;
      chip.style.color = GCT.textColorFor(bg);
    }

    return { refresh, host, isOpen };
  })();

  // ---------- autocomplete in event title inputs ----------

  const autocomplete = (() => {
    const TITLE_SEL = 'input[aria-label="Title"], input[aria-label="Add title"], input[placeholder="Add title"]';
    const TOKEN_RE = /(^|\s)[#＃]([\p{L}\p{M}\p{N}_-]*)$/u;
    const MAX = 8;

    const host = document.createElement('div');
    host.id = 'gct-ac-host';
    // Keep pointer events on the menu from reaching Google's "click outside closes dialog" handlers.
    for (const t of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click']) {
      host.addEventListener(t, (e) => e.stopPropagation());
    }
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        :host { all: initial; }
        .menu { position: fixed; z-index: 2147483001; min-width: 180px; max-width: 320px; padding: 4px 0;
          background: #fff; border-radius: 8px; display: none;
          box-shadow: 0 1px 3px rgba(60,64,67,.3), 0 4px 8px 3px rgba(60,64,67,.15);
          font: 13px "Google Sans", Roboto, system-ui, sans-serif; color: #202124; }
        .menu.open { display: block; }
        .item { display: flex; align-items: center; gap: 8px; padding: 5px 12px; cursor: pointer; }
        .item[aria-selected="true"] { background: #e8f0fe; }
        .chip { padding: 1px 8px; border-radius: 999px; font-weight: 500; font-size: 12px; white-space: nowrap;
          overflow: hidden; text-overflow: ellipsis; max-width: 260px; }
        .hint { padding: 4px 12px 2px; color: #80868b; font-size: 11px; }
        .menu.dark { background: #2d2e30; color: #e8eaed; }
        .menu.dark .item[aria-selected="true"] { background: #394457; }
        .menu.dark .hint { color: #9aa0a6; }
      </style>
      <div class="menu" role="listbox" aria-label="Tag suggestions"></div>`;
    const menu = shadow.querySelector('.menu');

    let input = null;
    let items = [];
    let active = 0;
    let token = null; // { start, end } of "#query" in input.value

    const isTitleInput = (el) => el instanceof HTMLInputElement && el.matches(TITLE_SEL);

    function allTags() {
      const m = new Map();
      // Skip anything the current parser wouldn't accept (e.g. "2b" saved by an older version).
      for (const k of Object.keys(known)) if (GCT.cleanName(known[k]?.label || k)) m.set(k, known[k]?.label || k);
      for (const k of Object.keys(colors)) if (!m.has(k) && GCT.cleanName(k)) m.set(k, k);
      return m;
    }

    function update(el) {
      if (dead || !isTitleInput(el) || el.selectionStart !== el.selectionEnd) return close();
      const caret = el.selectionStart;
      const m = el.value.slice(0, caret).match(TOKEN_RE);
      if (!m) return close();
      const q = GCT.keyOf(m[2]);
      const all = allTags();
      // If what's typed is already a complete known tag, still offer longer ones (#swim -> #swimteam),
      // but highlight nothing, so Enter saves the event as typed. ↓ then Enter/Tab picks a longer tag.
      const exact = !!q && all.has(q);
      const start = caret - m[2].length - 1;
      const used = new Set(GCT.parse(el.value.slice(0, start) + ' ' + el.value.slice(caret)).tags.map((t) => t.key));
      const pool = [...all].filter(([k]) => !used.has(k) && k !== q);
      const starts = pool.filter(([k]) => k.startsWith(q)).sort();
      const contains = q ? pool.filter(([k]) => !k.startsWith(q) && k.includes(q)).sort() : [];
      items = [...starts, ...contains].slice(0, MAX).map(([key, label]) => ({ key, label }));
      if (!items.length) return close();
      input = el;
      token = { start, end: caret };
      active = exact ? -1 : 0;
      render();
      position();
    }

    function render() {
      menu.textContent = '';
      items.forEach((t, i) => {
        const row = document.createElement('div');
        row.className = 'item';
        row.setAttribute('role', 'option');
        row.setAttribute('aria-selected', String(i === active));
        const chip = document.createElement('span');
        chip.className = 'chip';
        chip.textContent = t.label;
        const bg = GCT.colorFor(t.key, colors);
        chip.style.backgroundColor = bg;
        chip.style.color = GCT.textColorFor(bg);
        row.appendChild(chip);
        // mousedown + preventDefault keeps focus in the title input.
        row.addEventListener('mousedown', (e) => { e.preventDefault(); accept(i); });
        row.addEventListener('mousemove', () => setActive(i));
        menu.appendChild(row);
      });
      const hint = document.createElement('div');
      hint.className = 'hint';
      hint.textContent = '↑↓ choose · Tab/Enter insert · Esc dismiss';
      menu.appendChild(hint);
      if (!host.isConnected) document.documentElement.appendChild(host);
      menu.classList.toggle('dark', pageIsDark());
      menu.classList.add('open');
    }

    function setActive(i) {
      if (i === active) return;
      active = i;
      menu.querySelectorAll('.item').forEach((row, j) => row.setAttribute('aria-selected', String(j === i)));
    }

    function position() {
      const r = input.getBoundingClientRect();
      const h = menu.offsetHeight;
      const below = r.bottom + 4;
      menu.style.left = `${Math.max(4, Math.min(r.left, window.innerWidth - menu.offsetWidth - 4))}px`;
      menu.style.top = `${below + h > window.innerHeight ? Math.max(4, r.top - h - 4) : below}px`;
    }

    function close() {
      menu.classList.remove('open');
      input = null;
      items = [];
      token = null;
    }

    function accept(i) {
      const t = items[i];
      const el = input;
      const tok = token;
      if (!t || !el || !tok) return close();
      close();
      const v = el.value;
      // If the caret was mid-word ("#fen|cing"), replace the whole word.
      const partial = v.slice(tok.end).match(/^[\p{L}\p{M}\p{N}_-]*/u)[0];
      const end = tok.end + partial.length;
      const after = v.slice(end);
      const insert = `#${t.label}${after.startsWith(' ') ? '' : ' '}`;
      el.focus();
      el.setSelectionRange(tok.start, end);
      // execCommand keeps the input's undo history and fires a native input event that
      // Google's form picks up. Fall back to the native value setter if it's unavailable.
      if (!document.execCommand('insertText', false, insert)) {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v.slice(0, tok.start) + insert + after);
        const caret = tok.start + insert.length;
        el.setSelectionRange(caret, caret);
        el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: insert }));
      }
    }

    // Capture phase so Enter/Tab/arrows/Escape don't reach Google (Enter would save the event).
    window.addEventListener('keydown', (e) => {
      if (dead || !input || e.target !== input || !menu.classList.contains('open')) return;
      if (e.isComposing || e.keyCode === 229) return; // IME composition owns these keys
      if (e.ctrlKey || e.metaKey || e.altKey) { close(); return; } // e.g. Cmd+Enter saves
      const k = e.key;
      if (k === 'ArrowDown' || k === 'ArrowUp') {
        const from = active < 0 ? (k === 'ArrowDown' ? -1 : 0) : active;
        setActive((from + (k === 'ArrowDown' ? 1 : -1) + items.length) % items.length);
      } else if ((k === 'Enter' || k === 'Tab') && !e.shiftKey) {
        if (active < 0) { close(); return; } // complete tag typed, nothing chosen: let Google have the key
        accept(active);
      } else if (k === 'Escape') {
        close();
      } else {
        return;
      }
      e.preventDefault();
      e.stopImmediatePropagation();
    }, L({ capture: true }));

    document.addEventListener('input', (e) => {
      if (!isTitleInput(e.target)) return;
      if (e.isComposing) return; // wait for compositionend
      update(e.target);
    }, L({ capture: true }));
    document.addEventListener('compositionend', (e) => { if (isTitleInput(e.target)) update(e.target); }, L({ capture: true }));
    document.addEventListener('keyup', (e) => {
      if (isTitleInput(e.target) && /^(ArrowLeft|ArrowRight|Home|End)$/.test(e.key)) update(e.target);
    }, L({ capture: true }));
    document.addEventListener('click', (e) => {
      if (isTitleInput(e.target)) update(e.target);
      else if (input && e.target !== host) close();
    }, L({ capture: true }));
    document.addEventListener('focusout', (e) => { if (e.target === input) close(); }, L({ capture: true }));
    window.addEventListener('resize', () => { if (input) position(); }, L());
    window.addEventListener('scroll', () => { if (input) position(); }, L({ capture: true }));

    return { close, host };
  })();

  // ---------- teardown (extension reloaded/updated while this page was open) ----------

  function teardown() {
    if (dead) return;
    dead = true;
    observer.disconnect();
    lifetime.abort();
    clearTimeout(rememberTimer);
    clearTimeout(resizeTimer);
    clearTimeout(colorTimer);
    try { chrome.storage.onChanged.removeListener(onStorageChanged); } catch { /* context gone */ }
    autocomplete.close();
    panel.host.remove();
    autocomplete.host.remove();
    filterStyle?.remove();
    chipSheet?.remove();
    // Restore Google's original titles and remove our attributes.
    for (const el of document.querySelectorAll('[data-gct-root], [data-gct-b]')) {
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let n;
      while ((n = w.nextNode())) {
        const rec = processed.get(n);
        if (rec && n.nodeValue === rec.stripped) n.nodeValue = rec.orig;
      }
    }
    for (const el of document.querySelectorAll(`${MARK_SEL}, [data-gct-root]`)) {
      for (const at of ['data-gct-i', 'data-gct-f', 'data-gct-b', 'data-gct-e', 'data-gct-fbg', 'data-gct-ebg', 'data-gct-root', 'data-gct-tags']) el.removeAttribute(at);
    }
    document.documentElement.removeAttribute('data-gct-version');
  }

  // ---------- developer hooks (unpacked installs only) ----------
  // Store installs have update_url; unpacked (Load unpacked) ones don't.
  try {
    const mf = chrome.runtime.getManifest();
    document.documentElement.setAttribute('data-gct-version', mf.version);
    if (!('update_url' in mf)) {
      // window.postMessage({ type: 'gct-dev-reload' }, '*') from the page reloads the extension from disk.
      window.addEventListener('message', (e) => {
        if (e.source === window && e.data && e.data.type === 'gct-dev-reload' && alive()) {
          chrome.runtime.sendMessage({ type: 'gct-dev-reload' }).catch(() => {});
        }
      }, L());
    }
  } catch { /* context gone */ }

  // ---------- boot ----------

  function onStorageChanged(changes, area) {
    if (dead) return;
    if (area === 'sync') {
      let touched = false;
      for (const [k, { newValue }] of Object.entries(changes)) {
        if (k === 'opt:corner') { corner = newValue === 'right' ? 'right' : 'left'; touched = true; continue; }
        if (!k.startsWith(GCT.COLOR_PREFIX)) continue;
        const key = k.slice(GCT.COLOR_PREFIX.length);
        if (GCT.isHex(newValue)) colors[key] = newValue.toLowerCase(); else delete colors[key];
        touched = true;
      }
      if (touched) { needFull = true; schedule(); }
    } else if (area === 'local' && changes.known) {
      const nv = changes.known.newValue;
      known = GCT.dict(nv && typeof nv === 'object' ? nv : null);
      panel.refresh();
    }
  }
  chrome.storage.onChanged.addListener(onStorageChanged);

  // Footer chips wrap to the box width, so re-lay them out when the window size changes.
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { needFull = true; schedule(); }, 150);
  }, L());

  (async () => {
    try {
      const [c, k, opt] = await Promise.all([GCT.loadColors(), GCT.loadKnown(), chrome.storage.sync.get('opt:corner')]);
      colors = c;
      known = k;
      corner = opt['opt:corner'] === 'right' ? 'right' : 'left';
    } catch (e) { console.warn('[gcal-hashtags] load failed', e); }
    darkPage = pageIsDark();
    observer.observe(document.documentElement, {
      childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['style', 'class'],
    });
    needFull = true;
    schedule();
  })();
})();
