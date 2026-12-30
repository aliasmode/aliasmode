/**
 * SQLite-backed profile + runtime store for the CloakBrowser manager.
 *
 * Two concerns live here:
 *   - `profiles`: the imported identity for each AdsPower profile id. The
 *     identity columns (proxy, ua, screen, fingerprint_seed) are written once
 *     at import and read verbatim on launch.
 *   - `launches`: which profiles are currently running (pid, debug port, ws).
 *     Used for active() checks and for orphan cleanup on startup.
 */

import { Database } from "bun:sqlite";
import { folderTree } from "./folders.ts";
import type {
  CookieRecord,
  FingerprintVerdict,
  LaunchInfo,
  LaunchPersona,
  ObservedFingerprint,
  Profile,
  ProfileEngine,
  ProxySpec,
} from "./types.ts";
import { completeProfileFingerprint, normalizeChromiumRuntime, normalizeProfileEngine } from "./firefox-config.ts";
import { normalizeProfileHardware, normalizeProfileIdentity } from "./fingerprint.ts";
import { normalizeProxySpec } from "./proxy.ts";
import { assertSafeProfileId } from "./profile-id.ts";
import { assertValidProfile } from "./profile-validation.ts";
import { mergeCookies } from "./parse.ts";
import type { FingerprintPreset } from "./fingerprint-presets.ts";
import type { SavedProxyCheck } from "./proxy-tools-types.ts";

export class ProfileStore {
  private db: Database;
  /** Called after each profile save, so the app can start the downloads that profile needs. */
  onProfileSaved?: (profile: Profile) => void;

  constructor(path = "profiles.sqlite") {
    this.db = new Database(path, { create: true });
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS profiles (
        id TEXT PRIMARY KEY,
        engine TEXT NOT NULL DEFAULT 'chromium',
        chromium_runtime TEXT NOT NULL DEFAULT '',
        hardware_json TEXT NOT NULL DEFAULT '',
        firefox_config_json TEXT NOT NULL DEFAULT '',
        acc_id TEXT NOT NULL DEFAULT '',
        name TEXT NOT NULL DEFAULT '',
        "group" TEXT NOT NULL DEFAULT '',
        platform TEXT NOT NULL DEFAULT '',
        username TEXT NOT NULL DEFAULT '',
        password TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '',
        email_password TEXT NOT NULL DEFAULT '',
        twofa TEXT NOT NULL DEFAULT '',
        proxy_json TEXT,
        ua TEXT NOT NULL DEFAULT '',
        timezone TEXT NOT NULL DEFAULT '',
        timezone_manual INTEGER NOT NULL DEFAULT 0,
        locale_manual INTEGER NOT NULL DEFAULT 0,
        display_scale REAL NOT NULL DEFAULT 0,
        block_media INTEGER NOT NULL DEFAULT 0,
        identity_json TEXT NOT NULL DEFAULT '',
        locale TEXT NOT NULL DEFAULT '',
        screen_width INTEGER NOT NULL DEFAULT 1920,
        screen_height INTEGER NOT NULL DEFAULT 1080,
        fingerprint_seed INTEGER NOT NULL,
        platform_os TEXT NOT NULL DEFAULT '',
        fp_observed_json TEXT NOT NULL DEFAULT '',
        fp_expected_json TEXT NOT NULL DEFAULT '',
        fp_verdict_json TEXT NOT NULL DEFAULT '',
        cookies_json TEXT NOT NULL DEFAULT '[]',
        seeded INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL DEFAULT 0,
        last_open_at INTEGER NOT NULL DEFAULT 0
      );
    `);
    try {
      this.db.exec(`ALTER TABLE profiles ADD COLUMN trashed_at INTEGER NOT NULL DEFAULT 0`);
    } catch {
      /* column already exists */
    }
    // Cookies added while the profile was closed. The next launch sets them, then clears them.
    try {
      this.db.exec(`ALTER TABLE profiles ADD COLUMN pending_cookies_json TEXT NOT NULL DEFAULT '[]'`);
    } catch {
      /* column already exists */
    }
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS launches (
        profile_id TEXT PRIMARY KEY,
        pid INTEGER NOT NULL,
        debug_port INTEGER NOT NULL,
        ws TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        relay_port INTEGER,
        session_base_version INTEGER,
        binary_path TEXT,
        user_data_dir TEXT,
        binary_sha256 TEXT,
        persona_digest TEXT,
        headless INTEGER,
        search_bootstrap_revision INTEGER,
        process_group_id INTEGER,
        root_start_time TEXT,
        engine TEXT,
        firefox_owner_json TEXT,
        owner_binary_path TEXT
      );
    `);
    // Migration for stores predating the proxy-auth relay (nullable: only authed-proxy launches set it).
    try {
      this.db.exec(`ALTER TABLE launches ADD COLUMN relay_port INTEGER`);
    } catch {
      /* column already exists */
    }
    // Migration for stores predating persisted optimistic-concurrency bases for survivor reattach.
    try {
      this.db.exec(`ALTER TABLE launches ADD COLUMN session_base_version INTEGER`);
    } catch {
      /* column already exists */
    }
    for (const column of [
      "binary_path TEXT",
      "user_data_dir TEXT",
      "binary_sha256 TEXT",
      "persona_digest TEXT",
      "headless INTEGER",
      "search_bootstrap_revision INTEGER",
      "process_group_id INTEGER",
      "root_start_time TEXT",
      "engine TEXT",
      "firefox_owner_json TEXT",
      "owner_binary_path TEXT",
      "persona_json TEXT",
    ]) {
      try {
        this.db.exec(`ALTER TABLE launches ADD COLUMN ${column}`);
      } catch {
        /* column already exists */
      }
    }
    // Group registry: lets a folder exist (and stay listed) with zero profiles,
    // matching AdsPower's folders. group_id == name everywhere. Backfill from any
    // labels already on profiles so pre-existing groups persist even once emptied.
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS groups (
        name TEXT PRIMARY KEY,
        extension_defaults_json TEXT NOT NULL DEFAULT '[]'
      );
    `);
    try {
      this.db.exec(`ALTER TABLE groups ADD COLUMN extension_defaults_json TEXT NOT NULL DEFAULT '[]'`);
    } catch {
      /* column already exists */
    }
    for (const column of ["parent_name TEXT", "label TEXT"]) {
      try {
        this.db.exec(`ALTER TABLE groups ADD COLUMN ${column}`);
      } catch {
        /* column already exists */
      }
    }
    this.db.exec(`INSERT OR IGNORE INTO groups (name) SELECT DISTINCT "group" FROM profiles WHERE "group" <> '' AND trashed_at = 0`);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS agent_temporary_profiles (
        profile_id TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL
      );
    `);
    // Uploaded browser extensions (files live on disk; this is the registry).
    // load_dir is the directory handed to --load-extension (has manifest.json).
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS extensions (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL DEFAULT '',
        load_dir TEXT NOT NULL,
        created_at INTEGER NOT NULL DEFAULT 0
      );
    `);
    // Named fingerprint presets (see fingerprint-presets.ts). Settings of this computer, never synced.
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS fingerprint_presets (
        name TEXT PRIMARY KEY,
        settings_json TEXT NOT NULL DEFAULT '{}',
        is_default INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS proxy_checks (
        proxy_id TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        reason TEXT,
        ip TEXT,
        country TEXT,
        checked_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS proxy_exits (
        proxy_id TEXT PRIMARY KEY,
        country TEXT NOT NULL,
        ip TEXT,
        previous TEXT,
        rotating INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS proxy_links (
        proxy_id TEXT PRIMARY KEY,
        url TEXT NOT NULL,
        owner TEXT NOT NULL DEFAULT ''
      );
      -- The countries that earlier checks saved are the last known ones.
      INSERT OR IGNORE INTO proxy_exits (proxy_id, country, ip)
        SELECT proxy_id, upper(country), ip FROM proxy_checks WHERE country <> '';
      CREATE TABLE IF NOT EXISTS proxy_check_profiles (
        profile_id TEXT PRIMARY KEY,
        proxy_id TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS proxy_pool (
        proxy_id TEXT PRIMARY KEY,
        proxy_json TEXT NOT NULL,
        added_at INTEGER NOT NULL
      );
    `);
    // Migration for persisted browser-engine identity. Legacy profiles are Chromium.
    for (const col of [
      "engine TEXT NOT NULL DEFAULT 'chromium'",
      "firefox_config_json TEXT NOT NULL DEFAULT ''",
      "chromium_runtime TEXT NOT NULL DEFAULT ''",
      "hardware_json TEXT NOT NULL DEFAULT ''",
      "timezone_manual INTEGER NOT NULL DEFAULT 0",
      "locale_manual INTEGER NOT NULL DEFAULT 0",
      "display_scale REAL NOT NULL DEFAULT 0",
      "block_media INTEGER NOT NULL DEFAULT 0",
      "identity_json TEXT NOT NULL DEFAULT ''",
      "notes TEXT",
    ]) {
      try {
        this.db.exec(`ALTER TABLE profiles ADD COLUMN ${col}`);
      } catch {
        /* column already exists */
      }
    }
    // Migration for stores created before the timezone column existed.
    try {
      this.db.exec(`ALTER TABLE profiles ADD COLUMN timezone TEXT NOT NULL DEFAULT ''`);
    } catch {
      /* column already exists */
    }
    // Migration for stores created before the platform column existed.
    try {
      this.db.exec(`ALTER TABLE profiles ADD COLUMN platform TEXT NOT NULL DEFAULT ''`);
    } catch {
      /* column already exists */
    }
    // Separate account and mailbox credentials. Older stores are upgraded in
    // place; blank defaults preserve every existing profile.
    for (const col of ["email TEXT NOT NULL DEFAULT ''", "email_password TEXT NOT NULL DEFAULT ''"]) {
      try {
        this.db.exec(`ALTER TABLE profiles ADD COLUMN ${col}`);
      } catch {
        /* column already exists */
      }
    }
    // Migration for stores created before per-profile extension assignment.
    try {
      this.db.exec(`ALTER TABLE profiles ADD COLUMN extensions_json TEXT NOT NULL DEFAULT '[]'`);
    } catch {
      /* column already exists */
    }
    // Migration for stores created before per-profile custom tags.
    try {
      this.db.exec(`ALTER TABLE profiles ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]'`);
    } catch {
      /* column already exists */
    }
    // Invalid legacy proxies are quarantined instead of making every profile
    // read fail or being silently converted into a direct/no-proxy launch.
    try {
      this.db.exec(`ALTER TABLE profiles ADD COLUMN proxy_error TEXT`);
    } catch {
      /* column already exists */
    }
    // Migration for stores predating the operator-chosen "custom NO." serial.
    try {
      this.db.exec(`ALTER TABLE profiles ADD COLUMN custom_no TEXT NOT NULL DEFAULT ''`);
    } catch {
      /* column already exists */
    }
    // Migrations for the full-fidelity identity export. platform_os makes the
    // desktop platform an explicit stored value instead of one inferred from
    // the UA (a blank UA previously meant no --fingerprint-platform flag at
    // all, so the browser silently inherited the HOST os). The fp_* columns
    // hold the measured fingerprint, the fingerprint an import claimed, and
    // the comparison between them.
    for (const col of [
      "platform_os TEXT NOT NULL DEFAULT ''",
      "locale TEXT NOT NULL DEFAULT ''",
      "fp_observed_json TEXT NOT NULL DEFAULT ''",
      "fp_expected_json TEXT NOT NULL DEFAULT ''",
      "fp_verdict_json TEXT NOT NULL DEFAULT ''",
      "session_json TEXT NOT NULL DEFAULT ''",
      "session_restore_pending INTEGER NOT NULL DEFAULT 0",
    ]) {
      try {
        this.db.exec(`ALTER TABLE profiles ADD COLUMN ${col}`);
      } catch {
        /* column already exists */
      }
    }
    // Migrations for stores predating the AdsPower-parity bookkeeping columns
    // (created_at: profile creation; last_open_at: most recent launch). Both
    // surface through the AdsPower /api/v1/user/list facade.
    for (const col of ["created_at INTEGER NOT NULL DEFAULT 0", "last_open_at INTEGER NOT NULL DEFAULT 0", "cloud_version INTEGER", "ip_check_proxy TEXT"]) {
      try {
        this.db.exec(`ALTER TABLE profiles ADD COLUMN ${col}`);
      } catch {
        /* column already exists */
      }
    }
    this.completeClosedFingerprints();
  }

  private completeClosedFingerprints(profileId?: string): void {
    this.transaction(() => {
      const rows = this.db.query<any, [string | null]>(
        `SELECT * FROM profiles WHERE (?1 IS NULL OR id = ?1)
         AND id NOT IN (SELECT profile_id FROM launches)
         AND (locale = '' OR engine = 'firefox')`,
      ).all(profileId ?? null);
      const update = this.db.query("UPDATE profiles SET locale = ?, firefox_config_json = ?, ua = ? WHERE id = ?");
      for (const row of rows) {
        // Corrupt identities must still fail when read, not prevent the whole store from opening.
        let profile: Profile;
        try { profile = completeProfileFingerprint(rowToProfile(row)); } catch { continue; }
        const firefox = profile.firefox ? JSON.stringify(profile.firefox) : "";
        // A Firefox engine update also changes the version in the user agent.
        if (profile.locale !== row.locale || firefox !== row.firefox_config_json || profile.ua !== row.ua) {
          update.run(profile.locale!, firefox, profile.ua, profile.id);
        }
      }
    })();
  }

  close(): void {
    this.db.close();
  }

  /**
   * Use this in place of bun:sqlite's db.transaction(). That API prepares
   * statements that close() never finalizes, so the database file stays open
   * after close() and Windows refuses to delete or rename it. Nested calls
   * become savepoints, as they do there.
   */
  private transaction<A extends unknown[], T>(fn: (...args: A) => T): (...args: A) => T {
    return (...args) => {
      const nested = this.db.inTransaction;
      this.db.exec(nested ? "SAVEPOINT store_tx" : "BEGIN");
      try {
        const result = fn(...args);
        this.db.exec(nested ? "RELEASE store_tx" : "COMMIT");
        return result;
      } catch (error) {
        // SQLite has already ended the transaction after some errors.
        if (this.db.inTransaction) this.db.exec(nested ? "ROLLBACK TO store_tx; RELEASE store_tx" : "ROLLBACK");
        throw error;
      }
    };
  }

  /** Insert or replace a profile's identity. Preserves the existing seeded flag. */
  upsertProfile(p: Profile): void {
    // Defense in depth for direct hub/API/remote callers that bypass the import
    // parser. Invalid full-profile JSON must never reach persistent identity.
    assertValidProfile(p);
    const existing = this.db
      .query<{ seeded: number; trashed_at: number; engine: unknown; chromium_runtime: unknown; hardware_json: string; locale: string }, [string]>("SELECT seeded, trashed_at, engine, chromium_runtime, hardware_json, locale FROM profiles WHERE id = ?")
      .get(p.id);
    if (!p.locale && existing?.locale) p = { ...p, locale: existing.locale };
    // The runtime is fixed at creation. An edit or re-import that omits it keeps it.
    const storedRuntime = existing ? normalizeChromiumRuntime(existing.chromium_runtime, storedProfileEngine(existing.engine)) : undefined;
    if (!p.chromiumRuntime && storedRuntime) p = { ...p, chromiumRuntime: storedRuntime };
    // An edit or re-import that omits stored hardware keeps it. setHardware clears it.
    const storedHardware = existing?.hardware_json || "";
    if (!p.hardware && storedHardware) p = { ...p, hardware: JSON.parse(storedHardware) };
    if (!this.getLaunch(p.id)) p = completeProfileFingerprint(p);
    const browser = normalizeProfileEngine(p.engine, p.firefox);
    if (p.proxy && p.proxyError) throw new Error("profile cannot contain both a valid proxy and a proxy quarantine error");
    const proxy = p.proxyError ? null : normalizeProxySpec(p.proxy);
    const proxyError = p.proxyError?.trim() ?? "";
    if (existing?.trashed_at) throw new Error("Profile is in Trash; restore it before importing or editing it");
    if (existing && storedProfileEngine(existing.engine) !== browser.engine) {
      throw new Error("profile engine cannot change in place");
    }
    const chromiumRuntime = normalizeChromiumRuntime(p.chromiumRuntime, browser.engine);
    if (existing && storedRuntime !== chromiumRuntime) {
      throw new Error("profile Chromium runtime cannot change in place");
    }
    const hardware = normalizeProfileHardware(p.hardware);
    const hardwareJson = hardware ? JSON.stringify(hardware) : "";
    const seeded = existing ? existing.seeded : p.seeded ? 1 : 0;
    this.db
      .query(
        `INSERT INTO profiles
           (id, engine, chromium_runtime, hardware_json, firefox_config_json, acc_id, name, "group", platform, username, password, email, email_password, twofa, proxy_json, proxy_error, extensions_json, tags_json, custom_no, ua, timezone, timezone_manual, locale_manual, block_media, notes, locale,
            screen_width, screen_height, fingerprint_seed, platform_os, fp_observed_json, fp_expected_json, fp_verdict_json, cookies_json, seeded, created_at)
         -- fp_verdict_json is literal '': a verdict is a COMPUTED fact, written
         -- only by saveObservedFingerprint from a real measurement. If a caller
         -- could supply one, an import could hand itself a "verified" badge and
         -- the badge would mean nothing.
         VALUES ($id,$engine,$chromiumRuntime,$hardware,$firefox,$acc,$name,$group,$platform,$user,$pass,$email,$emailPass,$twofa,$proxy,$proxyError,$ext,$tags,$customNo,$ua,$tz,$tzManual,$localeManual,$blockMedia,$notes,$locale,$w,$h,$seed,$platformOs,$fpObserved,$fpExpected,'',$cookies,$seeded,$created)
         ON CONFLICT(id) DO UPDATE SET
           engine=$engine, firefox_config_json=$firefox, hardware_json=$hardware, timezone_manual=$tzManual, locale_manual=$localeManual, block_media=$blockMedia, notes=$notes,
           acc_id=$acc, name=$name, "group"=$group, platform=$platform, username=$user, password=$pass,
           email=$email, email_password=$emailPass, twofa=$twofa,
           -- An unrelated edit to a quarantined profile must preserve the raw
           -- legacy proxy for operator recovery. A valid replacement or an
           -- explicit clear removes the quarantine and writes the new value.
           proxy_json = CASE WHEN $proxyError <> '' THEN proxy_json ELSE $proxy END,
           proxy_error = CASE WHEN $proxyError <> '' THEN $proxyError ELSE NULL END,
           extensions_json=$ext, tags_json=$tags, custom_no=$customNo, ua=$ua,
           -- Timezone on re-import:
           --   * new lookup resolved one ($tz<>'')       -> use it
           --   * else proxy UNCHANGED                     -> keep stored value
           --     (a transient ip-api failure must not erase a still-valid tz)
           --   * else proxy changed/removed + no new tz   -> clear it
           --     (keeping it would emit --fingerprint-timezone for a proxy the
           --      profile no longer uses — a worse mismatch than the default).
           -- In ON CONFLICT DO UPDATE the bare column (proxy_json) is the OLD
           -- row value; $proxy is the incoming value. IS is null-safe.
           timezone = CASE
             WHEN $tz <> '' THEN $tz
             WHEN $proxyError <> '' THEN timezone
             WHEN proxy_json IS $proxy THEN timezone
             ELSE ''
           END,
           screen_width=$w, screen_height=$h, locale=$locale,
           fingerprint_seed=$seed, platform_os=$platformOs,
           -- An ordinary profile edit carries no capture. Preserving the stored
           -- one keeps a rename from erasing a measurement that is still true.
           fp_observed_json = CASE WHEN $fpObserved <> '' THEN $fpObserved ELSE fp_observed_json END,
           fp_expected_json = CASE WHEN $fpExpected <> '' THEN $fpExpected ELSE fp_expected_json END,
           -- A CHANGED expectation invalidates the verdict: one computed
           -- against the previous expectation must never be read as if it
           -- applied to this one. An unrelated edit (a rename, a group move)
           -- re-sends the same expectation and keeps its verdict. As everywhere
           -- in this clause, the bare column is the OLD row value.
           fp_verdict_json  = CASE
             WHEN $fpExpected <> '' AND $fpExpected IS NOT fp_expected_json THEN ''
             ELSE fp_verdict_json
           END,
           cookies_json=$cookies`,
      )
      .run({
        $id: p.id,
        $engine: browser.engine,
        $chromiumRuntime: chromiumRuntime ?? "",
        $hardware: hardwareJson,
        $firefox: browser.firefox ? JSON.stringify(browser.firefox) : "",
        $acc: p.accId,
        $name: p.name,
        $group: p.group,
        $platform: p.platform ?? "",
        $user: p.username,
        $pass: p.password,
        $email: p.email ?? "",
        $emailPass: p.emailPassword ?? "",
        $twofa: p.twofa,
        $proxy: proxy ? JSON.stringify(proxy) : null,
        $proxyError: proxyError || null,
        $ext: JSON.stringify(p.extensions ?? []),
        $tags: JSON.stringify(p.tags ?? []),
        $customNo: p.customNo ?? "",
        $ua: p.ua,
        $tz: p.timezone ?? "",
        $tzManual: p.timezoneManual ? 1 : 0,
        $localeManual: p.localeManual ? 1 : 0,
        $blockMedia: p.blockMedia ? 1 : 0,
        $notes: p.notes ?? null,
        $locale: p.locale ?? "",
        $w: p.screenWidth,
        $h: p.screenHeight,
        $seed: p.fingerprintSeed,
        $platformOs: p.platformOs ?? "",
        $fpObserved: p.fpObserved ? JSON.stringify(p.fpObserved) : "",
        $fpExpected: p.fpExpected ? JSON.stringify(p.fpExpected) : "",
        $cookies: JSON.stringify(p.cookies),
        $seeded: seeded,
        // Set on INSERT; preserved on re-import (the ON CONFLICT clause never
        // updates created_at). New profiles get a real timestamp; rows imported
        // before this column stay 0 (creation time was never recorded then).
        $created: Date.now(),
      });
    // An edit or re-import that omits the display scale keeps it; a Cloud copy that carries one sets it.
    if (p.displayScale !== undefined) this.setDisplayScale(p.id, p.displayScale);
    // The identity is fixed at creation: an edit or re-import that omits it keeps it; a Cloud copy that carries one sets it.
    const identity = chromiumRuntime ? normalizeProfileIdentity(p.identity) : undefined;
    if (identity) this.db.query("UPDATE profiles SET identity_json = ? WHERE id = ?").run(JSON.stringify(identity), p.id);
    if (p.group) this.registerGroup(p.group);
    this.onProfileSaved?.(p);
  }

  /**
   * "New identity": save the profile's fresh fingerprint and forget what the old one left here:
   * the saved session, cookies, cookies for the next start, the pinned display scale, stored
   * hardware, the stored identity and measured or imported fingerprints. An upsert alone keeps those it
   * is not given.
   */
  resetIdentity(p: Profile): void {
    this.transaction(() => {
      this.db.query(
        `UPDATE profiles SET session_json = '', session_restore_pending = 0, cookies_json = '[]', pending_cookies_json = '[]',
           seeded = 0, display_scale = 0, hardware_json = '', identity_json = '', fp_observed_json = '', fp_expected_json = '', fp_verdict_json = '', cloud_version = NULL
         WHERE id = ?`,
      ).run(p.id);
      this.upsertProfile(p);
    })();
  }

  /** Whether another profile, in Trash or not, has this id in other letter case. */
  hasCaseVariant(id: string): boolean {
    return !!this.db.query(`SELECT 1 FROM profiles WHERE lower(id) = lower(?) AND id <> ?`).get(id, id);
  }

  /** The proxy (proxyId) of the last open that could show the IP check page; null before the first one. */
  ipCheckProxy(id: string): string | null {
    return this.db.query<{ proxy: string | null }, [string]>("SELECT ip_check_proxy AS proxy FROM profiles WHERE id = ?").get(id)?.proxy ?? null;
  }

  setIpCheckProxy(id: string, proxy: string): void {
    this.db.query("UPDATE profiles SET ip_check_proxy = ? WHERE id = ?").run(proxy, id);
  }

  /** Pins (or clears, on an authoritative Cloud restore) the display scale a Chromium 155 profile's pages draw at. */
  setDisplayScale(id: string, scale: number | undefined): void {
    this.db.query("UPDATE profiles SET display_scale = ? WHERE id = ?").run(scale ?? 0, id);
  }

  /** Authoritative restores may set or clear stored Chromium identity metadata. */
  setIdentity(id: string, identity: Profile["identity"]): void {
    const normalized = normalizeProfileIdentity(identity);
    this.db.query("UPDATE profiles SET identity_json = ? WHERE id = ?").run(normalized ? JSON.stringify(normalized) : "", id);
  }

  /** Records the Cloud profile version mirrored in this local cache row, so restarts detect remote edits. */
  setCloudVersion(id: string, version: number | null): void {
    this.db.query("UPDATE profiles SET cloud_version = ? WHERE id = ?").run(version, id);
  }

  /** Explicit edits and authoritative restores may clear stored hardware; the engine then chooses. */
  setHardware(id: string, hardware: Profile["hardware"]): void {
    this.db.query("UPDATE profiles SET hardware_json = ? WHERE id = ?").run(hardware ? JSON.stringify(hardware) : "", id);
  }

  /** Explicit edits and authoritative restores may clear a saved timezone. */
  setTimezone(id: string, timezone: string): void {
    this.db.query("UPDATE profiles SET timezone = ? WHERE id = ?").run(timezone, id);
  }

  /** Apply a prevalidated profile batch atomically (all rows or none). */
  upsertProfiles(profiles: Profile[], sessions: ReadonlyMap<string, string> = new Map()): void {
    const apply = this.transaction((items: Profile[]) => {
      for (const profile of items) {
        this.upsertProfile(profile);
        const bundle = sessions.get(profile.id);
        if (bundle !== undefined) {
          this.saveSessionBundle(profile.id, bundle);
          this.db.query(`UPDATE profiles SET session_restore_pending = 1 WHERE id = ?`).run(profile.id);
        }
      }
    });
    apply(profiles);
  }

  getSessionBundle(id: string): string | null {
    return this.db.query<{ session_json: string }, [string]>(
      `SELECT session_json FROM profiles WHERE id = ?`,
    ).get(id)?.session_json || null;
  }

  getPendingSessionBundle(id: string): string | null {
    return this.db.query<{ session_json: string }, [string]>(
      `SELECT session_json FROM profiles WHERE id = ? AND session_restore_pending = 1`,
    ).get(id)?.session_json || null;
  }

  /** Capturing live state must never arm an import restore. */
  saveSessionBundle(id: string, bundle: string): void {
    this.db.query(`UPDATE profiles SET session_json = ? WHERE id = ?`).run(bundle, id);
  }

  markSessionRestored(id: string, bundle: string): void {
    this.db.query(`UPDATE profiles SET session_restore_pending = 0 WHERE id = ? AND session_json = ?`).run(id, bundle);
  }

  getProfile(id: string): Profile | null {
    const row = this.db
      .query<any, [string]>(`SELECT * FROM profiles WHERE id = ? AND trashed_at = 0`)
      .get(id);
    return row ? rowToProfile(row) : null;
  }

  listProfiles(): Profile[] {
    return this.db.query<any, []>(`SELECT * FROM profiles WHERE trashed_at = 0 ORDER BY id`).all().map(rowToProfile);
  }

  /** What a Cloud roster row shows from the local copy, read in one query without parsing whole profiles. */
  listRosterFields(): Map<string, Pick<Profile, "engine" | "chromiumRuntime" | "proxy" | "proxyError"> & { serial: number; cloudVersion?: number }> {
    const rows = this.db.query<any, []>(
      `SELECT rowid AS serial, id, engine, chromium_runtime, proxy_json, proxy_error, cloud_version FROM profiles WHERE trashed_at = 0`,
    ).all();
    return new Map(rows.map((row) => {
      const engine = storedProfileEngine(row.engine);
      const stored = readStoredProxy(row.proxy_json, row.proxy_error);
      return [row.id, {
        serial: row.serial,
        engine,
        ...(engine === "chromium" && row.chromium_runtime === "aliasmode" ? { chromiumRuntime: "aliasmode" as const } : {}),
        proxy: stored.proxy,
        ...(stored.error ? { proxyError: stored.error } : {}),
        ...(typeof row.cloud_version === "number" ? { cloudVersion: row.cloud_version } : {}),
      }];
    }));
  }

  count(): number {
    return this.db.query<{ n: number }, []>(`SELECT COUNT(*) AS n FROM profiles WHERE trashed_at = 0`).get()!.n;
  }

  isTrashed(id: string): boolean {
    return !!this.db.query(`SELECT 1 FROM profiles WHERE id = ? AND trashed_at > 0`).get(id);
  }

  listTrashed(): Array<{ id: string; name: string; group: string; trashedAt: number }> {
    return this.db.query<{ id: string; name: string; group: string; trashedAt: number }, []>(
      `SELECT id, name, "group", trashed_at AS trashedAt FROM profiles WHERE trashed_at > 0 ORDER BY trashed_at DESC, id`,
    ).all();
  }

  trashProfile(id: string): boolean {
    return this.transaction(() => {
      const changed = this.db.query(`UPDATE profiles SET trashed_at = ? WHERE id = ? AND trashed_at = 0`).run(Date.now(), id);
      if (changed.changes) this.clearAgentTemporary(id);
      return changed.changes > 0;
    })();
  }

  restoreProfile(id: string): boolean {
    return this.transaction(() => {
      const row = this.db.query<{ group: string }, [string]>(
        `SELECT "group" FROM profiles WHERE id = ? AND trashed_at > 0`,
      ).get(id);
      if (!row) return false;
      this.db.query(`UPDATE profiles SET trashed_at = 0 WHERE id = ?`).run(id);
      this.registerGroup(row.group);
      return true;
    })();
  }

  /** Cookies the next launch sets. A cookie with the same name, domain, path and partition replaces the older one. */
  addPendingCookies(id: string, cookies: CookieRecord[]): number {
    return this.transaction(() => {
      const row = this.db.query<{ pending_cookies_json: string }, [string]>(
        `SELECT pending_cookies_json FROM profiles WHERE id = ? AND trashed_at = 0`,
      ).get(id);
      if (!row) throw new Error(`Unknown profile: ${id}`);
      const merged = mergeCookies(safeParse<CookieRecord[]>(row.pending_cookies_json, []), cookies);
      this.db.query(`UPDATE profiles SET pending_cookies_json = ? WHERE id = ?`).run(JSON.stringify(merged), id);
      return merged.length;
    })();
  }

  getPendingCookies(id: string): CookieRecord[] {
    const row = this.db.query<{ pending_cookies_json: string }, [string]>(
      `SELECT pending_cookies_json FROM profiles WHERE id = ?`,
    ).get(id);
    return row ? safeParse<CookieRecord[]>(row.pending_cookies_json, []) : [];
  }

  /** Remove the pending cookies a launch set. Cookies added during that launch stay pending. */
  clearPendingCookies(id: string, applied: CookieRecord[]): void {
    this.transaction(() => {
      const done = new Set(applied.map((cookie) => JSON.stringify(cookie)));
      const left = this.getPendingCookies(id).filter((cookie) => !done.has(JSON.stringify(cookie)));
      this.db.query(`UPDATE profiles SET pending_cookies_json = ? WHERE id = ?`).run(JSON.stringify(left), id);
    })();
  }

  /** Pending cookie count per profile with any. */
  pendingCookieCounts(): Map<string, number> {
    return new Map(this.db.query<{ id: string; n: number }, []>(
      `SELECT id, json_array_length(pending_cookies_json) AS n FROM profiles WHERE pending_cookies_json <> '[]'`,
    ).all().map((row) => [row.id, row.n] as const));
  }

  markSeeded(id: string): void {
    this.db.query(`UPDATE profiles SET seeded = 1 WHERE id = ?`).run(id);
  }

  /**
   * Record a capture and, when there was something to check it against, the
   * verdict. Deliberately narrow: this is the launch path's only write, and it
   * must not be able to touch identity, credentials or the expectation.
   */
  saveObservedFingerprint(
    profileId: string,
    observed: ObservedFingerprint,
    verdict: FingerprintVerdict | null,
  ): void {
    this.db
      .query(`UPDATE profiles SET fp_observed_json = ?, fp_verdict_json = ? WHERE id = ?`)
      .run(JSON.stringify(observed), verdict ? JSON.stringify(verdict) : "", profileId);
  }

  /** Delete a profile and its launch row. Returns true if a row was removed. */
  deleteProfile(id: string): boolean {
    this.db.query(`DELETE FROM launches WHERE profile_id = ?`).run(id);
    this.db.query(`DELETE FROM agent_temporary_profiles WHERE profile_id = ?`).run(id);
    const res = this.db.query(`DELETE FROM profiles WHERE id = ?`).run(id);
    return Number(res.changes) > 0;
  }

  markAgentTemporary(profileId: string): void {
    assertSafeProfileId(profileId);
    this.db.query(
      `INSERT INTO agent_temporary_profiles (profile_id, created_at) VALUES (?, ?)
       ON CONFLICT(profile_id) DO NOTHING`,
    ).run(profileId, Date.now());
  }

  clearAgentTemporary(profileId: string): void {
    this.db.query(`DELETE FROM agent_temporary_profiles WHERE profile_id = ?`).run(profileId);
  }

  listAgentTemporary(): string[] {
    return this.db
      .query<{ profile_id: string }, []>(`SELECT profile_id FROM agent_temporary_profiles ORDER BY created_at, profile_id`)
      .all()
      .map((row) => row.profile_id);
  }

  /**
   * Reassign profiles to a group and materialize that group's extension defaults.
   * Unknown ids and profiles already in the destination are ignored.
   */
  setGroup(ids: string[], group: string): number {
    if (ids.length === 0) return 0;
    const destination = group.trim();
    const move = this.transaction((profileIds: string[]) => {
      if (destination) this.registerGroup(destination);
      let changed = 0;
      for (const id of profileIds) {
        const profile = this.getProfile(id);
        if (!profile || profile.group === destination) continue;
        const previousGroup = profile.group;
        profile.group = destination;
        this.applyGroupExtensionDefaults(profile, previousGroup, false);
        this.upsertProfile(profile);
        changed++;
      }
      return changed;
    });
    return move(ids);
  }

  /** Register a group so it persists (and stays listed) with zero profiles. */
  registerGroup(name: string): void {
    const n = name.trim();
    if (n) this.db.query(`INSERT OR IGNORE INTO groups (name) VALUES (?)`).run(n);
  }

  listFolders(): Array<{ name: string; parentName: string | null; label: string }> {
    return this.db.query<{ name: string; parentName: string | null; label: string }, []>(
      `SELECT name, parent_name AS parentName, COALESCE(label, name) AS label FROM groups ORDER BY name`,
    ).all();
  }

  createGroup(label: string, parentName: string | null = null): { name: string; parentName: string | null; label: string } {
    const value = label.trim();
    if (!value) throw new Error("group name required");
    return this.transaction(() => {
      const folders = this.listFolders();
      if (parentName !== null && !folders.some((folder) => folder.name === parentName)) throw new Error("parent folder not found");
      const name = parentName === null ? value : `${parentName}/${value}`;
      const existing = folders.find((folder) => folder.name === name);
      if (existing && (existing.parentName !== parentName || existing.label !== value)) throw new Error("folder already exists");
      if (!existing) this.db.query(`INSERT INTO groups (name, parent_name, label) VALUES (?, ?, ?)`).run(name, parentName, value);
      return { name, parentName, label: value };
    })();
  }

  private rewriteGroup(from: string, label: string, parentName?: string | null): { moved: number; name: string } {
    return this.transaction(() => {
      const folders = this.listFolders();
      const branch = folderTree(folders).filter((folder) => folder.name === from || folder.ancestors.includes(from));
      const root = branch[0];
      if (!root) throw new Error("folder not found");
      const parent = parentName === undefined ? root.parentName : parentName;
      if (!label.trim()) throw new Error("group name required");
      if (parent !== null && (!folders.some((folder) => folder.name === parent) || branch.some((folder) => folder.name === parent))) {
        throw new Error("invalid parent folder");
      }
      const names = new Map<string, string>();
      for (const folder of branch) {
        const nextParent = folder === root ? parent : names.get(folder.parentName!)!;
        const nextLabel = folder === root ? label.trim() : folder.label;
        names.set(folder.name, nextParent === null ? nextLabel : `${nextParent}/${nextLabel}`);
      }
      const targets = new Set(names.values());
      if (targets.size !== names.size || folders.some((folder) => !names.has(folder.name) && targets.has(folder.name))) throw new Error("folder already exists");
      let moved = 0;
      const temporary = new Map(branch.map((folder) => [folder.name, `folder-move-${crypto.randomUUID()}`]));
      for (const folder of branch) {
        const temp = temporary.get(folder.name)!;
        this.db.query(`UPDATE groups SET name = ? WHERE name = ?`).run(temp, folder.name);
        this.db.query(`UPDATE groups SET parent_name = ? WHERE parent_name = ?`).run(temp, folder.name);
        moved += this.db.query(`UPDATE profiles SET "group" = ? WHERE "group" = ?`).run(temp, folder.name).changes;
      }
      for (const folder of branch) {
        const name = names.get(folder.name)!;
        const temp = temporary.get(folder.name)!;
        this.db.query(`UPDATE groups SET name = ?, parent_name = ?, label = ? WHERE name = ?`)
          .run(name, folder === root ? parent : names.get(folder.parentName!)!, folder === root ? label.trim() : folder.label, temp);
        this.db.query(`UPDATE groups SET parent_name = ? WHERE parent_name = ?`).run(name, temp);
        this.db.query(`UPDATE profiles SET "group" = ? WHERE "group" = ?`).run(name, temp);
      }
      return { moved, name: names.get(from)! };
    })();
  }

  moveGroup(name: string, parentName: string | null): { name: string; parentName: string | null; label: string } {
    const folder = this.listFolders().find((item) => item.name === name);
    if (!folder) throw new Error("folder not found");
    const result = this.rewriteGroup(name, folder.label, parentName);
    return { name: result.name, parentName, label: folder.label };
  }

  getGroupExtensionDefaults(name: string): string[] {
    const n = name.trim();
    if (!n) return [];
    const row = this.db
      .query<{ extensions: string }, [string]>(
        `SELECT extension_defaults_json AS extensions FROM groups WHERE name = ?`,
      )
      .get(n);
    return normalizeExtensionIds(safeParse<string[]>(row?.extensions, []));
  }

  listGroupExtensionDefaults(): Array<{ name: string; extensions: string[] }> {
    return this.listGroups().map((name) => ({
      name,
      extensions: this.getGroupExtensionDefaults(name),
    }));
  }

  /** Replace a group's default and every current member's materialized assignment. */
  setGroupExtensionDefaults(name: string, extensionIds: string[]): number {
    const group = name.trim();
    if (!group) throw new Error("group name required");
    const defaultExtensions = normalizeExtensionIds(extensionIds);
    const apply = this.transaction(() => {
      this.registerGroup(group);
      this.db.query(`UPDATE groups SET extension_defaults_json = ? WHERE name = ?`)
        .run(JSON.stringify(defaultExtensions), group);
      let changed = 0;
      for (const profile of this.listProfiles()) {
        if (profile.group !== group) continue;
        if (sameStrings(profile.extensions ?? [], defaultExtensions)) continue;
        profile.extensions = [...defaultExtensions];
        this.upsertProfile(profile);
        changed++;
      }
      return changed;
    });
    return apply();
  }

  /** Apply a named destination's default unless assignments were explicitly supplied. */
  applyGroupExtensionDefaults(profile: Profile, previousGroup: string | null, extensionsExplicit: boolean): void {
    const destination = profile.group.trim();
    if (extensionsExplicit || !destination || previousGroup?.trim() === destination) return;
    profile.extensions = this.getGroupExtensionDefaults(destination);
  }

  /**
   * Rename a group: move every member profile from `from` to `to`, and migrate
   * its defaults. Existing flat leaf groups retain their legacy merge behavior.
   */
  renameGroup(from: string, to: string): number {
    const source = from.trim(), destination = to.trim();
    if (!source || !destination || source === destination) return 0;
    const folders = this.listFolders();
    const sourceFolder = folders.find((folder) => folder.name === source);
    if (!sourceFolder) return 0;
    const destinationFolder = folders.find((folder) => folder.name === destination);
    if (!destinationFolder || sourceFolder.parentName !== null || destinationFolder.parentName !== null ||
        folders.some((folder) => folder.parentName === source || folder.parentName === destination)) {
      return this.rewriteGroup(source, destination).moved;
    }
    const rename = this.transaction(() => {
      const destinationExists = !!this.db
        .query<{ found: number }, [string]>(`SELECT 1 AS found FROM groups WHERE name = ?`)
        .get(destination);
      if (!destinationExists) {
        this.db.query(`INSERT INTO groups (name, extension_defaults_json) VALUES (?, ?)`)
          .run(destination, JSON.stringify(this.getGroupExtensionDefaults(source)));
      }
      const res = this.db.query(`UPDATE profiles SET "group" = ? WHERE "group" = ? AND trashed_at = 0`)
        .run(destination, source);
      this.db.query(`DELETE FROM groups WHERE name = ?`).run(source);
      return Number(res.changes);
    });
    return rename();
  }

  /**
   * Delete a group. Members aren't deleted — they're moved to "ungrouped" (empty
   * group), matching AdsPower. Materialized extension assignments are preserved.
   */
  deleteGroup(name: string): number {
    const n = name.trim();
    const remove = this.transaction(() => {
      if (this.db.query(`SELECT 1 FROM groups WHERE parent_name = ?`).get(n)) throw new Error("Move or delete subfolders first.");
      const res = this.db.query(`UPDATE profiles SET "group" = '' WHERE "group" = ? AND trashed_at = 0`).run(n);
      this.db.query(`DELETE FROM groups WHERE name = ?`).run(n);
      return Number(res.changes);
    });
    return remove();
  }

  /** Distinct group names: the registry unioned with any labels live on profiles. */
  listGroups(): string[] {
    return this.db
      .query<{ name: string }, []>(
        `SELECT name FROM groups WHERE name <> ''
         UNION SELECT DISTINCT "group" FROM profiles WHERE "group" <> '' AND trashed_at = 0
         ORDER BY name`,
      )
      .all()
      .map((r) => r.name);
  }

  /** Set a profile's display name (AdsPower user/update). No-op for unknown ids. */
  rename(id: string, name: string): void {
    this.db.query(`UPDATE profiles SET name = ? WHERE id = ? AND trashed_at = 0`).run(name, id);
  }

  // --- Extensions ----------------------------------------------------------

  /** Register (or replace) an uploaded extension. */
  addExtension(ext: { id: string; name: string; loadDir: string }): void {
    this.db
      .query(
        `INSERT INTO extensions (id, name, load_dir, created_at) VALUES (?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name, load_dir=excluded.load_dir`,
      )
      .run(ext.id, ext.name, ext.loadDir, Date.now());
  }

  listExtensions(): Array<{ id: string; name: string; loadDir: string }> {
    return this.db
      .query<{ id: string; name: string; loadDir: string }, []>(
        `SELECT id, name, load_dir AS loadDir FROM extensions ORDER BY name COLLATE NOCASE`,
      )
      .all();
  }

  getExtension(id: string): { id: string; name: string; loadDir: string } | null {
    return (
      this.db
        .query<{ id: string; name: string; loadDir: string }, [string]>(
          `SELECT id, name, load_dir AS loadDir FROM extensions WHERE id = ?`,
        )
        .get(id) ?? null
    );
  }

  deleteExtension(id: string): void {
    this.db.query(`DELETE FROM extensions WHERE id = ?`).run(id);
  }

  listFingerprintPresets(): FingerprintPreset[] {
    return this.db
      .query<{ name: string; settings: string; isDefault: number }, []>(
        `SELECT name, settings_json AS settings, is_default AS isDefault FROM fingerprint_presets ORDER BY name COLLATE NOCASE`,
      )
      .all()
      .map((row) => {
        let settings: FingerprintPreset["settings"] = {};
        try { settings = JSON.parse(row.settings) ?? {}; } catch { /* a damaged row lists with no settings */ }
        return { name: row.name, settings, isDefault: row.isDefault === 1 };
      });
  }

  /** Create or replace a preset by name. Making it the default clears the previous default. */
  saveFingerprintPreset(preset: FingerprintPreset): void {
    this.transaction(() => {
      if (preset.isDefault) this.db.query(`UPDATE fingerprint_presets SET is_default = 0`).run();
      this.db
        .query(
          `INSERT INTO fingerprint_presets (name, settings_json, is_default, updated_at) VALUES (?,?,?,?)
           ON CONFLICT(name) DO UPDATE SET settings_json=excluded.settings_json, is_default=excluded.is_default, updated_at=excluded.updated_at`,
        )
        .run(preset.name, JSON.stringify(preset.settings), preset.isDefault ? 1 : 0, Date.now());
    })();
  }

  deleteFingerprintPreset(name: string): boolean {
    return this.db.query(`DELETE FROM fingerprint_presets WHERE name = ?`).run(name).changes > 0;
  }

  // ---- Proxy check results and saved proxies: kept on this computer, in every mode. ----
  // `proxy_id` is a hash of the proxy (see proxyId), so a check result holds no address and no login.

  saveProxyCheck(id: string, check: SavedProxyCheck): void {
    this.db
      .query(
        `INSERT INTO proxy_checks (proxy_id, status, reason, ip, country, checked_at) VALUES (?,?,?,?,?,?)
         ON CONFLICT(proxy_id) DO UPDATE SET status=excluded.status, reason=excluded.reason, ip=excluded.ip, country=excluded.country, checked_at=excluded.checked_at`,
      )
      .run(id, check.status, check.reason ?? null, check.ip ?? null, check.country ?? null, check.checkedAt);
  }

  listProxyChecks(): Map<string, SavedProxyCheck> {
    const rows = this.db
      .query<{ id: string; status: SavedProxyCheck["status"]; reason: string | null; ip: string | null; country: string | null; checkedAt: number }, []>(
        `SELECT proxy_id AS id, status, reason, ip, country, checked_at AS checkedAt FROM proxy_checks`,
      )
      .all();
    return new Map(rows.map((row) => [row.id, {
      status: row.status, checkedAt: row.checkedAt,
      ...(row.reason ? { reason: row.reason } : {}), ...(row.ip ? { ip: row.ip } : {}), ...(row.country ? { country: row.country } : {}),
    }]));
  }

  /** Drops the results of proxies that are gone. */
  keepProxyChecks(ids: ReadonlySet<string>): void {
    for (const table of ["proxy_checks", "proxy_exits"]) {
      const gone = this.db.query<{ id: string }, []>(`SELECT proxy_id AS id FROM ${table}`).all().filter((row) => !ids.has(row.id));
      if (!gone.length) continue;
      this.transaction(() => { for (const row of gone) this.db.query(`DELETE FROM ${table} WHERE proxy_id = ?`).run(row.id); })();
    }
  }

  /**
   * Keeps the last known exit country of a proxy, and the country before a change until the user
   * dismisses it or it returns. The same exit address is the same exit: lookup services can name
   * different countries for one address. `rotating` comes from a check; without it, or from a check with
   * one answer only, the last one stays.
   */
  noteProxyExit(id: string, exit: { country?: string; ip?: string; rotating?: boolean; successes?: number }): void {
    const row = this.db
      .query<{ country: string; ip: string | null; previous: string | null; rotating: number }, [string]>(
        `SELECT country, ip, previous, rotating FROM proxy_exits WHERE proxy_id = ?`,
      )
      .get(id);
    const found = exit.country?.toUpperCase();
    const country = row && exit.ip && exit.ip === row.ip ? row.country : found ?? row?.country;
    if (!country) return;
    // One answer is one address: it cannot show that a proxy does not rotate.
    const rotating = (exit.successes === 1 ? undefined : exit.rotating) ?? row?.rotating === 1;
    let previous = row?.previous ?? null;
    if (row && country !== row.country) previous = country === previous ? null : previous ?? row.country;
    this.db
      .query(`INSERT OR REPLACE INTO proxy_exits (proxy_id, country, ip, previous, rotating) VALUES (?,?,?,?,?)`)
      // The kept address is the one the kept country belongs to: an answer without a country changes neither.
      .run(id, country, (found ? exit.ip : row?.ip) ?? null, rotating ? null : previous, rotating ? 1 : 0);
  }

  /** Proxies whose exit country changed and whose warning the user has not dismissed. */
  listProxyCountryChanges(): Map<string, { from: string; to: string }> {
    const rows = this.db
      .query<{ id: string; from: string; to: string }, []>(`SELECT proxy_id AS id, previous AS "from", country AS "to" FROM proxy_exits WHERE previous IS NOT NULL`)
      .all();
    return new Map(rows.map((row) => [row.id, { from: row.from, to: row.to }]));
  }

  dismissProxyCountryChange(id: string): void {
    this.db.query(`UPDATE proxy_exits SET previous = NULL WHERE proxy_id = ?`).run(id);
  }

  /** The provider link that gives a proxy a new IP, or "". It can hold a token: treat it like the proxy password. */
  getProxyLink(id: string): string {
    return this.db.query<{ url: string }, [string]>(`SELECT url FROM proxy_links WHERE proxy_id = ?`).get(id)?.url ?? "";
  }

  /** An empty link removes it. `owner` is the Cloud account it was saved in, or "" for this computer alone. */
  setProxyLink(id: string, url: string, owner = ""): void {
    if (url) this.db.query(`INSERT OR REPLACE INTO proxy_links (proxy_id, url, owner) VALUES (?,?,?)`).run(id, url, owner);
    else this.db.query(`DELETE FROM proxy_links WHERE proxy_id = ?`).run(id);
  }

  listProxyLinkIds(owner?: string): string[] {
    return this.db.query<{ id: string; owner: string }, []>(`SELECT proxy_id AS id, owner FROM proxy_links`).all()
      .filter((row) => owner === undefined || row.owner === owner).map((row) => row.id);
  }

  /** The proxies of the profiles stored here, also those in Trash. `localOnly` leaves out copies of Cloud profiles. */
  listStoredProxies(localOnly: boolean): ProxySpec[] {
    return this.db.query<any, []>(`SELECT proxy_json, proxy_error FROM profiles${localOnly ? " WHERE cloud_version IS NULL" : ""}`).all()
      .flatMap((row) => {
        const { proxy, error } = readStoredProxy(row.proxy_json, row.proxy_error);
        return proxy && !error ? [proxy] : [];
      });
  }

  /** The proxy of one Cloud profile as this app just saw or saved it, so its marks show before the next listing. */
  setProxyCheckProfile(profileId: string, proxyId: string | undefined): void {
    if (proxyId) this.db.query(`INSERT OR REPLACE INTO proxy_check_profiles (profile_id, proxy_id) VALUES (?,?)`).run(profileId, proxyId);
    else this.db.query(`DELETE FROM proxy_check_profiles WHERE profile_id = ?`).run(profileId);
  }

  /**
   * Which proxy each Cloud profile had when it was last listed. Local profiles need no such record.
   * A profile that a listing leaves out keeps its record: Cloud does not list the profiles in Trash.
   */
  setProxyCheckProfiles(proxies: ReadonlyMap<string, string | undefined>): void {
    this.transaction(() => { for (const [profileId, id] of proxies) this.setProxyCheckProfile(profileId, id); })();
  }

  listProxyCheckProfiles(): Map<string, string> {
    return new Map(this.db.query<{ profileId: string; id: string }, []>(`SELECT profile_id AS profileId, proxy_id AS id FROM proxy_check_profiles`).all().map((row) => [row.profileId, row.id]));
  }

  /** Saves proxies that no profile uses yet. A proxy that is already saved is not added again. Returns the new ones. */
  addPoolProxies(entries: ReadonlyArray<{ id: string; proxy: ProxySpec }>): string[] {
    const added: string[] = [];
    this.transaction(() => {
      for (const entry of entries) {
        const done = this.db.query(`INSERT OR IGNORE INTO proxy_pool (proxy_id, proxy_json, added_at) VALUES (?,?,?)`).run(entry.id, JSON.stringify(entry.proxy), Date.now());
        if (done.changes > 0) added.push(entry.id);
      }
    })();
    return added;
  }

  listPoolProxies(): Array<{ id: string; proxy: ProxySpec; addedAt: number }> {
    return this.db
      .query<{ id: string; proxy: string; addedAt: number }, []>(`SELECT proxy_id AS id, proxy_json AS proxy, added_at AS addedAt FROM proxy_pool ORDER BY added_at, rowid`)
      .all()
      .flatMap((row) => {
        let proxy: ProxySpec | null = null;
        try { proxy = normalizeProxySpec(JSON.parse(row.proxy)); } catch { /* a damaged row is not listed */ }
        return proxy ? [{ id: row.id, proxy, addedAt: row.addedAt }] : [];
      });
  }

  removePoolProxies(ids: readonly string[]): number {
    let removed = 0;
    this.transaction(() => { for (const id of ids) removed += this.db.query(`DELETE FROM proxy_pool WHERE proxy_id = ?`).run(id).changes; })();
    return removed;
  }

  countPoolProxies(): number {
    return this.db.query<{ total: number }, []>(`SELECT COUNT(*) AS total FROM proxy_pool`).get()?.total ?? 0;
  }

  /** Remove an extension id from every profile and group default that contains it. */
  unassignExtension(id: string): void {
    const unassign = this.transaction(() => {
      for (const group of this.listGroupExtensionDefaults()) {
        if (!group.extensions.includes(id)) continue;
        this.db.query(`UPDATE groups SET extension_defaults_json = ? WHERE name = ?`)
          .run(JSON.stringify(group.extensions.filter((item) => item !== id)), group.name);
      }
      for (const profile of this.listProfiles()) {
        if (!profile.extensions?.includes(id)) continue;
        profile.extensions = profile.extensions.filter((item) => item !== id);
        this.upsertProfile(profile);
      }
    });
    unassign();
  }

  /**
   * Add or remove one extension id across many profiles (bulk assign). The
   * assignment list is treated as a set (no duplicates). Unknown profile ids are
   * skipped. Returns how many profiles changed.
   */
  assignExtension(ids: string[], extId: string, add: boolean): number {
    let changed = 0;
    for (const id of ids) {
      const p = this.getProfile(id);
      if (!p) continue;
      const set = new Set(p.extensions ?? []);
      const had = set.has(extId);
      if (add) set.add(extId);
      else set.delete(extId);
      if (set.size === (p.extensions?.length ?? 0) && had === add) continue; // no change
      p.extensions = [...set];
      this.upsertProfile(p);
      changed++;
    }
    return changed;
  }

  /**
   * Rows for the AdsPower-compatible /api/v1/user/list + group/list facade.
   * `serial` is the SQLite rowid (stable — upsert uses ON CONFLICT DO UPDATE,
   * not REPLACE), standing in for AdsPower's serial_number. Timestamps are ms.
   */
  listUserRecords(): Array<{
    id: string;
    name: string;
    group: string;
    createdAt: number;
    lastOpenAt: number;
    serial: number;
    fpVerdict: string;
    fpCapturedAt: string;
  }> {
    return this.db
      .query<any, []>(
        `SELECT id, name, "group" AS grp, created_at AS c, last_open_at AS l, rowid AS s,
                fp_verdict_json AS fpv, fp_observed_json AS fpo
           FROM profiles WHERE trashed_at = 0 ORDER BY rowid`,
      )
      .all()
      .map((r) => ({
        id: r.id,
        name: r.name ?? "",
        group: r.grp ?? "",
        createdAt: r.c ?? 0,
        lastOpenAt: r.l ?? 0,
        serial: r.s,
        fpVerdict: safeParse<{ verdict?: string }>(r.fpv, {}).verdict ?? "",
        fpCapturedAt: safeParse<{ capturedAt?: string }>(r.fpo, {}).capturedAt ?? "",
      }));
  }

  /** This profile's serial (SQLite rowid) — AdsPower's serial_number stand-in. Null if unknown. */
  /** The profile's most recent launch here, ms; 0 before the first one. */
  lastOpenAt(profileId: string): number {
    return this.db.query<{ at: number }, [string]>("SELECT last_open_at AS at FROM profiles WHERE id = ?").get(profileId)?.at ?? 0;
  }

  getSerial(profileId: string): number | null {
    const row = this.db
      .query<{ s: number }, [string]>(`SELECT rowid AS s FROM profiles WHERE id = ?`)
      .get(profileId);
    return row ? row.s : null;
  }

  /**
   * Per-profile bookkeeping the roster shows but that does not live on Profile:
   * the serial (rowid) plus creation/last-open timestamps. One query for a whole
   * roster render rather than a lookup per row.
   */
  listProfileMeta(): Map<string, { serial: number; createdAt: number; lastOpenAt: number }> {
    return new Map(
      this.db
        .query<{ id: string; s: number; c: number; l: number }, []>(
          `SELECT id, rowid AS s, created_at AS c, last_open_at AS l FROM profiles WHERE trashed_at = 0`,
        )
        .all()
        .map((row) => [row.id, { serial: row.s, createdAt: row.c ?? 0, lastOpenAt: row.l ?? 0 }] as const),
    );
  }

  recordLaunch(info: LaunchInfo): void {
    const firefox = info as LaunchInfo & {
      engine?: "chromium" | "firefox";
      firefoxOwner?: unknown;
      ownerBinaryPath?: string;
    };
    this.db
      .query(
        `INSERT INTO launches
           (profile_id, pid, debug_port, ws, started_at, relay_port, session_base_version,
            binary_path, user_data_dir, binary_sha256, persona_digest, headless,
            search_bootstrap_revision, process_group_id, root_start_time,
            engine, firefox_owner_json, owner_binary_path, persona_json)
         VALUES ($id,$pid,$port,$ws,$at,$relay,$base,$binary,$data,$binary_sha,$persona,$headless,$search_bootstrap,$pgid,$root_start,
                 $engine,$firefox_owner,$owner_binary,$persona_json)
         ON CONFLICT(profile_id) DO UPDATE SET
           pid=$pid, debug_port=$port, ws=$ws, started_at=$at, relay_port=$relay,
           session_base_version=$base, binary_path=$binary, user_data_dir=$data,
           binary_sha256=$binary_sha, persona_digest=$persona, headless=$headless,
           search_bootstrap_revision=$search_bootstrap,
           process_group_id=$pgid, root_start_time=$root_start,
           engine=$engine, firefox_owner_json=$firefox_owner, owner_binary_path=$owner_binary,
           persona_json=$persona_json`,
      )
      .run({
        $id: info.profileId,
        $pid: info.pid,
        $port: info.debugPort,
        $ws: info.ws,
        $at: info.startedAt,
        $relay: info.relayPort ?? null,
        $base: info.sessionBaseVersion ?? null,
        $binary: info.binaryPath ?? null,
        $data: info.userDataDir ?? null,
        $binary_sha: info.binarySha256 ?? null,
        $persona: info.personaDigest ?? null,
        $headless: info.headless === undefined ? null : Number(info.headless),
        $search_bootstrap: info.searchBootstrapRevision ?? null,
        $pgid: info.processGroupId ?? null,
        $root_start: info.rootStartTime ?? null,
        $engine: firefox.engine ?? null,
        $firefox_owner: firefox.firefoxOwner === undefined ? null : JSON.stringify(firefox.firefoxOwner),
        $owner_binary: firefox.ownerBinaryPath ?? null,
        $persona_json: info.persona ? JSON.stringify(info.persona) : null,
      });
    // Mirror the launch time onto the profile so the AdsPower user/list facade
    // can report last_open_time (the launches row is deleted on stop).
    this.db.query(`UPDATE profiles SET last_open_at = ? WHERE id = ?`).run(info.startedAt, info.profileId);
  }

  /** Record the launch identity of a launch made before it was stored. */
  setLaunchPersona(profileId: string, startedAt: number, persona: LaunchPersona): void {
    this.db.query(`UPDATE launches SET persona_json = ? WHERE profile_id = ? AND started_at = ? AND persona_json IS NULL`)
      .run(JSON.stringify(persona), profileId, startedAt);
  }

  updateLaunchSessionBaseVersion(profileId: string, version: number): void {
    this.db.query(`UPDATE launches SET session_base_version = ? WHERE profile_id = ?`).run(version, profileId);
  }

  getLaunch(profileId: string): LaunchInfo | null {
    const row = this.db
      .query<any, [string]>(`SELECT * FROM launches WHERE profile_id = ?`)
      .get(profileId);
    return row ? rowToLaunch(row) : null;
  }

  listLaunches(): LaunchInfo[] {
    return this.db.query<any, []>(`SELECT * FROM launches`).all().map(rowToLaunch);
  }

  clearLaunch(profileId: string): void {
    this.transaction(() => {
      this.db.query(`DELETE FROM launches WHERE profile_id = ?`).run(profileId);
      this.completeClosedFingerprints(profileId);
    })();
  }
}

function normalizeExtensionIds(ids: string[]): string[] {
  return [...new Set(ids.map(String).map((id) => id.trim()).filter(Boolean))];
}

function sameStrings(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

/** Parse a JSON column defensively so one corrupt row can't break list/diagnose. */
function safeParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== "string" || raw === "") return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/**
 * Spread-friendly optional JSON column: absent (not `undefined`) when the
 * column is blank, so a profile that has never been probed does not carry
 * three explicit `undefined` keys into every comparison and serialization.
 */
function optionalJson<T>(key: string, raw: unknown): Record<string, T> {
  if (typeof raw !== "string" || raw === "") return {};
  try {
    return { [key]: JSON.parse(raw) as T };
  } catch {
    return {};
  }
}

function rowToProfile(row: any): Profile {
  const browser = normalizeProfileEngine(row.engine, readStoredFirefoxConfig(row.firefox_config_json));
  const stored = readStoredProxy(row.proxy_json, row.proxy_error);
  return {
    id: row.id,
    engine: browser.engine,
    ...(row.chromium_runtime ? { chromiumRuntime: normalizeChromiumRuntime(row.chromium_runtime, browser.engine) } : {}),
    ...(row.hardware_json ? { hardware: normalizeProfileHardware(JSON.parse(row.hardware_json)) } : {}),
    ...(row.identity_json ? { identity: normalizeProfileIdentity(JSON.parse(row.identity_json)) } : {}),
    ...(browser.firefox ? { firefox: browser.firefox } : {}),
    accId: row.acc_id ?? "",
    name: row.name ?? "",
    group: row.group ?? "",
    platform: row.platform ?? "",
    username: row.username ?? "",
    password: row.password ?? "",
    email: row.email ?? "",
    emailPassword: row.email_password ?? "",
    twofa: row.twofa ?? "",
    proxy: stored.proxy,
    ...(stored.error ? { proxyError: stored.error } : {}),
    extensions: safeParse<string[]>(row.extensions_json, []),
    tags: safeParse<string[]>(row.tags_json, []),
    customNo: typeof row.custom_no === "string" ? row.custom_no : "",
    ua: row.ua ?? "",
    timezone: row.timezone ?? "",
    ...(row.timezone_manual ? { timezoneManual: true } : {}),
    ...(row.locale_manual ? { localeManual: true } : {}),
    ...(row.block_media ? { blockMedia: true as const } : {}),
    ...(typeof row.notes === "string" ? { notes: row.notes } : {}),
    ...(row.display_scale >= 1 ? { displayScale: row.display_scale } : {}),
    ...(row.locale ? { locale: row.locale } : {}),
    screenWidth: row.screen_width ?? 1920,
    screenHeight: row.screen_height ?? 1080,
    fingerprintSeed: row.fingerprint_seed,
    platformOs: row.platform_os ?? "",
    ...optionalJson<ObservedFingerprint>("fpObserved", row.fp_observed_json),
    ...optionalJson<ObservedFingerprint>("fpExpected", row.fp_expected_json),
    ...optionalJson<FingerprintVerdict>("fpVerdict", row.fp_verdict_json),
    cookies: safeParse<CookieRecord[]>(row.cookies_json, []),
    seeded: Boolean(row.seeded),
  };
}

function readStoredFirefoxConfig(raw: unknown): unknown {
  if (raw == null || raw === "") return undefined;
  if (typeof raw !== "string") throw new Error("invalid stored Firefox config encoding");
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error("invalid stored Firefox config JSON");
  }
}

function storedProfileEngine(value: unknown): ProfileEngine {
  if (value == null || value === "") return "chromium";
  if (value === "chromium" || value === "firefox") return value;
  throw new Error("unsupported stored profile engine");
}

function readStoredProxy(raw: unknown, quarantined: unknown): { proxy: ProxySpec | null; error?: string } {
  const priorError = typeof quarantined === "string" ? quarantined.trim() : "";
  if (priorError) return { proxy: null, error: priorError };
  if (raw == null || raw === "") return { proxy: null };
  if (typeof raw !== "string") return { proxy: null, error: "invalid stored proxy encoding" };
  let parsed: ProxySpec | null;
  try {
    parsed = JSON.parse(raw) as ProxySpec | null;
  } catch {
    return { proxy: null, error: "invalid stored proxy JSON" };
  }
  try {
    return { proxy: normalizeProxySpec(parsed) };
  } catch (error) {
    return { proxy: null, error: error instanceof Error ? error.message : String(error) };
  }
}

function rowToLaunch(row: any): LaunchInfo {
  const engine = readStoredLaunchEngine(row.engine);
  const firefoxOwner = readStoredFirefoxOwner(row.firefox_owner_json);
  return {
    profileId: row.profile_id,
    pid: row.pid,
    debugPort: row.debug_port,
    ws: row.ws,
    startedAt: row.started_at,
    relayPort: row.relay_port ?? undefined,
    sessionBaseVersion: row.session_base_version ?? undefined,
    binaryPath: row.binary_path ?? undefined,
    userDataDir: row.user_data_dir ?? undefined,
    binarySha256: row.binary_sha256 ?? undefined,
    personaDigest: row.persona_digest ?? undefined,
    headless: row.headless == null ? undefined : Boolean(row.headless),
    searchBootstrapRevision: row.search_bootstrap_revision ?? undefined,
    processGroupId: row.process_group_id ?? undefined,
    rootStartTime: row.root_start_time ?? undefined,
    ...(engine ? { engine } : {}),
    ...(firefoxOwner === undefined ? {} : { firefoxOwner }),
    ...(row.owner_binary_path ? { ownerBinaryPath: row.owner_binary_path } : {}),
    ...(row.persona_json ? { persona: JSON.parse(row.persona_json) } : {}),
  } as LaunchInfo;
}

function readStoredLaunchEngine(value: unknown): "chromium" | "firefox" | undefined {
  if (value == null || value === "") return undefined;
  if (value === "chromium" || value === "firefox") return value;
  throw new Error("unsupported stored launch engine");
}

function readStoredFirefoxOwner(raw: unknown): unknown {
  if (raw == null || raw === "") return undefined;
  if (typeof raw !== "string") throw new Error("invalid stored Firefox owner encoding");
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error("invalid stored Firefox owner JSON");
  }
}
