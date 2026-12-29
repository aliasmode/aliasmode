chrome.runtime.sendMessage("read").then((o) => fetch("/r", { method: "POST", body: JSON.stringify(o) }));
