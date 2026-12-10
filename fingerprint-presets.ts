/**
 * Fingerprint presets: named, reusable sets of the fingerprint settings a user can type
 * (screen, operating system, timezone, language, CPU cores, save proxy traffic).
 *
 * A blank setting means "leave it alone": a new profile keeps the automatic value and an
 * existing profile keeps what it has. The fingerprint seed is never part of a preset, so every
 * profile keeps its own unique seed.
 */

import { normalizeProfileLocale } from "./profile-locale.ts";
import { parseStrictCores, parseStrictPlatformOs, parseStrictResolution, parseStrictTimezone } from "./parse.ts";

export interface FingerprintPresetSettings {
  /** "1920x1080". */
  screen?: string;
  /** "windows" | "macos" | "linux". */
  platformOs?: string;
  /** IANA timezone, e.g. "Europe/Paris". */
  timezone?: string;
  /** BCP-47 language, e.g. "fr-FR". */
  locale?: string;
  /** Logical processor count as typed, e.g. "8". */
  cores?: string;
  /** Save proxy traffic (no images, no autoplay). Only stored when true. */
  blockMedia?: true;
}

export interface FingerprintPreset {
  name: string;
  settings: FingerprintPresetSettings;
  /** Preselected in the New Profile form. At most one preset is the default. */
  isDefault: boolean;
}

export const MAX_PRESET_NAME_LENGTH = 60;

export function normalizePresetName(value: unknown): string {
  const name = String(value ?? "").trim().replace(/\s+/g, " ");
  if (!name) throw new Error("preset name is required");
  if (name.length > MAX_PRESET_NAME_LENGTH) throw new Error(`preset name must be at most ${MAX_PRESET_NAME_LENGTH} characters`);
  return name;
}

/** Validates every setting with the same rules the profile editor uses. Blank settings are dropped. */
export function normalizePresetSettings(value: unknown): FingerprintPresetSettings {
  const raw = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const text = (key: string) => typeof raw[key] === "string" ? (raw[key] as string).trim() : "";
  const settings: FingerprintPresetSettings = {};
  if (text("screen")) {
    const { width, height } = parseStrictResolution(text("screen"));
    settings.screen = `${width}x${height}`;
  }
  const platformOs = text("platformOs") ? parseStrictPlatformOs(text("platformOs")) : "";
  if (platformOs) settings.platformOs = platformOs;
  const timezone = text("timezone") ? parseStrictTimezone(text("timezone")) : "";
  if (timezone) settings.timezone = timezone;
  if (text("locale")) {
    const locale = normalizeProfileLocale(text("locale"));
    if (!locale) throw new Error("invalid language: expected a language tag such as en-US");
    settings.locale = locale;
  }
  const cores = parseStrictCores(text("cores"));
  if (cores !== undefined) settings.cores = String(cores);
  if (raw.blockMedia === true) settings.blockMedia = true;
  return settings;
}

/**
 * The fields of a New Profile request that the create flow applies after building the profile,
 * in the shape the profile editor takes. Screen and operating system are handled by the builder.
 */
export function creationFingerprintEdits(input: {
  timezone?: unknown;
  locale?: unknown;
  cores?: unknown;
  blockMedia?: unknown;
}): Record<string, unknown> {
  const set: Record<string, unknown> = {};
  if (typeof input.timezone === "string" && input.timezone.trim()) set.timezone = input.timezone;
  if (typeof input.locale === "string" && input.locale.trim()) set.locale = input.locale;
  if (typeof input.cores === "string" ? input.cores.trim() : typeof input.cores === "number") set.cores = String(input.cores);
  if (input.blockMedia === true) set.blockMedia = true;
  return set;
}
