// Developer convenience for unpacked installs only: lets a Calendar tab ask the extension to
// reload itself from disk (used while iterating on the code). Store installs have an
// update_url in the manifest, and the content script never sends this message for them.
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg && msg.type === 'gct-dev-reload' && sender.id === chrome.runtime.id) chrome.runtime.reload();
});
