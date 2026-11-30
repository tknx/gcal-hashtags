const { JSDOM } = require('jsdom');
const fs = require('fs');
const path = require('path');
const SRC = path.join(__dirname, '..', 'src') + path.sep;
const html = `<!doctype html><html><head></head><body>
<div id="timed" data-eventchip data-eventid="A1"><div>5am to 7:30am, Practice #Fencing #kids, Calendar: Fencing, Gym, Court #B, </div>
 <div id="vis" aria-hidden="true"><div><div><span><span id="t1">Practice #Fencing #kids</span></span></div><div>5 – 7:30am</div><div id="loc">Gym, Court #B</div></div></div><div data-eventid="A1"></div></div>
<div id="mtimed" data-eventchip data-eventid="A5"><div role="button"><span aria-hidden="true"><span>5:45am</span><span id="t5">Practice #swim.</span></span><span>5:45am to 7:30am, Practice #swim., Calendar: X</span></div></div>
<div id="allday" data-eventchip data-eventid="A2"><div role="button"><span aria-hidden="true"><span id="t2">Thanksgiving #family</span></span><span id="s2">All day, Thanksgiving #family, Calendar: Family</span><span></span></div></div>
<div id="locOnly" data-eventchip data-eventid="A6"><div role="button"><span aria-hidden="true"><span>Lesson</span><span>Room #B</span></span><span>All day, Lesson, Room #B</span></div></div>
<div id="plain" data-eventchip data-eventid="A3"><div role="button"><span aria-hidden="true"><span>Seed #1 C# meeting #2024-25</span></span><span>All day, Seed #1 C# meeting #2024-25</span></div></div>
<div id="agenda" role="presentation" data-eventchip data-eventid="A4"><div role="gridcell">All day</div><div role="gridcell"><div role="button" data-eventid="A4" id="ag">Swim meet #swim #team</div><div>Pool #3 lane #B</div></div></div>
<div id="tagonly" data-eventchip data-eventid="A7"><div role="button"><span aria-hidden="true"><span id="t7">#fencing</span></span><span>All day, #fencing, Calendar: X</span></div></div>
<div id="striped" data-eventchip data-eventid="A8"><div>5am to 7am, Maybe #swim, Calendar: X</div><div id="svis" aria-hidden="true"><span id="t8">Maybe #swim</span></div></div>
<div id="apt" data-eventchip data-eventid="A9"><div role="button"><span aria-hidden="true"><span id="t9">Visit Apt #2B</span></span><span>All day, Visit Apt #2B, Calendar: X</span></div></div>
<div role="dialog"><div><span role="heading" aria-level="1" id="h">Swim meet #swim #team</span></div><div>desc #notatag</div></div>
<div role="dialog"><input aria-label="Add title" id="in"></div>
</body></html>`;
const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://calendar.google.com/calendar/u/1/r/week' });
const w = dom.window;
w.CSS = { escape: (s) => s.replace(/["\\]/g, '\\$&') };
const store = { sync: { 'c:fencing': '#ff0000' }, local: { known: { coaching: { label: 'Coaching' }, fencing: { label: 'fencing' }, 'fencing-kids': { label: 'fencing-kids' }, swimteam: { label: 'swimteam' } } } };
// Storage mock that notifies onChanged listeners like Chrome does.
const listeners = new Set();
const notify = (n, changes) => { for (const f of listeners) f(changes, n); };
const area = (n) => ({
  get: async (k) => k === null ? { ...store[n] } : (typeof k === 'string' ? { [k]: store[n][k] } : {}),
  set: async (o) => {
    const changes = {};
    for (const [k, v] of Object.entries(JSON.parse(JSON.stringify(o)))) { changes[k] = { oldValue: store[n][k], newValue: v }; store[n][k] = v; }
    notify(n, changes);
  },
  remove: async (k) => { const old = store[n][k]; delete store[n][k]; notify(n, { [k]: { oldValue: old } }); },
});
w.chrome = { runtime: { id: 'x' }, storage: { sync: area('sync'), local: area('local'), onChanged: { addListener: (f) => listeners.add(f), removeListener: (f) => listeners.delete(f) } } };
w.document.execCommand = () => false;
const tall = w.document.getElementById('timed'); tall.style.position = 'absolute'; tall.style.backgroundColor = 'rgb(239, 108, 0)';
Object.defineProperty(tall, 'offsetHeight', { get: () => 100 }); Object.defineProperty(tall, 'offsetWidth', { get: () => 120 });
const striped = w.document.getElementById('striped'); striped.style.position = 'absolute'; striped.style.backgroundColor = 'rgb(255, 255, 255)';
striped.style.backgroundImage = 'repeating-linear-gradient(45deg, red, blue)';
Object.defineProperty(striped, 'offsetHeight', { get: () => 100 });
let rafCount = 0; const origRaf = w.requestAnimationFrame.bind(w); w.requestAnimationFrame = (f) => { rafCount++; return origRaf(f); };
w.eval(fs.readFileSync(SRC + 'tags.js', 'utf8') + '\n' + fs.readFileSync(SRC + 'content.js', 'utf8'));
const tick = (ms = 60) => new Promise(r => setTimeout(r, ms));
const micro = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); };
const $ = (s) => w.document.querySelector(s);
const fv = (el) => el.firstChild.nodeValue;
// Rules are added with insertRule, so read the CSSOM (not the <style> text).
const css = () => { const el = w.document.getElementById('gct-chip-style'); return el && el.sheet ? [...el.sheet.cssRules].map((r) => r.cssText.replace(/\s+/g, ' ')).join('\n') : ''; };
const ruleFor = (attr, id) => css().split('\n').find(l => l.startsWith(`[${attr}="${id}"]`)) || '';
const svgLabels = (rule) => [...decodeURIComponent(rule).matchAll(/>([^<>]+)<\/text>/g)].map(m => m[1]).join(',');
const assert = (c, m) => { if (!c) { console.log('FAIL', m); process.exitCode = 1; } else console.log('ok  ', m); };
(async () => {
  await tick(); await tick();
  // Nothing inserted into Google's markup
  const ours = [...w.document.body.querySelectorAll('*')].filter(e => /^gct-/.test(e.id) || /gct-/.test(e.className || ''));
  assert(ours.length === 0, 'no elements inserted into page body markup');
  // week timed: footer on visual container
  assert(fv($('#t1')) === 'Practice', 'title stripped');
  const fid = $('#vis').getAttribute('data-gct-f');
  assert(fid && svgLabels(ruleFor('data-gct-f', fid)) === 'Fencing,kids', 'footer rule draws Fencing,kids');
  assert(/#ff0000/.test(decodeURIComponent(ruleFor('data-gct-f', fid))), 'custom color in SVG');
  assert($('#vis').hasAttribute('data-gct-fbg') && /background-color: ?rgb\(239, 108, 0\)/.test(css()), 'footer painted in event color');
  { const fr = decodeURIComponent(ruleFor('data-gct-f', fid));
    assert(/<rect[^>]*fill="#b65200"/.test(fr) && (fr.match(/<circle/g) || []).length === 2, 'footer: soft pills tinted from the event color, one dot per tag');
    const br = decodeURIComponent(ruleFor('data-gct-b', $('#h').getAttribute('data-gct-b')));
    assert(!/<circle/.test(br), 'popup keeps solid chips (no dots)'); }
  assert($('#loc').textContent === 'Gym, Court #B' && $('#timed').firstElementChild.textContent.includes('#Fencing'), 'location + summary untouched');
  // inline
  assert(fv($('#t5')) === 'Practice.' && svgLabels(ruleFor('data-gct-i', $('#t5').getAttribute('data-gct-i'))) === 'swim', 'month timed inline');
  assert(fv($('#t2')) === 'Thanksgiving' && $('#t2').hasAttribute('data-gct-i'), 'allday inline');
  assert(!$('#locOnly [data-gct-i]') && !$('#plain [data-gct-i]'), 'no false tags');
  assert(fv($('#ag')) === 'Swim meet' && $('#ag').hasAttribute('data-gct-i') && $('#agenda').getAttribute('data-gct-tags') === 'swim team', 'agenda');
  // heading block
  assert(fv($('#h')) === 'Swim meet' && svgLabels(ruleFor('data-gct-b', $('#h').getAttribute('data-gct-b'))) === 'swim,team', 'popup heading block');
  // narrow inline box with several tags: must stay one 15px row (no multi-row inline block)
  { const r = $('#agenda'); Object.defineProperty(r, 'offsetWidth', { get: () => 60, configurable: true });
    $('#ag').firstChild.nodeValue = 'Swim meet #swim #team #extra'; await micro();
    const rule = ruleFor('data-gct-i', $('#ag').getAttribute('data-gct-i'));
    assert(/height: ?15px/.test(rule), 'inline chips never wrap to extra rows'); }
  const G = w.GCT;
  assert(G.parse('Visit Apt #2B').tags.length === 0 && G.parse('Lane #4A Court #B').tags.length === 0, 'parse: #2B/#4A/#B are not tags');
  assert(G.parse('x #A12 y').tags[0]?.key === 'a12', 'parse: letter-first alphanumerics are tags');
  assert(fv($('#t7')) === '' && $('#t7').getAttribute('data-gct-i') && $('#tagonly').getAttribute('data-gct-tags') === 'fencing', 'tag-only title keeps chips + filterable');
  await micro(); await tick();
  assert($('#tagonly').getAttribute('data-gct-tags') === 'fencing' && $('#t7').hasAttribute('data-gct-i'), 'tag-only title stable on next pass');
  assert($('#t8').hasAttribute('data-gct-i') && !$('#svis').hasAttribute('data-gct-f'), 'striped box: inline, no solid footer');
  assert(fv($('#t9')) === 'Visit Apt #2B' && !$('#apt').hasAttribute('data-gct-tags'), 'Apt #2B untouched');
  // month view: no chips or dots, but titles are still cleaned and tags still filterable
  { const back = w.location.pathname;
    w.history.pushState(null, '', '/calendar/u/0/r/month');
    $('#t5').firstChild.nodeValue = 'Practice #swim.'; await micro();
    assert(fv($('#t5')) === 'Practice.' && !$('#t5').hasAttribute('data-gct-i') && !$('#t5').hasAttribute('data-gct-e'), 'month view: title cleaned, no chips');
    w.history.pushState(null, '', back);
    $('#t5').firstChild.nodeValue = 'Practice #swim.'; await micro();
    assert($('#t5').hasAttribute('data-gct-i'), 'other views: chips come back'); }
  // Click churn: Google strips foreign elements & rewrites class/style -> nothing of ours to lose
  $('#timed').className = 'selected'; $('#timed').setAttribute('style', 'position:absolute;background-color: rgb(239, 108, 0)');
  await micro();
  assert($('#vis').getAttribute('data-gct-f') === fid && fv($('#t1')) === 'Practice', 'survives class/style rewrite');
  // Google restores raw title text: re-stripped before paint, no rAF needed
  const r0 = rafCount; $('#t1').firstChild.nodeValue = 'Practice #Fencing #kids'; await micro();
  assert(fv($('#t1')) === 'Practice' && rafCount === r0, 'raw title re-stripped before paint');
  // rename to untagged: marks cleared
  $('#timed').firstElementChild.textContent = '5am to 7:30am, Practice, Calendar: Fencing, ';
  $('#t1').firstChild.nodeValue = 'Practice'; await micro();
  assert(!$('#vis').hasAttribute('data-gct-f') && !$('#timed').hasAttribute('data-gct-tags'), 'rename clears marks');
  // new tag
  $('#timed').firstElementChild.textContent = '5am to 7:30am, New #swim, Calendar: Fencing, ';
  $('#t1').textContent = 'New #swim'; await micro();
  assert(fv($('#t1')) === 'New' && svgLabels(ruleFor('data-gct-f', $('#vis').getAttribute('data-gct-f'))) === 'swim', 'retag');
  // style element removed by someone: restored
  $('#gct-chip-style').remove(); await micro(); await tick();
  assert($('#gct-chip-style')?.isConnected, 'chip stylesheet restored');
  // idle: no loop
  await tick(300); const r1 = rafCount; await tick(400);
  assert(rafCount - r1 <= 1, 'idle, no render loop');
  // popup chip click -> tag view (mock geometry)
  // Chrome reports the ::after block as its own client rect of exactly the chip-line height.
  $('#h').getClientRects = () => [{ left: 10, top: 0, bottom: 28, right: 100, width: 90, height: 28 }, { left: 10, top: 34, bottom: 56, right: 400, width: 390, height: 22 }, { left: 10, top: 58, bottom: 58, right: 10, width: 0, height: 22 }];
  let pushed = ''; w.history.pushState = (s, t, u) => { pushed = u; };
  $('#h').dispatchEvent(new w.MouseEvent('click', { bubbles: true, clientX: 15, clientY: 40 }));
  assert(/\/calendar\/u\/1\/r\/search\?q=swim$/.test(pushed), 'popup chip click opens tag view: ' + pushed);
  // tag-only popup title: strip is still found (no text rects needed)
  pushed = '';
  const h = $('#h'); h.firstChild.nodeValue = '#swim'; await micro();
  assert(fv(h) === '' && h.hasAttribute('data-gct-b'), 'tag-only popup heading decorated');
  h.getClientRects = () => [{ left: 10, top: 0, bottom: 0, right: 10, width: 0, height: 0 }, { left: 10, top: 6, bottom: 28, right: 400, width: 390, height: 22 }];
  h.dispatchEvent(new w.MouseEvent('click', { bubbles: true, clientX: 14, clientY: 10 }));
  assert(/q=swim$/.test(pushed), 'tag-only popup chip click opens tag view');
  // let the tag view's navigation settle window (2.5s) pass
  const skipTime = () => { const now = w.Date.now.bind(w.Date); const off = 5000; w.Date.now = () => now() + off; };
  skipTime(); await micro(); await tick();
  // filter
  await tick();
  const sh = w.document.getElementById('gct-panel-host').shadowRoot;
  sh.querySelector('.fab').click(); await tick();
  sh.querySelector('.hide').click();
  [...sh.querySelectorAll('li')].find(l => l.textContent.startsWith('swim')).querySelector('input[type=checkbox]').click(); await tick();
  const op = (s) => w.getComputedStyle($(s)).display;
  assert(op('#allday') === 'none' && op('#agenda') !== 'none', 'filter hides non-matching');
  sh.querySelector('.clear').click(); await tick();
  assert(op('#allday') !== 'none', 'filter cleared');
  // autocomplete still fine
  const inp = $('#in'); const ac = () => w.document.getElementById('gct-ac-host')?.shadowRoot;
  inp.focus(); inp.value = 'Lesson #co'; inp.setSelectionRange(10, 10); inp.dispatchEvent(new w.Event('input', { bubbles: true }));
  inp.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  assert(inp.value === 'Lesson #Coaching ', 'autocomplete');
  // legacy tag saved by an older parser ("2b") is never suggested
  await w.chrome.storage.local.set({ known: { ...store.local.known, '2b': { label: '2b' }, swim: { label: 'swim' } } });
  { const v = 'x #'; inp.focus(); inp.value = v; inp.setSelectionRange(v.length, v.length); inp.dispatchEvent(new w.Event('input', { bubbles: true })); }
  assert(![...ac().querySelectorAll('.item')].some(i => i.textContent === '2b'), 'invalid legacy tag not suggested');
  { const ev = new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }); inp.dispatchEvent(ev); }
  // prefix tags: #swim is known AND #swimteam exists
  const typeIn = (v) => { inp.focus(); inp.value = v; inp.setSelectionRange(v.length, v.length); inp.dispatchEvent(new w.Event('input', { bubbles: true })); };
  const keyIn = (k) => { let saw = false; const f = () => saw = true; inp.addEventListener('keydown', f); inp.dispatchEvent(new w.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); inp.removeEventListener('keydown', f); return saw; };
  typeIn('Meet #swim');
  const opts = [...ac().querySelectorAll('.item')].map(i => i.textContent);
  assert(opts.includes('swimteam') && !ac().querySelector('[aria-selected="true"]'), 'exact #swim still offers #swimteam, nothing preselected');
  assert(keyIn('Enter') && inp.value === 'Meet #swim', 'Enter on exact tag goes to Google (save)');
  typeIn('Meet #swim'); keyIn('ArrowDown'); keyIn('Enter');
  assert(inp.value === 'Meet #swimteam ', '↓ + Enter picks #swimteam');
  // forgotten tags are not resurrected by the remember timer
  delete store.local.known.coaching;
  $('#t2').firstChild.nodeValue = 'Thanksgiving #newtag';
  [...$('#allday').querySelectorAll('span')].find(x => x.textContent.startsWith('All day')).textContent = 'All day, Thanksgiving #newtag, Calendar: Family';
  await micro(); await tick(1700);
  assert(store.local.known.newtag && !store.local.known.coaching, 'remember writes only new tags (Forget sticks)');
  // panel picks up a relabel from the popup without any calendar mutation
  sh.querySelector('.fab').click(); await tick();
  sh.querySelector('.fab').click(); await tick();
  await w.chrome.storage.local.set({ known: { ...store.local.known, team: { label: 'Team' } } });
  assert([...sh.querySelectorAll('li .chip')].some(c => c.textContent === 'Team'), 'open panel shows the new label after a relabel');
  // long tag is ellipsized to the box width
  const lay = svgLabels(ruleFor('data-gct-f', (() => { $('#timed').firstElementChild.textContent = '5am to 7:30am, Plan #quarter-end-budget-review-session, Calendar: X, '; $('#t1').textContent = 'Plan #quarter-end-budget-review-session'; return null; })()) || '');
  await micro();
  const fr2 = decodeURIComponent(ruleFor('data-gct-f', $('#vis').getAttribute('data-gct-f')));
  assert(svgLabels(fr2) === '' && (fr2.match(/<circle/g) || []).length === 1, 'tag too long for the box: footer shows a dot, not a cut label');
  // tag view: a different search drops the tag-view filter; the same search keeps it
  {
    let url = '';
    w.history.pushState = (st, t, u) => { url = u; dom.reconfigure({ url: 'https://calendar.google.com' + u }); };
    $('#h').getClientRects = () => [{ left: 10, top: 0, bottom: 28, right: 100, width: 90, height: 28 }, { left: 10, top: 34, bottom: 56, right: 400, width: 390, height: 22 }];
    $('#h').dispatchEvent(new w.MouseEvent('click', { bubbles: true, clientX: 15, clientY: 40 }));
    await micro(); await tick();
    assert(/r\/search\?q=/.test(url) && w.getComputedStyle($('#allday')).display === 'none', 'tag view applies hide filter');
    $('#t5').appendChild(w.document.createTextNode('')); await micro(); await tick();
    assert(w.getComputedStyle($('#allday')).display === 'none', 'same search keeps the tag-view filter');
    skipTime();
    dom.reconfigure({ url: 'https://calendar.google.com/calendar/u/1/r/search?q=other' });
    $('#t5').appendChild(w.document.createTextNode('x')); await micro(); await tick();
    assert(w.getComputedStyle($('#allday')).display !== 'none', 'a different search drops the tag-view filter');
    dom.reconfigure({ url: 'https://calendar.google.com/calendar/u/1/r/week' });
  }
  // teardown restores
  w.chrome.runtime = {}; $('#t5').firstChild.nodeValue = 'Practice.'; // poke a mutation
  $('#mtimed').appendChild(w.document.createElement('i')); await micro(); await tick();
 assert(fv($('#t5')) === 'Practice #swim.' && !w.document.querySelector('[data-gct-i],[data-gct-f],[data-gct-b],[data-gct-root]') && !$('#gct-chip-style'), 'teardown restores titles, removes marks');
  console.log('done');
})();
