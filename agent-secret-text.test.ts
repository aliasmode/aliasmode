import { expect, test } from "bun:test";
import { detectSecrets, splitAttachments, withAttachments } from "./agent-secret-text.ts";

test("attached secrets survive a round trip and stay out of the user's words", () => {
  const attached = [
    { kind: "credential" as const, label: 'X "main" ]', placeholders: ["{{cred:x.username}}", "{{cred:x.password}}"] },
    { kind: "proxy" as const, label: "US 1", placeholders: ["{{proxy:us-1}}"] },
  ];
  expect(splitAttachments(withAttachments("Log in\nand post", attached))).toEqual({ text: "Log in\nand post", attached });
  expect(splitAttachments("plain\n[note]")).toEqual({ text: "plain\n[note]", attached: [] });
});

test("pasted proxies and logins are found", () => {
  expect(detectSecrets("socks5://u:p@1.2.3.4:1080\nproxy.example.com:8000:user:pass")?.map((item) => item.label)).toEqual(["1.2.3.4:1080", "proxy.example.com:8000"]);
  expect(detectSecrets("me@mail.com:pw1:JBSWY3DPEHPK3PXP")).toEqual([{ kind: "credential", label: "me@mail.com", email: "me@mail.com", password: "pw1", totpSecret: "JBSWY3DPEHPK3PXP" }]);
  expect(detectSecrets("alice:pw1:me@mail.com:mailpw:JBSWY3DPEHPK3PXP")).toEqual([
    { kind: "credential", label: "alice", username: "alice", password: "pw1", email: "me@mail.com", emailPassword: "mailpw", totpSecret: "JBSWY3DPEHPK3PXP" },
  ]);
  expect(detectSecrets("Website: x.com\nUsername: alice\nPassword: a b:c")).toEqual([{ kind: "credential", label: "alice", username: "alice", password: "a b:c", allowedDomains: "x.com" }]);
});

test("ordinary text is pasted as it is", () => {
  for (const text of ["", "Post this at 10:30 to 11:45", "https://example.com/a?b=c", "https://example.com:8080", "1.2.3.4:8080", "note: buy milk", "me@mail.com", "a:b:c",
    "Log in with me@mail.com:pw1 please", "me@mail.com:pw1\nthen post"]) expect(detectSecrets(text)).toBeNull();
});
