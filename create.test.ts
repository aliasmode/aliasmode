import { test, expect } from "bun:test";
import { buildNewProfile, defaultProfileEngine, freshIdentity, generateId, newProfileScreen, usualScale, withDefaultBrowser } from "./create.ts";
import { graphicsIdentity } from "./firefox-config.ts";
import { deterministicSeed, deriveFingerprintFlags, generateProfileHardware, hostPlatformOs, platformFromUA } from "./fingerprint.ts";
import { ProfileStore } from "./store.ts";

test("buildNewProfile makes a unique id with a seed-derived fingerprint and no forced UA", () => {
  const p = buildNewProfile({ engine: "chromium", name: "sophia", group: "va1" }, () => false);
  expect(p.id).toMatch(/^[a-z0-9]{8}$/);
  expect(p.name).toBe("sophia");
  expect(p.group).toBe("va1");
  expect(p.fingerprintSeed).toBe(deterministicSeed(p.id)); // unique fingerprint from the id
  expect(p.engine).toBe("chromium");
  expect(p.firefox).toBeUndefined();
  expect(p.ua).toBe(""); // UA comes from the seed at launch, never forced
  expect(p.cookies).toEqual([]);
  expect(p.seeded).toBe(false);
  expect(p.screenWidth).toBeGreaterThan(0);
});

test("new Chromium profiles keep their initial timezone across launches", () => {
  const profile = buildNewProfile({ engine: "chromium" }, () => false);
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  expect(profile.timezone).toBe(timezone);
  const flags = deriveFingerprintFlags(profile);
  expect(flags).toContain(`--fingerprint-timezone=${timezone}`);
  expect(deriveFingerprintFlags(structuredClone(profile))).toEqual(flags);
  expect(flags.some((flag) => flag.startsWith("--user-agent="))).toBe(false);
});

test("a new Firefox profile stores its own graphics card, matched to its system and not to the host", () => {
  // No host GPU vendor: the cards then come from the whole set, on any computer that runs the test.
  const windows = buildNewProfile({ engine: "firefox", platformOs: "windows" }, () => false, undefined, "");
  const mac = buildNewProfile({ engine: "firefox", platformOs: "macos" }, () => false, undefined, "");

  // Windows reports its cards through ANGLE and Direct3D; a Mac never does.
  expect(String(windows.firefox!.config["webGl:vendor"])).toStartWith("Google Inc.");
  expect(String(windows.firefox!.config["webGl:renderer"])).toContain("Direct3D11");
  expect(String(mac.firefox!.config["webGl:renderer"])).not.toContain("Direct3D");
  // The stored identity has the limits that belong to the card, not only its name.
  for (const key of ["webGl:parameters", "webGl2:parameters", "webGl:supportedExtensions", "webGl:shaderPrecisionFormats"]) {
    expect(windows.firefox!.config[key]).toBeDefined();
  }
  expect(windows.firefox!.config).not.toHaveProperty("webGl2Enabled");
  expect(String(windows.firefox!.config["webGl:renderer"])).not.toMatch(/SwiftShader|Basic Render/);
  // The choice comes from the profile seed, so it is stable for that profile.
  expect(graphicsIdentity("windows", windows.fingerprintSeed)["webGl:renderer"]).toBe(windows.firefox!.config["webGl:renderer"]);
  expect(buildNewProfile({ engine: "chromium" }, () => false).firefox).toBeUndefined();
});

test("buildNewProfile generates and fixes a selected Windows identity for Firefox", () => {
  const p = buildNewProfile({ engine: "firefox", platformOs: "windows", screen: "1440x900" }, () => false);

  expect(p.engine).toBe("firefox");
  expect(p.firefox!.version).toBe(1);
  expect(p.firefox!.runtimeVersion).toBe("163.0b7-beta.43");
  expect(p.firefox!.config["navigator.platform"]).toBe("Win32");
  expect(p.firefox!.config["navigator.userAgent"]).toContain("Firefox/163.0");
  const config = p.firefox!.config as Record<string, number>;
  expect([config["screen.width"], config["screen.height"]]).toEqual([1440, 900]);
  expect([p.screenWidth, p.screenHeight]).toEqual([1440, 900]);
  expect(config["window.outerWidth"]).toBeLessThanOrEqual(config["screen.availWidth"]!);
  expect(config["window.outerHeight"]).toBeLessThanOrEqual(config["screen.availHeight"]!);
  const configTimezone = p.firefox!.config.timezone;
  expect(p.timezone).toBe(configTimezone as string);
  expect(p.timezone).toBeString();
  expect(p.timezone).not.toBe("");
  expect(p.ua).toContain("Firefox/163.0");
  expect(p.platformOs).toBe("windows");
});

test("buildNewProfile rejects an unknown browser engine", () => {
  expect(() => buildNewProfile({ engine: "webkit" as any }, () => false)).toThrow("unsupported profile engine");
});

test("new profiles default to AliasMode Chromium on Windows and AliasMode Firefox on macOS and Linux", () => {
  expect(defaultProfileEngine("win32")).toBe("chromium");
  expect(defaultProfileEngine("darwin")).toBe("firefox");
  expect(defaultProfileEngine("linux")).toBe("firefox");
  expect(defaultProfileEngine("win32", "macos")).toBe("chromium");
  expect(defaultProfileEngine("win32", "linux")).toBe("firefox");
  expect(buildNewProfile({}, () => false).engine).toBe(defaultProfileEngine());

  // A named runtime implies Chromium. An explicit CloakBrowser request makes a CloakBrowser profile on any computer.
  expect(buildNewProfile({ chromiumRuntime: "aliasmode" }, () => false)).toMatchObject({ engine: "chromium", chromiumRuntime: "aliasmode" });
  const cloak = buildNewProfile({ chromiumRuntime: "cloakbrowser" }, () => false);
  expect(cloak.engine).toBe("chromium");
  expect(cloak.chromiumRuntime).toBeUndefined();
  expect(cloak.hardware).toBeDefined();
  expect(() => buildNewProfile({ engine: "firefox", chromiumRuntime: "cloakbrowser" }, () => false))
    .toThrow("only Chromium profiles can choose a Chromium runtime");
});


test("buildNewProfile stores account credentials for the Edit view", () => {
  const p = buildNewProfile({
    platform: "x.com",
    username: " alice ",
    password: "x-password",
    email: " alice@example.com ",
    emailPassword: "mail-password",
    twofa: " M4YHM7YCL73FLIEV ",
  }, () => false);

  expect(p.platform).toBe("x.com");
  expect(p.username).toBe("alice");
  expect(p.password).toBe("x-password");
  expect(p.email).toBe("alice@example.com");
  expect(p.emailPassword).toBe("mail-password");
  expect(p.twofa).toBe("M4YHM7YCL73FLIEV");
});

test("buildNewProfile parses an http/socks5 proxy and defaults type to http", () => {
  const a = buildNewProfile({ proxy: { type: "socks5", host: "1.2.3.4", port: "1080", user: "u", pass: "p:x" } }, () => false);
  expect(a.proxy).toEqual({ type: "socks5", host: "1.2.3.4", port: "1080", user: "u", pass: "p:x" });

  const b = buildNewProfile({ proxy: { host: "5.6.7.8", port: "8080" } }, () => false);
  expect(b.proxy!.type).toBe("http");

  const uppercase = buildNewProfile({ proxy: { type: "SOCKS5", host: "proxy.example", port: "1080" } }, () => false);
  expect(uppercase.proxy!.type).toBe("socks5");

  const none = buildNewProfile({ proxy: { host: "", port: "" } }, () => false);
  expect(none.proxy).toBeNull();
});

test("buildNewProfile honors an explicit screen, else picks a realistic one", () => {
  const explicit = buildNewProfile({ screen: "1366x768" }, () => false);
  expect([explicit.screenWidth, explicit.screenHeight]).toEqual([1366, 768]);

  const auto = buildNewProfile({}, () => false);
  expect(auto.screenWidth).toBeGreaterThanOrEqual(1000);
  expect(auto.screenHeight).toBeGreaterThanOrEqual(700);
});

test("a new profile's screen is a usual display of its system, not smaller than this computer's", () => {
  // Every screen that new profiles of `os` get on a computer with this system, display and scale.
  const draws = (host: string, display: string | null, scale: number, os: string, engine: "chromium" | "firefox") => {
    const [width, height] = (display ?? "0x0").split("x").map(Number) as [number, number];
    return new Set(Array.from({ length: 200 }, (_, i) => Object.values(newProfileScreen(
      os, engine, engine === "chromium" ? "aliasmode" : undefined, host, display ? { width, height } : null, scale, () => i / 200,
    )).join("x")));
  };
  // AliasMode Chromium on Windows stores the display's own pixels, so at 125% a page sees 1536x864, 1536x960, ...
  expect(draws("windows", "1920x1080", 1, "windows", "chromium")).toEqual(new Set(["1920x1080", "2560x1440", "1920x1200", "3440x1440", "2560x1080"]));
  expect(draws("windows", "1920x1080", 1.25, "windows", "chromium")).toEqual(new Set(["1920x1080", "1920x1200", "2560x1440", "3440x1440"]));
  expect(draws("linux", "2560x1440", 1, "linux", "chromium")).toEqual(new Set(["2560x1440", "3840x2160", "3440x1440"]));
  // Everywhere else a profile stores what a page measures: a 4K or 5K display on a Mac.
  expect(draws("macos", "3024x1964", 2, "macos", "chromium")).toEqual(new Set(["1920x1080", "2560x1440"]));
  // No listed display is as large as an 8K one, so this display itself is the screen.
  expect(draws("windows", "7680x4320", 1, "windows", "chromium")).toEqual(new Set(["7680x4320"]));
  // A real Firefox reports the display it runs on.
  expect(draws("windows", "1920x1080", 1.25, "windows", "firefox")).toEqual(new Set(["1536x864"]));
  expect(draws("macos", "3024x1964", 2, "macos", "firefox")).toEqual(new Set(["1512x982"]));
  // Without a known display any display of the system can be picked.
  expect(draws("windows", null, 1, "macos", "firefox")).toEqual(new Set(["1920x1080", "3440x1440", "2560x1440"]));

  // No Windows or Linux computer has the screen of a MacBook: a display of another system may be 10% smaller.
  for (const macBook of ["2940x1912", "3024x1964"]) {
    expect(draws("macos", macBook, 2, "windows", "firefox")).toEqual(new Set(["1440x900", "1440x960", "1920x1080"]));
  }
  for (const macBook of ["3420x2214", "3456x2234"]) expect(draws("macos", macBook, 2, "windows", "firefox")).toEqual(new Set(["1920x1080"]));
  for (const macBook of ["2940x1912", "3024x1964", "3420x2214", "3456x2234"]) {
    expect(draws("macos", macBook, 2, "linux", "firefox")).toEqual(new Set(["1920x1080"]));
  }
  expect(draws("macos", "3456x2234", 2, "windows", "chromium")).toEqual(new Set(["1920x1080", "2560x1440", "1920x1200", "3440x1440", "2560x1080"]));

  // No Mac has 125% or 150%: its pages are drawn at 1, or at 2 on a display with more than 1440 lines.
  for (const engine of ["chromium", "firefox"] as const) {
    for (const scale of [1.25, 1.5]) expect(draws("windows", "1920x1080", scale, "macos", engine)).toEqual(new Set(["1920x1080", "2560x1440", "3440x1440"]));
    // A 4K display at 100% is larger than each of them: one of the highest.
    expect(draws("windows", "3840x2160", 1, "macos", engine)).toEqual(new Set(["2560x1440", "3440x1440"]));
  }
  expect(draws("windows", "2560x1600", 1.5, "macos", "chromium")).toEqual(new Set(["3840x2160", "5120x2880"]));
  expect(draws("windows", "2560x1600", 1.5, "macos", "firefox")).toEqual(new Set(["1920x1080", "2560x1440"]));
  // Firefox divides these Linux displays by the 150% that it draws at.
  expect(draws("windows", "1920x1080", 1.5, "linux", "firefox")).toEqual(new Set(["1280x720", "1280x800", "1707x1067"]));

  const saved = { screen: process.env.ALIASMODE_HOST_SCREEN, scale: process.env.ALIASMODE_HOST_SCALE };
  Object.assign(process.env, { ALIASMODE_HOST_SCREEN: "1920x1080", ALIASMODE_HOST_SCALE: "1.25" });
  try {
    for (let i = 0; i < 20; i++) {
      const profile = buildNewProfile({}, () => false);
      expect(profile.screenWidth >= 1536 && profile.screenHeight >= 864).toBe(true);
    }
    expect(buildNewProfile({ screen: "1366x768" }, () => false).screenWidth).toBe(1366);
  } finally {
    for (const [key, value] of [["ALIASMODE_HOST_SCREEN", saved.screen], ["ALIASMODE_HOST_SCALE", saved.scale]] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("a stored screen keeps a scale that people use with it from its first open on Windows", () => {
  const scale = (size: string, host: number, lines = 1080, os = "windows") => {
    const [width, height] = size.split("x").map(Number) as [number, number];
    return usualScale(os, { width, height }, host, lines);
  };
  expect([scale("1920x1080", 1), scale("1920x1080", 1.25), scale("1920x1080", 1.5)]).toEqual([1, 1.25, 1.5]);
  // Nobody has 1366x768 at 150%, nor 1920x1080 at 200%.
  expect([scale("1366x768", 1.5), scale("1920x1080", 2, 1800)]).toEqual([1, 1.5]);
  // A 4K display at 100% keeps its 100%, and an unlisted display of this computer its scale.
  expect([scale("3840x2160", 1, 2160), scale("3000x2000", 2, 2000)]).toEqual([1, 2]);
  // Pages measured 1680x1050 at 100% in the tool that exported it.
  expect(scale("1680x1050", 1.25)).toBe(1);
});

test("an imported screen that pages measured on a scaled display is stored as that display", () => {
  const imported = (platformOs: string, screenWidth: number, screenHeight: number) => {
    const { engine: _engine, chromiumRuntime: _runtime, identity: _identity, ...profile } = buildNewProfile({ chromiumRuntime: "aliasmode", platformOs }, () => false);
    // A Chrome extension keeps the profile in Chromium on every system.
    const got = withDefaultBrowser({ ...profile, screenWidth, screenHeight, extensions: ["abcdefghijklmnopabcdefghijklmnop"] });
    return [got.screenWidth, got.screenHeight, got.displayScale];
  };
  expect(imported("windows", 1536, 864)).toEqual([1920, 1080, 1.25]);
  expect(imported("windows", 1280, 720)).toEqual([1920, 1080, 1.5]);
  expect(imported("windows", 1707, 1067)).toEqual([2560, 1600, 1.5]);
  // The size of a display itself, and one that no usual display explains, stay.
  expect(imported("windows", 1920, 1080)).toEqual([1920, 1080, undefined]);
  expect(imported("windows", 1680, 1050)).toEqual([1680, 1050, undefined]);
  expect(imported("macos", 1512, 982)).toEqual([1512, 982, undefined]);
});

test("a new Firefox profile's screen is this computer's display as Firefox pages measure it", () => {
  const saved = { screen: process.env.ALIASMODE_HOST_SCREEN, scale: process.env.ALIASMODE_HOST_SCALE };
  try {
    for (const [screen, scale, expected] of [
      ["1366x768", "1", [1366, 768]], ["1920x1080", "1.25", [1536, 864]], ["2880x1800", "2", [1440, 900]],
    ] as const) {
      Object.assign(process.env, { ALIASMODE_HOST_SCREEN: screen, ALIASMODE_HOST_SCALE: scale });
      const profile = buildNewProfile({ engine: "firefox" }, () => false);
      expect([profile.screenWidth, profile.screenHeight]).toEqual([...expected]);
      expect([profile.firefox!.config["screen.width"], profile.firefox!.config["screen.height"]]).toEqual([...expected]);
      // Its window fits the display's usable area.
      expect(profile.firefox!.config["window.outerHeight"]).toBeLessThanOrEqual(profile.firefox!.config["screen.availHeight"] as number);
      // An explicit screen is kept.
      expect(buildNewProfile({ engine: "firefox", screen: "2560x1440" }, () => false).screenWidth).toBe(2560);
    }
    // Without a known display one of the listed displays is picked.
    delete process.env.ALIASMODE_HOST_SCREEN;
    const unknown = buildNewProfile({ engine: "firefox", platformOs: "macos" }, () => false);
    expect([[1920, 1080], [2560, 1440]]).toContainEqual([unknown.screenWidth, unknown.screenHeight]);
  } finally {
    for (const [key, value] of [["ALIASMODE_HOST_SCREEN", saved.screen], ["ALIASMODE_HOST_SCALE", saved.scale]] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("buildNewProfile rejects a malformed or impossible explicit screen", () => {
  for (const screen of ["nope", "0x0", "319x1080", "1920x199", "99999x1080"]) {
    expect(() => buildNewProfile({ screen }, () => false)).toThrow("invalid resolution");
  }
});

test("buildNewProfile rejects an invalid port or unsupported proxy type", () => {
  expect(() => buildNewProfile({ proxy: { host: "1.2.3.4", port: "abc" } }, () => false)).toThrow(/invalid proxy port/);
  expect(() => buildNewProfile({ proxy: { host: "1.2.3.4", port: "99999" } }, () => false)).toThrow(/invalid proxy port/);
  expect(() => buildNewProfile({ proxy: { type: "ftp", host: "1.2.3.4", port: "8080" } }, () => false)).toThrow(/unsupported proxy type/);
});

test("buildNewProfile accepts an uppercase X in the screen", () => {
  const p = buildNewProfile({ screen: "1920X1080" }, () => false);
  expect([p.screenWidth, p.screenHeight]).toEqual([1920, 1080]);
});

test("blank name falls back to the generated id", () => {
  const p = buildNewProfile({ name: "  " }, () => false);
  expect(p.name).toBe(p.id);
});

test("generateId retries past collisions and never returns an existing id", () => {
  const taken = new Set<string>();
  let calls = 0;
  const exists = (id: string) => {
    calls++;
    if (calls <= 3) { taken.add(id); return true; } // first 3 collide
    return taken.has(id);
  };
  const id = generateId(exists);
  expect(taken.has(id)).toBe(false);
});

test("a new profile records the host platform explicitly", () => {
  // A blank UA used to mean no --fingerprint-platform flag at all, which let
  // the browser inherit whatever host it ran on. Pin it at creation instead.
  const p = buildNewProfile({ name: "n", group: "g" }, () => false);
  expect(["windows", "macos", "linux"]).toContain(p.platformOs!);
});

test("buildNewProfile honors an explicit platformOs choice end-to-end", () => {
  // Simulates exactly what the UI sends when the operator picks macOS.
  const p = buildNewProfile({ name: "n", group: "g", platformOs: "macos" }, () => false);
  expect(p.platformOs).toBe("macos");
  // ...and the launch flags CloakBrowser actually receives must carry it.
  const flags = deriveFingerprintFlags(p);
  expect(flags).toContain("--fingerprint-platform=macos");
});

test("buildNewProfile rejects an invalid platformOs instead of storing it", () => {
  const p = buildNewProfile({ name: "n", group: "g", platformOs: "amiga" }, () => false);
  // Falls back to the host OS — never persists garbage that would break the flag.
  expect(["windows", "macos", "linux"]).toContain(p.platformOs!);
  expect(p.platformOs).not.toBe("amiga");
});

test.each(["chromium", "firefox"] as const)("new %s profiles default to the host OS family", (engine) => {
  const profile = buildNewProfile({ engine }, () => false);
  expect(profile.platformOs).toBe(hostPlatformOs());
  if (engine === "firefox") expect(platformFromUA(profile.ua)).toBe(hostPlatformOs());
  else expect(deriveFingerprintFlags(profile)).toContain(`--fingerprint-platform=${hostPlatformOs()}`);
});

test.each(["chromium", "firefox"] as const)("new %s profiles preserve every explicit OS choice", (engine) => {
  const store = new ProfileStore(":memory:");
  try {
    for (const platformOs of ["windows", "macos", "linux"] as const) {
      const profile = buildNewProfile({ engine, platformOs }, () => false);
      expect(profile.platformOs).toBe(platformOs);
      if (engine === "firefox") {
        const config = profile.firefox!.config;
        expect(config["navigator.userAgent"]).toBe(profile.ua);
        expect(platformFromUA(profile.ua)).toBe(platformOs);
        expect(config["navigator.platform"]).toBe({ windows: "Win32", macos: "MacIntel", linux: "Linux x86_64" }[platformOs]);
      } else {
        expect(deriveFingerprintFlags(profile)).toContain(`--fingerprint-platform=${platformOs}`);
        expect(profile.ua).toBe("");
      }
      store.upsertProfile(profile);
      const saved = store.getProfile(profile.id)!;
      expect(saved.platformOs).toBe(platformOs);
      expect(saved.locale).toBe(profile.locale);
      expect(saved.firefox).toEqual(profile.firefox);
      expect(saved.fingerprintSeed).toBe(profile.fingerprintSeed);
    }
  } finally {
    store.close();
  }
});

test("a new identity gets an unused random seed and new hardware on the same system, engine and runtime", () => {
  const cases = [
    buildNewProfile({ engine: "chromium", chromiumRuntime: "cloakbrowser", platformOs: "macos" }, () => false),
    buildNewProfile({ engine: "chromium", chromiumRuntime: "aliasmode", platformOs: "linux" }, () => false),
    buildNewProfile({ engine: "firefox", platformOs: "macos", screen: "1440x900" }, () => false),
  ];
  for (const old of cases) {
    const profile = {
      ...old, name: "kept", group: "va1", username: "user", password: "pass", tags: ["a"], extensions: ["ext"], customNo: "7",
      proxy: { type: "http" as const, host: "proxy.example", port: "8080", user: "u", pass: "p" }, timezone: "Asia/Tokyo",
      cookies: [{ name: "auth", value: "v", domain: ".x.com", path: "/" }], seeded: true,
      displayScale: 1.25, fpObserved: { ua: "old" }, fpExpected: { ua: "old" }, fpVerdict: { status: "match" } as any,
      ...(old.chromiumRuntime ? { hardware: { cores: 12 } } : {}),
    };
    const otherSeeds = new Set([profile.fingerprintSeed, 1, 2, 3]);
    const next = freshIdentity(profile, (seed) => otherSeeds.has(seed));
    expect(otherSeeds.has(next.fingerprintSeed)).toBe(false);
    expect(next).toMatchObject({
      id: profile.id, engine: profile.engine, name: "kept", group: "va1", username: "user", password: "pass",
      tags: ["a"], extensions: ["ext"], customNo: "7", proxy: profile.proxy, timezone: "Asia/Tokyo",
      platformOs: profile.platformOs, cookies: [], seeded: false,
    });
    expect(next.chromiumRuntime).toBe(profile.chromiumRuntime);
    for (const key of ["displayScale", "fpObserved", "fpExpected", "fpVerdict"]) expect(next).not.toHaveProperty(key);
    if (profile.engine === "firefox") {
      // The Firefox identity stays one system: its agent, platform and screen match the profile.
      expect(next.firefox!.config).not.toEqual(profile.firefox!.config);
      expect(next.ua).toBe(next.firefox!.config["navigator.userAgent"] as string);
      expect(platformFromUA(next.ua)).toBe("macos");
      expect(next.firefox!.config["navigator.platform"]).toBe("MacIntel");
      expect([next.firefox!.config["screen.width"], next.firefox!.config["screen.height"]]).toEqual([next.screenWidth, next.screenHeight]);
      expect(next.firefox!.config.timezone).toBe("Asia/Tokyo");
      expect(graphicsIdentity("macos", next.fingerprintSeed)["webGl:renderer"]).toBe(next.firefox!.config["webGl:renderer"]);
    } else {
      expect(deriveFingerprintFlags(next)).toContain(`--fingerprint=${next.fingerprintSeed}`);
      expect(deriveFingerprintFlags(next)).toContain(`--fingerprint-platform=${profile.platformOs}`);
    }
    // CloakBrowser keeps stored hardware, drawn from the new seed; Chromium 155 pins it at the next open.
    if (profile.chromiumRuntime) expect(next.hardware).toBeUndefined();
    else if (profile.engine === "chromium") expect(next.hardware).toEqual(generateProfileHardware(next.fingerprintSeed));
  }
  // Two new identities of one profile differ.
  expect(freshIdentity(cases[0]!).fingerprintSeed).not.toBe(freshIdentity(cases[0]!).fingerprintSeed);
});

test("a new identity keeps a Firefox profile's own language and timezone, never this computer's", () => {
  const old = buildNewProfile({ engine: "firefox", platformOs: "windows" }, () => false);
  // A Cloud copy from an older client: no saved locale and no timezone, only its Firefox config.
  const { locale: _locale, ...rest } = old;
  const config = { ...old.firefox!.config, "locale:all": "de-DE, de", "navigator.language": "de-DE", "locale:language": "de", "locale:region": "DE", timezone: "Europe/Berlin" };
  const next = freshIdentity({ ...rest, timezone: "", firefox: { ...old.firefox!, config } });
  expect(next.locale).toBe("de-DE");
  expect(next.firefox!.config["navigator.language"]).toBe("de-DE");
  expect(next.firefox!.config.timezone).toBe("Europe/Berlin");
});
