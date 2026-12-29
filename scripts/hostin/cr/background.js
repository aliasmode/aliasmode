importScripts("lab.js");
chrome.runtime.onMessage.addListener((message, sender, answer) => { if (message !== "read") return; (async () => {
  const worker = await lab();
  await chrome.tabs.create({ url: "page.html", active: true }); const page = await new Promise((r) => { globalThis.fromPage = r; setTimeout(() => r("no page"), 15000); });
  answer({ worker, page });
})(); return true; });
chrome.runtime.onMessage.addListener((message) => { if (message && message.page) globalThis.fromPage(message.page); });
