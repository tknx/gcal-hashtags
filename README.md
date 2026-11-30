# Hashtags for Google Calendar

A Chrome extension (Manifest V3) that turns `#hashtags` in Google Calendar event titles into colored tag chips.

> [!WARNING]
> **This extension is vibe-coded.** No human wrote any of its code.
>
> - **Built by:** Claude Opus 5.5 (medium effort), in a single Claude chat session. Claude wrote all the code and tests, inspected Google Calendar's live page structure, and tested every feature in a real browser.
> - **Reviewed by:** Google Gemini, set to "Neon High" in the Gemini app, which reviewed the code over several rounds. Claude checked each finding against the code and the live page before fixing it or rejecting it with reasons.
> - **Directed by:** a human ([tknx](https://github.com/tknx)), who set the requirements, chose between options and tried it out, but didn't write or line-by-line review the code.
>
> It works for its author and has automated tests, but it hasn't had a human code review. It relies on Google Calendar's undocumented page structure, which can change without notice. Read the code before trusting it with anything that matters. It's provided under GPL-3.0 with no warranty.

`Practice #fencing #kids` displays as **Practice** followed by `fencing` and `kids` chips.

![Week view with tag chips](store/shot1-week.png)

*Screenshot: the real extension running on a demo page of fictional events.*

## Features

- **Tag chips:** hashtags are removed from the displayed title and shown as chips. On event boxes the chips are "soft": a pill tinted from the event's own color, with a dot in the tag's color and the tag name, so they look the same on any event color. In week and day view, events about an hour or longer show them in a strip along the bottom of the box. Single-line boxes (short events, all-day bars, the schedule list) show them right after the title. Month view shows no chips at all (it is too dense); titles are still cleaned of hashtags and the filter still works there. Where there isn't room for the names (narrow side-by-side events, crowded titles) they turn into plain colored dots, so they never spill outside the box or cover the time. The event popup shows full chips in the tag's color on their own line under the title. Works in day, week, month, schedule and search views, and in the event details popup. The stored title is never changed.
- **Per-tag colors:** a color picker in the toolbar popup and in the floating `#` panel. Tags without a chosen color get a stable automatic color. Colors sync through `chrome.storage.sync`.
- **Filter:** the floating `#` button (bottom left; switch corners in the toolbar popup) lists the tags in the current view. Check tags to dim non-matching events, or turn on "Hide non-matching". You can match any or all of the selected tags.
- **Tag views:** click a chip in the event popup, or **View** in the panel. This switches Calendar to its search for the tag word, without a page reload, and filters the results to events actually carrying the tag. Google's search ignores `#`, so the search alone would also match events that only mention the word. Leaving search through Calendar's own navigation clears that filter.
- **Autocomplete:** typing `#` in the event title (quick-create popup or full editor) offers known tags. Use ↑/↓ to choose, Tab or Enter to insert, and Esc to dismiss. Once you've typed a complete existing tag, Enter saves the event as normal. If longer tags also match (typing `#swim` when you have `#swimteam`), they're still listed: press ↓ to pick one. Inserting a tag can be undone with Cmd+Z, and IME input (e.g. Japanese) isn't intercepted.
- **Search bar:** Google's own search finds tags already, because the tag is part of the title text.

## Tag syntax

- `#` (or full-width `＃`) followed by a letter, then letters, numbers, `_` or `-`. Any script works, including accents, Devanagari and kanji.
- A tag must start the title or follow a space, so `C#` and `foo#bar` are not tags.
- Tags start with a letter and are at least 2 characters (a single CJK character like `#家` is fine), so `#1`, `#2024-25`, `Apt #2B`, `Lane #4A` and `Court #B` stay as plain text.
- A title can be only tags (`#fencing`); the event then shows just the chips.
- Only the event's title is read. Locations and descriptions are ignored, so "Court #B" in a location isn't a tag.
- Tags are case-insensitive: `#Fencing` and `#fencing` are the same tag. The chip shows the spelling used in that title.

## Install

**From source (unpacked):**

1. Clone this repo.
2. Go to `chrome://extensions` (or your Chromium browser's equivalent) and turn on **Developer mode**.
3. Click **Load unpacked** and choose the repo folder (the one containing `manifest.json`).
4. Reload Google Calendar.

## Privacy

The extension makes no network requests and collects nothing. It runs only on `calendar.google.com`, and stores only your tag colors and the tag names it has seen, in your browser's extension storage. See the [privacy policy](PRIVACY.md).

## How it renders (and why)

Google Calendar's renderer deletes any element it didn't create from an event box whenever the event is clicked or re-rendered. It does keep attributes and title text edits. So the extension never inserts elements into Google's markup. It changes only two things:

1. the title text node (the hashtags are removed);
2. data attributes (`data-gct-i` / `data-gct-f` / `data-gct-b` / `data-gct-e`) on Google's own elements.

A stylesheet the extension owns then draws each chip set as an SVG image in that element's `::after` pseudo-element. With nothing for Google to remove, chips don't flicker or vanish when you click around. Clicks on chips in the event popup are mapped to tags by position.

## Limits

- Display only, on calendar.google.com in desktop Chrome. Phones and other calendar apps show the raw `#tags` in titles.
- Google's markup isn't a public API. The extension relies on `[data-eventchip]` / `[data-eventid]`, the dialog heading role, and the English `Title` / `Add title` input labels. It avoids Google's generated class names, but a Google redesign can still break it.
- Google Calendar has no iCalendar CATEGORIES field, so tags exist only in the title text.

## Dark mode

The toolbar popup follows your system theme. The `#` panel and the autocomplete menu follow Calendar's own theme, detected from the page background.

## Tests

```
npm install && npm test
```

`tests/tags.test.js` unit-tests the parser. `tests/render.test.js` runs the content script in jsdom against fixtures built from Google Calendar's live markup (week, month, all-day, schedule and popup), including the re-render behavior that used to make chips flicker.

## Developing

`scripts/build-release.sh` builds the Chrome Web Store upload in `dist/`. It leaves out the dev-only reload service worker, tests and docs.

For unpacked installs only, the Calendar page can ask the extension to reload itself from disk: run `window.postMessage({ type: 'gct-dev-reload' }, '*')` in the page, then reload the tab. `<html data-gct-version>` shows which build is running. Installs from a store have an `update_url` and ignore this.

## After updating the extension

Calendar tabs that were already open restore their original titles and stop decorating. Reload them to pick up the new version.

## Files

- `src/tags.js`: parsing, colors and storage helpers (shared)
- `src/content.js`: decoration, filter panel and autocomplete
- Chip and filter CSS rules are generated at runtime (no static stylesheet)
- `src/popup.*`: tag list, color management, adding tags and the panel-corner setting
- `src/dev-reload.js`: dev-only service worker for self-reload (not in release builds)
- `icons/`: toolbar icons
- `docs/`: GitHub Pages site (privacy policy)
- `tests/`: jsdom and unit tests

## License

GPL-3.0. See [LICENSE](LICENSE).
