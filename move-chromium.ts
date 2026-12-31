/**
 * "Move to AliasMode Chromium": a CloakBrowser profile cannot change its browser in place, so it
 * gets a copy that runs on AliasMode Chromium, and the old one goes to Trash. The copy keeps the
 * name, folder, proxy, login details, notes, tags, extensions, screen, system and seed, and starts with the
 * cookies, logins and tabs of the old one. Nothing changes when a step before the copy fails.
 */

import { defaultChromiumRuntime } from "./aliasmode-chromium.ts";
import type { CloudBrowserLifecycle } from "./cloud-browser.ts";
import { cloudProfileEditorErrorStatus } from "./cloud-profile-editor.ts";
import type { CloudClient } from "./cloud-client.ts";
import { generateId } from "./create.ts";
import { withDefaultMachine } from "./machine.ts";
import { isMobileUserAgent } from "./fingerprint.ts";
import { waitForHostGpu } from "./host-gpu.ts";
import type { Launcher } from "./launcher.ts";
import { decodePortableProfile } from "./portable-profile.ts";
import { assertSafeProfileId } from "./profile-id.ts";
import { normalizeBundle } from "./session.ts";
import type { ProfileStore } from "./store.ts";
import type { Profile } from "./types.ts";

export interface MoveChromiumDeps {
  launcher: Pick<Launcher, "active" | "start" | "stop" | "captureLocalSession" | "cacheCleanupSettled">;
  store: ProfileStore;
  cloudBrowser?: Pick<CloudBrowserLifecycle, "close" | "importProfiles" | "sessionSettled">;
  cloudClient?: Pick<CloudClient, "getProfile" | "trashProfile">;
  remote?: unknown;
  /** True while a script run has the profile queued or running. */
  scriptBusy?: (profileId: string) => boolean;
  /** Whether this computer can run AliasMode Chromium. */
  supported?: () => boolean;
}

export interface MoveChromiumResult {
  profileId: string;
  newProfileId: string;
  warning?: string;
}

export class MoveChromiumError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "MoveChromiumError";
  }
}

export function moveChromiumErrorStatus(error: unknown): number {
  return error instanceof MoveChromiumError ? error.status : cloudProfileEditorErrorStatus(error);
}

function assertMovable(profile: Profile): void {
  if ((profile.engine ?? "chromium") !== "chromium" || profile.chromiumRuntime) {
    throw new MoveChromiumError("Only CloakBrowser profiles can move to AliasMode Chromium", 400);
  }
  if (isMobileUserAgent(profile.ua)) throw new MoveChromiumError("Convert this mobile profile to desktop first", 409);
}

/** The copy. What CloakBrowser measured or drew (hardware, fingerprint captures) stays behind. */
function movedProfile(profile: Profile, id: string, sessionBundle: string | null, others: Profile[]): Profile {
  const { hardware: _hardware, identity: _identity, displayScale: _scale, fpObserved: _observed, fpExpected: _expected, fpVerdict: _verdict, ...kept } = profile;
  return withDefaultMachine({
    ...kept,
    id,
    engine: "chromium",
    cookies: sessionBundle ? normalizeBundle(JSON.parse(sessionBundle)).cookies : profile.cookies,
    seeded: false,
  }, others);
}

export async function moveToAliasmodeChromium(deps: MoveChromiumDeps, profileId: string): Promise<MoveChromiumResult> {
  const { launcher, store, cloudBrowser } = deps;
  try {
    assertSafeProfileId(profileId);
  } catch (error) {
    throw new MoveChromiumError(error instanceof Error ? error.message : String(error), 400);
  }
  if (deps.remote) throw new MoveChromiumError("Moving a profile is unavailable in legacy Remote mode", 400);
  if (!(deps.supported ?? (() => !!defaultChromiumRuntime()))()) throw new MoveChromiumError("This computer cannot run AliasMode Chromium", 409);
  if (deps.scriptBusy?.(profileId)) throw new MoveChromiumError("A script is using this profile; stop it first", 409);
  await waitForHostGpu();
  const newId = generateId((id) => !!store.getProfile(id) || store.isTrashed(id));

  if (cloudBrowser) {
    const cloud = deps.cloudClient;
    if (!cloud) throw new MoveChromiumError("AliasMode Cloud connection is unavailable", 503);
    const launch = store.getLaunch(profileId);
    const before = await cloud.getProfile(profileId);
    if (before.profile.permission !== "edit") throw new MoveChromiumError("You can view this Cloud profile but not change it", 403);
    assertMovable(decodePortableProfile(before.payload).profile);
    if (before.profile.activeOpens.length > (launch ? 1 : 0)) {
      throw new MoveChromiumError("profile is open on another device; close it there first", 409);
    }
    if (launch && !(await cloudBrowser.close(profileId)).closed) throw new MoveChromiumError("browser teardown unconfirmed", 500);
    // Cloud holds the session only after this device has saved its last one.
    if (cloudBrowser.sessionSettled?.(profileId) === false) {
      throw new MoveChromiumError("This device is still saving this profile to Cloud. Try again in a moment.", 409);
    }
    const current = await cloud.getProfile(profileId);
    const { profile, sessionBundle } = decodePortableProfile(current.payload);
    await cloudBrowser.importProfiles(current.profile.group, [{ ...movedProfile(profile, newId, sessionBundle, store.listProfiles()), sessionBundle }]);
    try {
      await cloud.trashProfile(profileId, { expectedVersion: current.profile.version });
    } catch (error) {
      return { profileId, newProfileId: newId, warning: `The new profile is ready, but the old one could not go to Trash: ${error instanceof Error ? error.message : String(error)}` };
    }
    return { profileId, newProfileId: newId };
  }

  const profile = store.getProfile(profileId);
  if (!profile) throw new MoveChromiumError("no such profile", 404);
  assertMovable(profile);
  // An import that was never opened still waits as it is; every other profile's latest logins are in its browser.
  if (!store.getPendingSessionBundle(profileId) && (store.getLaunch(profileId) || store.lastOpenAt(profileId))) {
    // A launch record can outlive a browser that the person just closed, so the browser itself is asked.
    if (!store.getLaunch(profileId) || !await launcher.active(profileId)) await launcher.start(profileId);
    const saved = await launcher.captureLocalSession(profileId);
    const launch = store.getLaunch(profileId);
    if (launch && !(await launcher.stop(profileId, launch))) throw new MoveChromiumError("browser teardown unconfirmed", 500);
    if (!saved) throw new MoveChromiumError("The cookies and logins of this profile could not be read, so nothing was moved. Open it once, close it, and try again.", 500);
  }
  await launcher.cacheCleanupSettled(profileId);
  const bundle = store.getSessionBundle(profileId);
  const next = movedProfile(store.getProfile(profileId)!, newId, bundle, store.listProfiles());
  // The list shows the row number of a profile without its own number; the copy keeps the number people know.
  const serial = store.getSerial(profileId);
  if (!next.customNo && serial) next.customNo = String(serial);
  store.upsertProfiles([next], bundle ? new Map([[newId, bundle]]) : undefined);
  // Cookies that were added while it was closed, and that no start has set yet.
  const pending = store.getPendingCookies(profileId);
  if (pending.length) store.addPendingCookies(newId, pending);
  store.trashProfile(profileId);
  return { profileId, newProfileId: newId };
}
