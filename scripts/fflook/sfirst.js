(async () => {
  const sleep = (m) => new Promise((r) => setTimeout(r, m)), log = []; for (const n of ["blur", "focus"]) addEventListener(n, () => log.push(n)); await sleep(1500);
  const a = document.hasFocus(); location.href = "amnone://open"; await sleep(2500); const b = document.hasFocus();
  return { before: a, after: b, events: log.join() };
})()
