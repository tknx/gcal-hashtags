# Privacy policy: Hashtags for Google Calendar
Last updated: November 29, 2026

## Summary
The extension collects nothing, sends nothing anywhere, and has no servers. Everything it does happens in your browser.

## What the extension reads
It runs only on `calendar.google.com`. On those pages it reads the event titles shown on screen to find `#hashtags` and draw them as colored chips. It also reads the title field while you type, to offer tag suggestions. This happens entirely inside your browser. Nothing it reads is stored, except the tag names described below, and nothing is transmitted.

## What the extension stores

  - **Tag colors** you choose and the panel position setting, in `chrome.storage.sync`. If you have Chrome sync turned on, your browser syncs these between your own devices through your Google account, as it does for any extension's settings.
- **The list of tag names** the extension has seen in your calendar, in `chrome.storage.local` on your device. It's used for the tag list and autocomplete. You can remove entries with *Forget* in the extension's popup.

Event titles, descriptions, times, locations, attendees and other calendar content are never stored.

## What the extension does not do

  - No network requests, analytics, tracking, ads or third-party services.
- No access to your Google account or the Google Calendar API, and no change to your calendar data.
- No selling or sharing of data. There's none to share.

## Permissions

  - `storage`: to save tag colors and tag names as described above.
- Content script on `https://calendar.google.com/*`: to draw tag chips on the calendar page.

## Contact
Questions or concerns: open an issue at [github.com/tknx/gcal-hashtags/issues](https://github.com/tknx/gcal-hashtags/issues).
