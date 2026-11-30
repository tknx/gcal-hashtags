# Chrome Web Store listing

Everything needed to fill in the Chrome Web Store developer dashboard.

## Store listing

**Name:** Hashtags for Google Calendar

**Summary** (132 characters max):
Turn #hashtags in Google Calendar event titles into colored tag chips, with filtering, tag views and autocomplete.

**Category:** Workflow & Planning

**Language:** English

**Description:**

Tag your Google Calendar events by writing hashtags in their titles. "Soccer practice #kids #soccer" displays as "Soccer practice" with two colored tag chips.

FEATURES
• Tag chips: hashtags are hidden from the displayed title and shown as compact chips with a dot in each tag's color, in day, week and schedule views and in the event details popup. Where space is tight they become colored dots; month view stays clean. Your stored event titles are never changed.
• Colors: pick a color for each tag, or let the extension assign a stable automatic color. Colors sync across your browsers.
• Filter: a small # button lists the tags in view. Check tags to dim or hide every other event, matching any or all of them.
• Tag views: click a chip in an event's popup to see every event with that tag, across all dates.
• Autocomplete: type # in an event title to choose from your existing tags.
• Works with any language's letters, including accents and CJK, and leaves things like "Seed #1" or "Apt #2B" alone.

PRIVACY
The extension makes no network requests and collects nothing. It runs only on calendar.google.com, and stores only your tag colors and the tag names it has seen, in your browser's extension storage.

HOW IT WAS MADE
This extension is vibe-coded: it was written entirely by an AI (Claude Opus 5.5) and reviewed by another (Google Gemini), directed by a human who didn't write the code. It has automated tests and was tested in a real browser, but it hasn't had a human code review. Source code (GPL-3.0): https://github.com/tknx/gcal-hashtags

It relies on Google Calendar's page structure, which Google can change at any time. If something breaks, please open an issue on GitHub.

Not affiliated with or endorsed by Google. Google Calendar is a trademark of Google LLC.

**Graphics:**
- Icon: `icons/icon128.png`
- Screenshots (1280×800): `store/shot1-week.png`, `store/shot2-filter.png`, `store/shot3-popup.png`, `store/shot4-autocomplete.png`. These show the real extension running on a demo page of fictional events, served in place of calendar.google.com (`store/make-screenshots.py`).
- Small promo tile (440×280): `store/promo-440x280.png`

**Homepage URL:** https://github.com/tknx/gcal-hashtags
**Support URL:** https://github.com/tknx/gcal-hashtags/issues

## Privacy practices tab

**Single purpose:**
Show #hashtags written in Google Calendar event titles as colored tag chips, and let the user color, filter and browse events by those tags.

**Permission justifications:**
- `storage`: saves the user's tag colors, the panel position setting, and the list of tag names seen (for the tag list and autocomplete).
- Host access (content script on `https://calendar.google.com/*`): needed to read event titles on the Calendar page and draw the tag chips, filter and autocomplete there. It runs on no other site.

**Remote code:** No, I am not using remote code. All JavaScript is in the package.

**Data usage:** No user data is collected. (Leave every data-type checkbox unchecked.) Certify all three statements: not sold to third parties, not used for unrelated purposes, not used for creditworthiness or lending.

**Privacy policy URL:** https://nagpal.com/gcal-hashtags/privacy.html (GitHub Pages copy of PRIVACY.md; the store's checker rejected the github.com blob link)

## Package

Run `scripts/build-release.sh` and upload `dist/gcal-hashtags-<version>.zip`. The release build leaves out the dev-only reload service worker.
