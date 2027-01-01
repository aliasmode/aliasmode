import { Channel } from "@tauri-apps/api/core";
// Bun 1.2.21 bundles a named `Fragment` import next to `<>` into an undefined `FragmentN` (blank page in
// the installed app), so the keyed fragment uses another name.
import { type CSSProperties, Fragment as KeyedFragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import "./proxies.css";
import "./services.css";
import "./agent.css";
import "./support.css";
import "./community.css";
import { AgentHost } from "./agent.tsx";
import { TelegramPrompt, telegramGroup, useTelegramPrompt } from "./community.tsx";
import { HeartIcon, SupportPanel, SupportPromptCard, SupporterBadge, DEFAULT_SUPPORT_CENTS, isActiveSupporter, supportBonusCents, supporterOf, tiersOf, useSupportPrompt, useSupportStatus, type SupportSource } from "./support.tsx";
import { ProxiesPage, ProxyMoved, changeProxyIp, newExitText, proxyProblemCount, ProxyToolsError, proxyRequest, useProxyAutoCheck, type ProxyFilter } from "./proxies.tsx";
import type { ProxyHealth, SavedProxyView } from "../proxy-tools-types.ts";
import { readPref, writePref } from "./shell-prefs.ts";
import { NoProxyReminder, opensWithoutProxy } from "./no-proxy-reminder.tsx";
import { ServicesPage } from "./services.tsx";
import { CartIcon, ProxyProviderOffer, ProxyStoreContext, proxyOfferUrl, type ProxySrc } from "./proxy-offer.tsx";
import { ReplacementBuy, StorePage, useCloudStore } from "./store.tsx";
import { trackStoreEvent, useStoreEvents } from "./store-events.ts";
import { TrashPage } from "./trash.tsx";
import {
  buildBatchProfileInputs,
  formatProxyDisplay,
  formatProxyLegacy,
  parsePastedProxy,
  parseProxyList,
  proxyPreflight,
  proxyTypeLabel,
  withProxyType,
  type ParsedProxyInput,
  type ParsedProxyType,
  type ProxyKind,
  type ProxyPreflight,
} from "./proxy-input.ts";
import { RunOnOpenField, ScriptRunPanel, ScriptsPage } from "./scripts.tsx";
import { I18nProvider, availableLanguages, languageNativeName, useTranslation } from "./i18n.tsx";
import { ConfirmProvider, useConfirm } from "./confirm.tsx";
import { AccessDialog, TeamSettings } from "./team-access.tsx";
import { localeTimezoneMismatch } from "../profile-locale.ts";
import { folderTree, folderScope, type FolderInfo } from "../folders.ts";
import { THEME_KEY, readThemeChoice, themeCookie, type ThemeChoice } from "./theme.ts";
import {
  describeDesktopUpdateResult,
  parseDesktopUpdateResult,
  UPDATE_SUCCESS_SHOWN_KEY,
  updateSuccessAlreadyShown,
  type DesktopUpdateResult,
} from "./desktop-update-result.ts";
import {
  type UiProfile,
  type HealthSource,
  type DiagnoseReport,
  type EditProfile,
  type Extension,
  type GroupExtensionDefaults,
  type AppModeConfig,
  type CloudAuthState,
  CloudSessionRestoreError,
  CloudAuthError,
  type CloudDiagnosticEvent,
  type CloudTeamState,
  acceptCloudInvitation,
  acceptCloudLegal,
  createCloudConnector,
  fetchCloudConnector,
  revokeCloudConnector,
  cloudSessionContextReady,
  cloudWorkspaceReady,
  fetchAppMode,
  fetchCloudAuth,
  fetchCloudEvents,
  fetchRuntimeDownloads,
  type RuntimeDownload,
  fetchCloudTeam,
  cloudWorkspaceAction,
  forgetCloudSession,
  signInCloud,
  signOutCloud,
  signUpCloud,
  restoreCloudSession,
  requestCloudPasswordReset,
  resendCloudSignUp,
  verifyCloudSignUp,
  selectAppMode,
  saveIpCheckOff,
  saveServicesHidden,
  localApiKeySettings,
  type LocalApiKeySettings,
  fetchProfiles,
  serialLoader,
  fetchHealth,
  fetchDiskSpace,
  type DiskSpace,
  fetchStorageInfo,
  validateStoragePath,
  migrateStorage,
  resetStorage,
  type StorageInfo,
  type StorageValidationResult,
  fetchLogs,
  fetchDiagnose,
  checkProxy,
  ProxyCheckError,
  type ProxyCheckInput,
  type ProxyCheckResult,
  addProfileCookies,
  fetchPendingCookies,
  clearPendingCookies,
  openProfile,
  closeProfile,
  moveProfileToChromium,
  saveNoProxyReminderOff,
  restartProfile,
  raiseProfile,
  fetchSync,
  startSync,
  stopSync,
  arrangeSync,
  type SyncState,
  checkFingerprint,
  restoreParkedSession,
  newProfileIdentity,
  fetchExtensions,
  extensionEngine,
  installWebStoreExtension,
  uploadExtensions,
  removeExtension,
  assignExtensionBulk,
  fetchGroupExtensionDefaults,
  setGroupExtensionDefaults,
  uploadExports,
  moveProfiles,
  deleteProfiles,
  createProfile,
  fetchProfileEdit,
  updateProfile,
  refreshProfileTimezone,
  convertMobileProfile,
  exportProfiles,
  type ExportFormat,
  type ExportProgress,
  updateFromFile,
  createGroup,
  renameGroup,
  moveGroup,
  deleteGroup,
  fetchTotp,
  fetchFingerprintPresets,
  saveFingerprintPreset,
  deleteFingerprintPreset,
  type FingerprintPreset,
  type FingerprintPresetSettings,
} from "./api.ts";

/** Run async tasks with bounded concurrency (so "Open 50" isn't 50 at once). */
async function runPool<T>(items: T[], n: number, fn: (item: T) => Promise<void>): Promise<void> {
  let i = 0;
  const worker = async () => { while (i < items.length) await fn(items[i++]!); };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
}

const CSV_TEMPLATE =
  "name,group,platform,proxy,username,password,email,emailpassword,twofa\n" +
  "alice_warmup,Warmup,x.com,1.2.3.4:8080:proxyuser:proxypass,alice_user,SuperSecret1,alice@example.com,MailboxSecret1,JBSWY3DPEHPK3PXP\n" +
  "bob_eu,EU,telegram.org,,bob_user,SuperSecret2,bob@example.com,MailboxSecret2,\n" +
  "carol_noproxy,Warmup,,,carol_user,SuperSecret3,carol@example.com,MailboxSecret3,KRSXG5CTMVRXEZLU\n";

const TXT_EXAMPLE =
  "id=k1example01\ngroup=Warmup\nplatform=x.com\nname=alice_warmup\nusername=alice@example.com\n" +
  "password=SuperSecret1\nemail=mailbox@example.com\nemailpassword=MailboxSecret1\nfakey=JBSWY3DPEHPK3PXP\ncookie=[]\nproxytype=http\n" +
  "proxy=1.2.3.4:8080:proxyuser:proxypass\nua=\nresolution=1920*1080\n******************\n";

// Example sheet for the Update-from-file flow. The FIRST column (id) is what
// matches each row to an existing profile — keep it. Edit the other columns;
// delete any column you don't want to change.
const UPDATE_TEMPLATE_CSV =
  "id,name,group,platform,proxy,proxytype,username,password,twofa,resolution,custom_no\n" +
  "<paste-the-profile-id-here>,New name,Warmup,x.com,1.2.3.4:8080:user:pass,http,new@example.com,NewPass1,JBSWY3DPEHPK3PXP,1920*1080,123456\n";

/**
 * How many profiles a pasted AdsPower export would create. Every record starts
 * with its own `id=` line, so counting those is exact rather than a guess at
 * blocks — and it gives the operator a number to sanity-check before importing.
 */
function countPastedRecords(text: string): number {
  return (text.match(/^id=/gm) ?? []).length;
}

function sameExtensionSelection(left: string[], right: string[]): boolean {
  const leftIds = new Set(left);
  const rightIds = new Set(right);
  return leftIds.size === rightIds.size && [...leftIds].every((id) => rightIds.has(id));
}

function downloadText(name: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}

const REFRESH_MS = 3000;
const PROFILE_PAGE_SIZE = 50;
const PAGE_SIZES = [25, 50, 100, 200];

const PAGE_TITLES: Record<"profiles" | "scripts" | "settings" | "extensions" | "proxies" | "trash" | "services" | "agent", string> = {
  profiles: "Profiles",
  scripts: "Scripts",
  settings: "Settings",
  extensions: "Extensions",
  proxies: "Proxies",
  trash: "Trash",
  services: "Services",
  agent: "Agent",
};

const SETTINGS_TABS = [
  { key: "general", label: "General" },
  { key: "account", label: "Account" },
  { key: "team", label: "Workspace" },
  { key: "developer", label: "Developer" },
] as const;

type SettingsTab = (typeof SETTINGS_TABS)[number]["key"];

/** Mirrors MAX_CUSTOM_NO_LENGTH in parse.ts — the server rejects anything longer. */
const MAX_CUSTOM_NO = 12;

/**
 * Roster columns. `width` is the single source of truth: each column is laid out
 * at exactly that width and the table's min-width is their sum, so a column can
 * never be squeezed below a readable size — the roster scrolls sideways instead.
 * Only the checkbox column is fixed; everything else can be hidden.
 */
const COLUMNS = [
  { key: "no", label: "No.", sort: true, width: 84 },
  { key: "name", label: "Name", sort: true, width: 220 },
  { key: "group", label: "Group", sort: true, width: 168 },
  { key: "platform", label: "Platform", sort: true, width: 128 },
  { key: "tags", label: "Tags", sort: false, width: 140 },
  { key: "notes", label: "Notes", sort: false, width: 200 },
  { key: "proxy", label: "Proxy", sort: true, width: 160 },
  /* Edit, 2FA, Bring to front and a fixed "…" menu sit beside Open/Close — no hover reveal. */
  { key: "action", label: "Action", sort: false, width: 208 },
] as const;

/** "working" covers every row action other than an open or a close. */
type RowAction = { kind: "opening" | "closing" | "working" };

/** Width of the always-present select-all checkbox column. */
const CHECKBOX_COLUMN_WIDTH = 44;

type ColumnKey = (typeof COLUMNS)[number]["key"];
type SortKey = ColumnKey | "status";

const THEMES = [
  { key: "system", label: "System", icon: "laptop" },
  { key: "light", label: "Light", icon: "sun" },
  { key: "dark", label: "Dark", icon: "moon" },
] as const;

function readTheme(): ThemeChoice {
  let cookies = "";
  let stored: string | null = null;
  try { cookies = document.cookie; } catch {}
  try { stored = localStorage.getItem(THEME_KEY); } catch {}
  return readThemeChoice(cookies, stored);
}

const SIDEBAR_KEY = "aliasmode.shell.sidebarCollapsed";
const COLLAPSED_FOLDERS_KEY = "aliasmode.shell.collapsedFolders";
/** Workspaces with fewer folders than this do not need a folder search. */
const FOLDER_SEARCH_MIN = 8;

function readCollapsedFolders(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(COLLAPSED_FOLDERS_KEY) ?? "[]");
    return new Set(Array.isArray(raw) ? raw.filter((name): name is string => typeof name === "string") : []);
  } catch { return new Set(); }
}

/**
 * Below this width the sidebar always renders as the icon rail. Hiding it
 * entirely (the old breakpoint behavior) left a small window with no
 * navigation at all — this is a desktop app and the user sizes it freely.
 */
const RAIL_MEDIA = "(max-width: 760px)";

function readRailForced(): boolean {
  try { return window.matchMedia(RAIL_MEDIA).matches; } catch { return false; }
}
const HIDDEN_COLUMNS_KEY = "aliasmode.roster.hiddenColumns";
const PAGE_SIZE_KEY = "aliasmode.roster.pageSize";

/** Off until an operator asks for them: most rosters use no tags, and a note also shows as an icon beside the name. */
const NOTES_COLUMN_KNOWN = "knows:notes";
const DEFAULT_HIDDEN_COLUMNS: ColumnKey[] = ["tags", "notes"];

/** Roster layout preferences are a convenience: a hostile/empty store must not break the view. */
function readHiddenColumns(): Set<ColumnKey> {
  try {
    const stored = readSetting(HIDDEN_COLUMNS_KEY);
    if (stored === null) return new Set(DEFAULT_HIDDEN_COLUMNS);
    const raw = JSON.parse(stored);
    const known = new Set(COLUMNS.map((column) => column.key as string));
    const hidden = new Set((Array.isArray(raw) ? raw : []).filter((key) => known.has(key)) as ColumnKey[]);
    // A choice saved before the Notes column existed does not name it.
    if (Array.isArray(raw) && !raw.includes(NOTES_COLUMN_KNOWN)) hidden.add("notes");
    return hidden;
  } catch { return new Set(DEFAULT_HIDDEN_COLUMNS); }
}

/** The desktop app gets a new address at each start, which empties localStorage. These choices are also kept in a cookie, which stays. */
const LASTING_SETTINGS: ReadonlySet<string> = new Set([SIDEBAR_KEY, HIDDEN_COLUMNS_KEY, PAGE_SIZE_KEY]);

function readSetting(key: string): string | null {
  const kept = LASTING_SETTINGS.has(key) ? readPref(key) : null;
  if (kept !== null) return kept;
  try { return localStorage.getItem(key); } catch { return null; }
}

function readSidebarCollapsed(): boolean {
  return readSetting(SIDEBAR_KEY) === "1";
}

function readPageSize(): number {
  try {
    const stored = Number(readSetting(PAGE_SIZE_KEY));
    return PAGE_SIZES.includes(stored) ? stored : PROFILE_PAGE_SIZE;
  } catch { return PROFILE_PAGE_SIZE; }
}

function writeSetting(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* private mode / disabled storage */ }
  if (LASTING_SETTINGS.has(key)) writePref(key, value);
}

const CLOUD_DIAGNOSTIC_LABELS: Record<CloudDiagnosticEvent["type"], string> = {
  open_started: "Cloud open started",
  cloud_registered: "Cloud session registered",
  browser_started: "CloakBrowser started",
  browser_launch_preflight_failed: "Browser profile preparation failed",
  browser_launch_mode_conflict_failed: "Browser was already starting in another mode",
  browser_launch_binary_verification_failed: "Browser runtime verification failed",
  browser_launch_profile_directory_failed: "Browser profile folder could not be prepared",
  browser_launch_relay_setup_failed: "Proxy relay setup failed",
  browser_launch_process_spawn_failed: "CloakBrowser process could not start",
  browser_launch_cdp_readiness_failed: "CloakBrowser debugging connection was not ready",
  session_restore_started: "Session restore started",
  session_restore_completed: "Session restore completed",
  session_restore_unclassified_failed: "Session restore failed before classification",
  session_restore_invalid_bundle_failed: "Session data was invalid",
  session_restore_invalid_bundle_timeout: "Session data validation timed out",
  session_restore_connect_failed: "Browser connection failed",
  session_restore_connect_timeout: "Browser connection timed out",
  session_restore_context_failed: "Persistent browser context was unavailable",
  session_restore_context_timeout: "Persistent browser context timed out",
  session_restore_origin_storage_failed: "Website storage restore failed",
  session_restore_origin_storage_timeout: "Website storage restore timed out",
  session_restore_cookie_clear_failed: "Cookie clear failed",
  session_restore_cookie_clear_timeout: "Cookie clear timed out",
  session_restore_cookie_add_failed: "Cookie restore failed",
  session_restore_cookie_add_timeout: "Cookie restore timed out",
  session_restore_navigation_failed: "Startup navigation failed",
  session_restore_navigation_timeout: "Startup navigation timed out",
  session_restore_disconnect_failed: "Browser connection cleanup failed",
  session_restore_disconnect_timeout: "Browser connection cleanup timed out",
  open_running: "Cloud profile is running",
  open_failed: "Cloud profile open failed",
  close_started: "Cloud close started",
  session_captured: "Session captured",
  browser_stopped: "CloakBrowser stopped",
  session_synced: "Session synchronized",
  checkpoint_saved: "Session checkpoint saved",
  checkpoint_unchanged: "Session checkpoint unchanged",
  checkpoint_capture_failed: "Session checkpoint capture failed",
  checkpoint_invalid: "Session checkpoint was invalid",
  manual_stop_detected: "Manual browser close detected",
  session_sync_pending: "Session synchronization is pending",
  dirty_monitor_unavailable: "Fast session monitoring is unavailable",
  cloud_registration_released: "Cloud session registration released",
  cleanup_retained: "Browser or recovery state was retained",
  heartbeat_failed: "Cloud heartbeat failed",
  heartbeat_terminal_conflict: "Cloud lease ended after a version conflict",
  heartbeat_terminal_access_ended: "Cloud lease ended after access was revoked",
  no_page_observed: "Browser has no visible page",
  no_page_close_requested: "Browser close requested after pages disappeared",
  browser_death_confirmed: "Browser process exit confirmed",
  browser_teardown_unconfirmed: "Browser teardown could not be confirmed",
  session_sync_conflict: "Session synchronization has a terminal conflict",
  access_ended: "Cloud access ended",
  parked_session_restored: "Saved session restored to Cloud",
  checkpoint_uploaded: "Open session saved to Cloud",
  checkpoint_upload_failed: "Open session could not be saved to Cloud",
};

function cloudDiagnosticFailed(type: CloudDiagnosticEvent["type"]): boolean {
  return type.includes("failed") || type.includes("timeout") || type === "checkpoint_invalid"
    || type === "session_sync_pending" || type === "session_sync_conflict"
    || type === "cleanup_retained" || type === "heartbeat_terminal_conflict"
    || type === "heartbeat_terminal_access_ended" || type === "no_page_close_requested"
    || type === "browser_teardown_unconfirmed" || type === "access_ended";
}

/**
 * Stroke-icon set (16px grid, 1.7 stroke) used everywhere a control needs a
 * glyph. Inline so the dashboard ships no icon font or sprite request, and one
 * `.icon` rule in styles.css controls size and color for all of them.
 */
const ICONS = {
  plus: <path d="M12 5v14M5 12h14" />,
  import: <><path d="M12 3v12" /><path d="M8 11l4 4 4-4" /><path d="M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2" /></>,
  /* Pulling a file INTO the app. A bare download tray reads as "save to disk",
     which is the opposite of what the import control does. */
  fileImport: <><path d="M15 2H7a2 2 0 00-2 2v16a2 2 0 002 2h10a2 2 0 002-2V6z" /><path d="M14 2v4a2 2 0 002 2h3" /><path d="M12 18v-7" /><path d="M9 14l3-3 3 3" /></>,
  export: <><path d="M12 15V3" /><path d="M8 7l4-4 4 4" /><path d="M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2" /></>,
  search: <><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></>,
  close: <path d="M18 6L6 18M6 6l12 12" />,
  refresh: <><path d="M20 11a8 8 0 10-2.3 5.7" /><path d="M20 4v7h-7" /></>,
  chevronRight: <path d="M9 6l6 6-6 6" />,
  chevronDown: <path d="M6 9l6 6 6-6" />,
  chevronLeft: <path d="M15 6l-6 6 6 6" />,
  sort: <path d="M8 9l4-4 4 4M8 15l4 4 4-4" />,
  sortUp: <path d="M7 14l5-5 5 5" />,
  sortDown: <path d="M7 10l5 5 5-5" />,
  profiles: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18M8 9v11" /></>,
  folder: <path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z" />,
  folders: <><path d="M8 17a2 2 0 01-2-2V5a2 2 0 012-2h2.88a2 2 0 011.41.59l.71.7A2 2 0 0014.41 5H18a2 2 0 012 2v8a2 2 0 01-2 2z" /><path d="M2 8v11a2 2 0 002 2h14" /></>,
  puzzle: <path d="M15.39 4.39a1 1 0 0 0 1.68-.474 2.5 2.5 0 1 1 3.014 3.015 1 1 0 0 0-.474 1.68l1.683 1.682a2.414 2.414 0 0 1 0 3.414L19.61 15.39a1 1 0 0 1-1.68-.474 2.5 2.5 0 1 0-3.014 3.015 1 1 0 0 1 .474 1.68l-1.683 1.682a2.414 2.414 0 0 1-3.414 0L8.61 19.61a1 1 0 0 0-1.68.474 2.5 2.5 0 1 1-3.014-3.015 1 1 0 0 0 .474-1.68l-1.683-1.682a2.414 2.414 0 0 1 0-3.414L4.39 8.61a1 1 0 0 1 1.68.474 2.5 2.5 0 1 0 3.014-3.015 1 1 0 0 1-.474-1.68l1.683-1.682a2.414 2.414 0 0 1 3.414 0z" />,
  logs: <><path d="M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8z" /><path d="M14 3v5h5M9 13h6M9 17h4" /></>,
  user: <><circle cx="12" cy="8" r="3.6" /><path d="M5 20c.6-4 3-6 7-6s6.4 2 7 6" /></>,
  settings: <><path d="M4 7h10M18 7h2M4 17h4M12 17h8" /><circle cx="16" cy="7" r="2" /><circle cx="10" cy="17" r="2" /></>,
  columns: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16M15 4v16" /></>,
  play: <path d="M7 4.5l12 7.5-12 7.5z" />,
  power: <><path d="M12 3v9" /><path d="M6.5 6.5a8 8 0 1011 0" /></>,
  trash: <><path d="M4 7h16M10 7V5a1 1 0 011-1h2a1 1 0 011 1v2" /><path d="M6 7l1 12a2 2 0 002 2h6a2 2 0 002-2l1-12" /></>,
  note: <><path d="M5 4h14v10l-6 6H5z" /><path d="M13 20v-6h6M8.5 8.5h7M8.5 12H12" /></>,
  edit: <><path d="M4 20h4L20 8a2.8 2.8 0 10-4-4L4 16z" /><path d="M14 6l4 4" /></>,
  move: <><path d="M4 20h13a3 3 0 003-3v-6a2 2 0 00-2-2h-7.5a2 2 0 01-1.6-.8L7.6 5.8A2 2 0 006 5H4a2 2 0 00-2 2v11a2 2 0 002 2z" /><path d="M9 14h6M13 11.5l2.5 2.5L13 16.5" /></>,
  raise: <><rect x="8" y="3" width="13" height="13" rx="2" /><path d="M16 16v3a2 2 0 01-2 2H5a2 2 0 01-2-2v-9a2 2 0 012-2h3" /></>,
  key: <><circle cx="8" cy="12" r="4" /><path d="M12 12h9M18 12v3M15.5 12v2.5" /></>,
  fingerprint: <><path d="M7 11a5 5 0 0110 0v2a9 9 0 01-1.5 5" /><path d="M10 11a2 2 0 014 0v2a12 12 0 01-2.5 7" /><path d="M4.5 15a14 14 0 00.5-4 7 7 0 0114 0" /></>,
  cookie: <><circle cx="12" cy="12" r="9" /><circle cx="8.5" cy="10" r="1" /><circle cx="13.5" cy="15" r="1" /><circle cx="16" cy="9" r="1" /></>,
  more: <><circle cx="6" cy="12" r="1.4" /><circle cx="12" cy="12" r="1.4" /><circle cx="18" cy="12" r="1.4" /></>,
  alert: <><circle cx="12" cy="12" r="9" /><path d="M12 7.5v5M12 16.2v.3" /></>,
  warning: <><path d="M10.3 4.2L2.8 17a2 2 0 001.7 3h15a2 2 0 001.7-3L13.7 4.2a2 2 0 00-3.4 0z" /><path d="M12 9.5v4M12 17v.3" /></>,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  activity: <path d="M3 12h4l3 8 4-16 3 8h4" />,
  lock: <><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 118 0v3" /></>,
  cloud: <path d="M7.5 19a4.5 4.5 0 01-.4-9 6 6 0 0111.4 1.6A3.9 3.9 0 0117.5 19z" />,
  laptop: <><rect x="4" y="5" width="16" height="11" rx="2" /><path d="M2 20h20" /></>,
  hash: <path d="M9 4L7 20M17 4l-2 16M4 9h16M3 15h16" />,
  window: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18" /></>,
  file: <><path d="M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8z" /><path d="M14 3v5h5" /></>,
  sync: <><rect x="3" y="4" width="11" height="9" rx="1.5" /><path d="M17 8h2.5A1.5 1.5 0 0121 9.5v8a1.5 1.5 0 01-1.5 1.5h-9A1.5 1.5 0 019 17.5V16" /></>,
  copy: <><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V5a2 2 0 012-2h8" /></>,
  filter: <path d="M4 5h16l-6 7v6l-4 2v-8z" />,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>,
  moon: <path d="M21 12.8A9 9 0 1111.2 3a7 7 0 009.8 9.8z" />,
  agent: <><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" /><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" /></>,
  services: <><rect x="4" y="4" width="7" height="7" rx="1.5" /><rect x="13" y="4" width="7" height="7" rx="1.5" /><rect x="4" y="13" width="7" height="7" rx="1.5" /><rect x="13" y="13" width="7" height="7" rx="1.5" /></>,
  help: <><circle cx="12" cy="12" r="9" /><path d="M9.4 9.1a2.7 2.7 0 015.3.7c0 1.8-2.7 2.2-2.7 3.7" /><path d="M12 16.8v.3" /></>,
} as const;

type IconName = keyof typeof ICONS;

/**
 * Official project links, mirroring the footer on aliasmode.com. The GitHub URL
 * is this repository's own origin, so the two can never drift apart.
 */
const PROJECT_LINKS = [
  {
    href: "https://github.com/aliasmode/aliasmode",
    label: "GitHub",
    path: "M12 .3a12 12 0 00-3.8 23.4c.6.1.8-.3.8-.6v-2c-3.3.7-4-1.6-4-1.6-.6-1.4-1.4-1.8-1.4-1.8-1.1-.7.1-.7.1-.7 1.2.1 1.9 1.2 1.9 1.2 1.1 1.9 2.9 1.3 3.6 1 .1-.8.4-1.3.8-1.6-2.7-.3-5.5-1.3-5.5-5.9 0-1.3.5-2.4 1.2-3.2-.1-.3-.5-1.5.1-3.2 0 0 1-.3 3.3 1.2a11.5 11.5 0 016 0C17.4 5.4 18.4 5.7 18.4 5.7c.6 1.7.2 2.9.1 3.2.8.8 1.2 1.9 1.2 3.2 0 4.6-2.8 5.6-5.5 5.9.4.4.8 1.1.8 2.2v3.3c0 .3.2.7.8.6A12 12 0 0012 .3z",
  },
  {
    href: "https://t.me/aliasmode",
    label: "Telegram",
    path: "M23.91 3.79 20.3 20.84c-.25 1.21-.98 1.5-1.99.93l-5.49-4.05-2.65 2.55c-.3.3-.55.55-1.12.55l.4-5.63 10.24-9.25c.45-.4-.1-.62-.69-.22L6.44 13.09.2 11.14c-1.36-.42-1.38-1.36.28-2.01L22.17 1.8c1.13-.42 2.12.26 1.74 1.99Z",
  },
] as const;

function Icon({ name, className }: { name: IconName; className?: string }) {
  return (
    <svg className={className ? `icon ${className}` : "icon"} viewBox="0 0 24 24" aria-hidden="true">
      {ICONS[name]}
    </svg>
  );
}

/**
 * Close a popover on outside click or Escape. The returned ref goes on the
 * wrapper holding BOTH the trigger and the panel, so clicking the trigger again
 * toggles it instead of closing and immediately reopening.
 */
function useDismiss<T extends HTMLElement>(open: boolean, close: () => void) {
  const ref = useRef<T>(null);
  const onClose = useRef(close);
  onClose.current = close;
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) onClose.current();
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose.current(); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return ref;
}

/**
 * The Alias Loop mark, inlined so it can follow the theme: the dark arm is
 * near-black in the packaged SVG and would vanish on a dark surface, so here it
 * takes currentColor (the theme's ink) and the loop arm takes the accent.
 */
function AliasLoop({ className }: { className?: string }) {
  return (
    <svg className={className ? `alias-loop ${className}` : "alias-loop"} viewBox="0 0 512 512" aria-hidden="true">
      <path d="M152 96H320C380 96 416 136 416 196V316C416 376 376 416 316 416H196C136 416 96 376 96 316V288" stroke="currentColor" />
      <path className="loop-accent" d="M96 288C96 240 136 208 184 208H280" stroke="#2457D6" />
    </svg>
  );
}

/**
 * The number an operator sees for a profile: their custom NO. when set, else the
 * store serial, else the row's position. Mirrors profileDisplayNo in launcher.ts
 * so the roster, the browser window title and the identity bookmark agree.
 */
function displayNo(profile: UiProfile, fallbackIndex: number): { value: string; custom: boolean } {
  const custom = (profile.customNo ?? "").trim();
  if (custom) return { value: custom, custom: true };
  if (profile.serial != null) return { value: String(profile.serial), custom: false };
  return { value: String(fallbackIndex + 1), custom: false };
}

/**
 * Whether this profile's last measured fingerprint still matches the one its
 * import claimed. Renders nothing when there is no attestation to check
 * against — "unknown" must not look like "verified".
 */
function FingerprintBadge({ p }: { p: UiProfile }) {
  const { t } = useTranslation();
  const v = p.fpVerdict;
  if (!v) return null;
  if (v.verdict === "match") {
    return (
      <span className="fpbadge ok" title={`${t("Fingerprint verified against the import")}${p.fpCapturedAt ? ` — ${p.fpCapturedAt}` : ""}`}>
        {t("verified")}
      </span>
    );
  }
  const detail = v.differences
    .map((d) => `${d.field}: ${d.expected || "(none)"} → ${d.observed || "(none)"}`)
    .join("; ");
  return (
    <span className="fpbadge warn" title={`${t("This browser no longer matches the imported fingerprint")} — ${detail}`}>
      {t("identity changed")}
    </span>
  );
}

function StatusDot({ running }: { running: boolean }) {
  const { t } = useTranslation();
  return <span className={`dot ${running ? "on" : ""}`} title={running ? t("running") : t("stopped")} />;
}

function HealthSources({ sources }: { sources: HealthSource[] }) {
  const { t } = useTranslation();
  if (sources.length === 0) return <div className="health-sources none">{t("No health nodes")}</div>;
  return (
    <div className="health-sources" aria-label={t("Automation node freshness")}>
      {sources.map((source) => (
        <span
          key={source.sourceId}
          className={`health-source${source.stale ? " stale" : ""}`}
          title={t("Last snapshot {time}", { time: new Date(source.lastSnapshotAt).toLocaleString() })}
        >
          <Icon name="activity" className="sm" />
          {source.sourceId} · {source.stale ? t("stale") : t("fresh")} · {new Date(source.lastSnapshotAt).toLocaleTimeString()}
        </span>
      ))}
    </div>
  );
}

/**
 * Real brand marks for the platforms a profile can target. A letter in a colored
 * box reads as a placeholder; the actual logo is what makes a row scannable at a
 * glance. Paths are the official single-color marks on a 24x24 grid, filled (not
 * stroked) — see .brandmark in styles.css. Tile colors live in CSS as .pm-*.
 */
const PLATFORM_MARKS: Record<string, { key: string; path: string }> = {
  "x.com": {
    key: "x",
    path: "M18.9 1.153h3.682l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.153h7.594l5.243 6.932ZM17.61 20.644h2.04L6.486 3.24H4.298Z",
  },
  "telegram.org": {
    key: "telegram",
    path: "M23.91 3.79 20.3 20.84c-.25 1.21-.98 1.5-1.99.93l-5.49-4.05-2.65 2.55c-.3.3-.55.55-1.12.55l.4-5.63 10.24-9.25c.45-.4-.1-.62-.69-.22L6.44 13.09.2 11.14c-1.36-.42-1.38-1.36.28-2.01L22.17 1.8c1.13-.42 2.12.26 1.74 1.99Z",
  },
  "instagram.com": {
    key: "instagram",
    path: "M12 0C8.74 0 8.33.01 7.05.07 5.78.13 4.9.33 4.14.63a5.9 5.9 0 0 0-2.13 1.38A5.9 5.9 0 0 0 .63 4.14C.33 4.9.13 5.78.07 7.05.01 8.33 0 8.74 0 12s.01 3.67.07 4.95c.06 1.27.26 2.15.56 2.91a5.9 5.9 0 0 0 1.38 2.13 5.9 5.9 0 0 0 2.13 1.38c.76.3 1.64.5 2.91.56C8.33 23.99 8.74 24 12 24s3.67-.01 4.95-.07c1.27-.06 2.15-.26 2.91-.56a5.9 5.9 0 0 0 2.13-1.38 5.9 5.9 0 0 0 1.38-2.13c.3-.76.5-1.64.56-2.91.06-1.28.07-1.69.07-4.95s-.01-3.67-.07-4.95c-.06-1.27-.26-2.15-.56-2.91a5.9 5.9 0 0 0-1.38-2.13A5.9 5.9 0 0 0 19.86.63c-.76-.3-1.64-.5-2.91-.56C15.67.01 15.26 0 12 0Zm0 2.16c3.2 0 3.58.01 4.85.07 1.17.05 1.8.25 2.23.41.56.22.96.48 1.38.9.42.42.68.82.9 1.38.16.42.36 1.06.41 2.23.06 1.27.07 1.65.07 4.85s-.01 3.58-.07 4.85c-.05 1.17-.25 1.8-.41 2.23-.22.56-.48.96-.9 1.38-.42.42-.82.68-1.38.9-.42.16-1.06.36-2.23.41-1.27.06-1.65.07-4.85.07s-3.58-.01-4.85-.07c-1.17-.05-1.8-.25-2.23-.41a3.7 3.7 0 0 1-1.38-.9 3.7 3.7 0 0 1-.9-1.38c-.16-.42-.36-1.06-.41-2.23-.06-1.27-.07-1.65-.07-4.85s.01-3.58.07-4.85c.05-1.17.25-1.8.41-2.23.22-.56.48-.96.9-1.38.42-.42.82-.68 1.38-.9.42-.16 1.06-.36 2.23-.41C8.42 2.17 8.8 2.16 12 2.16Zm0 3.68a6.16 6.16 0 1 0 0 12.32 6.16 6.16 0 0 0 0-12.32ZM12 16a4 4 0 1 1 0-8 4 4 0 0 1 0 8Zm7.85-10.4a1.44 1.44 0 1 1-2.88 0 1.44 1.44 0 0 1 2.88 0Z",
  },
  "facebook.com": {
    key: "facebook",
    path: "M24 12.07C24 5.4 18.63 0 12 0S0 5.4 0 12.07C0 18.1 4.39 23.09 10.13 24v-8.44H7.08v-3.49h3.05V9.41c0-3.02 1.79-4.69 4.53-4.69 1.31 0 2.68.24 2.68.24v2.97h-1.51c-1.49 0-1.96.93-1.96 1.89v2.25h3.33l-.53 3.49h-2.8V24C19.61 23.09 24 18.1 24 12.07Z",
  },
  "tiktok.com": {
    key: "tiktok",
    path: "M12.53.02C13.84 0 15.14.01 16.44 0c.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07Z",
  },
  "linkedin.com": {
    key: "linkedin",
    path: "M20.45 20.45h-3.56v-5.57c0-1.33-.02-3.04-1.85-3.04-1.85 0-2.14 1.45-2.14 2.94v5.67H9.35V9h3.41v1.56h.05c.48-.9 1.64-1.85 3.37-1.85 3.6 0 4.27 2.37 4.27 5.46v6.28ZM5.34 7.43a2.06 2.06 0 1 1 0-4.13 2.06 2.06 0 0 1 0 4.13Zm1.78 13.02H3.56V9h3.56v11.45ZM22.22 0H1.77C.79 0 0 .77 0 1.73v20.54C0 23.23.79 24 1.77 24h20.45c.98 0 1.78-.77 1.78-1.73V1.73C24 .77 23.2 0 22.22 0Z",
  },
  "reddit.com": {
    key: "reddit",
    path: "M12 0C5.37 0 0 5.37 0 12s5.37 12 12 12 12-5.37 12-12S18.63 0 12 0Zm6.07 6.53a1.4 1.4 0 0 1 1.4 1.4 1.4 1.4 0 0 1-.83 1.28c.02.15.03.3.03.45 0 2.87-3.44 5.2-7.67 5.2s-7.67-2.33-7.67-5.2c0-.16.01-.31.03-.46a1.4 1.4 0 1 1 1.58-2.28 7.6 7.6 0 0 1 4.1-1.31l.78-3.66a.34.34 0 0 1 .4-.26l2.6.55a1 1 0 1 1-.14.67l-2.24-.48-.7 3.3c1.5.06 2.9.5 4.05 1.2a1.4 1.4 0 0 1 1.28-.8ZM8.1 10.42a1.16 1.16 0 1 0 0 2.32 1.16 1.16 0 0 0 0-2.32Zm7.8 0a1.16 1.16 0 1 0 0 2.32 1.16 1.16 0 0 0 0-2.32Zm-7.6 4.9a.34.34 0 0 0-.24.58c.98.98 2.53 1.46 3.94 1.46s2.96-.48 3.94-1.46a.34.34 0 0 0-.48-.48c-.78.78-2.1 1.18-3.46 1.18s-2.68-.4-3.46-1.18a.34.34 0 0 0-.24-.1Z",
  },
  "youtube.com": {
    key: "youtube",
    path: "M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z",
  },
  "threads.com": {
    key: "threads",
    path: "M18.263 11.097c-.03-3.486-1.92-5.586-5.111-5.586-2.13 0-3.922.963-4.863 2.499l2.062 1.438c.535-.843 1.272-1.543 2.628-1.543 1.528 0 2.318.85 2.544 2.431a15 15 0 0 0-2.236-.173c-4.125 0-6.068 1.867-6.068 4.336s1.943 3.99 4.804 3.99c3.139 0 5.013-2.115 5.781-4.735.798.361 1.348 1.204 1.348 2.47 0 3.387-3.907 5.232-7.22 5.232-4.885 0-8.077-3.207-8.077-8.424 0-6.392 4.223-10.487 9.9-10.487 3.808 0 5.69 1.671 6.97 3.914l2.108-1.475C21.44 2.078 18.331 0 13.663 0 6.227 0 1.168 5.277 1.168 12.934c0 7 4.953 11.066 10.856 11.066 4.878 0 9.809-2.846 9.809-7.716 0-2.545-1.46-4.231-3.569-5.187m-6.33 4.855c-1.077 0-2.026-.512-2.026-1.453 0-1.483 1.822-1.934 3.606-1.934.678 0 1.34.045 1.927.173-.422 1.927-1.671 3.215-3.508 3.214Z",
  },
  "pinterest.com": {
    key: "pinterest",
    path: "M12.017 0C5.396 0 .029 5.367.029 11.987c0 5.079 3.158 9.417 7.618 11.162-.105-.949-.199-2.403.041-3.439.219-.937 1.406-5.957 1.406-5.957s-.359-.72-.359-1.781c0-1.663.967-2.911 2.168-2.911 1.024 0 1.518.769 1.518 1.688 0 1.029-.653 2.567-.992 3.992-.285 1.193.6 2.165 1.775 2.165 2.128 0 3.768-2.245 3.768-5.487 0-2.861-2.063-4.869-5.008-4.869-3.41 0-5.409 2.562-5.409 5.199 0 1.033.394 2.143.889 2.741.099.12.112.225.085.345-.09.375-.293 1.199-.334 1.363-.053.225-.172.271-.401.165-1.495-.69-2.433-2.878-2.433-4.646 0-3.776 2.748-7.252 7.92-7.252 4.158 0 7.392 2.967 7.392 6.923 0 4.135-2.607 7.462-6.233 7.462-1.214 0-2.354-.629-2.758-1.379l-.749 2.848c-.269 1.045-1.004 2.352-1.498 3.146 1.123.345 2.306.535 3.55.535 6.607 0 11.985-5.365 11.985-11.987C23.97 5.39 18.592.026 11.985.026L12.017 0z",
  },
  "snapchat.com": {
    key: "snapchat",
    path: "M12.206.793c.99 0 4.347.276 5.93 3.821.529 1.193.403 3.219.299 4.847l-.003.06c-.012.18-.022.345-.03.51.075.045.203.09.401.09.3-.016.659-.12 1.033-.301.165-.088.344-.104.464-.104.182 0 .359.029.509.09.45.149.734.479.734.838.015.449-.39.839-1.213 1.168-.089.029-.209.075-.344.119-.45.135-1.139.36-1.333.81-.09.224-.061.524.12.868l.015.015c.06.136 1.526 3.475 4.791 4.014.255.044.435.27.42.509 0 .075-.015.149-.045.225-.24.569-1.273.988-3.146 1.271-.059.091-.12.375-.164.57-.029.179-.074.36-.134.553-.076.271-.27.405-.555.405h-.03c-.135 0-.313-.031-.538-.074-.36-.075-.765-.135-1.273-.135-.3 0-.599.015-.913.074-.6.104-1.123.464-1.723.884-.853.599-1.826 1.288-3.294 1.288-.06 0-.119-.015-.18-.015h-.149c-1.468 0-2.427-.675-3.279-1.288-.599-.42-1.107-.779-1.707-.884-.314-.045-.629-.074-.928-.074-.54 0-.958.089-1.272.149-.211.043-.391.074-.54.074-.374 0-.523-.224-.583-.42-.061-.192-.09-.389-.135-.567-.046-.181-.105-.494-.166-.57-1.918-.222-2.95-.642-3.189-1.226-.031-.063-.052-.15-.055-.225-.015-.243.165-.465.42-.509 3.264-.54 4.73-3.879 4.791-4.02l.016-.029c.18-.345.224-.645.119-.869-.195-.434-.884-.658-1.332-.809-.121-.029-.24-.074-.346-.119-1.107-.435-1.257-.93-1.197-1.273.09-.479.674-.793 1.168-.793.146 0 .27.029.383.074.42.194.789.3 1.104.3.234 0 .384-.06.465-.105l-.046-.569c-.098-1.626-.225-3.651.307-4.837C7.392 1.077 10.739.807 11.727.807l.419-.015h.06z",
  },
  "discord.com": {
    key: "discord",
    path: "M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z",
  },
  "twitch.tv": {
    key: "twitch",
    path: "M11.571 4.714h1.715v5.143H11.57zm4.715 0H18v5.143h-1.714zM6 0L1.714 4.286v15.428h5.143V24l4.286-4.286h3.428L22.286 12V0zm14.571 11.143l-3.428 3.428h-3.429l-3 3v-3H6.857V1.714h13.714Z",
  },
  "gmail.com": {
    key: "gmail",
    path: "M24 5.457v13.909c0 .904-.732 1.636-1.636 1.636h-3.819V11.73L12 16.64l-6.545-4.91v9.273H1.636A1.636 1.636 0 0 1 0 19.366V5.457c0-2.023 2.309-3.178 3.927-1.964L5.455 4.64 12 9.548l6.545-4.91 1.528-1.145C21.69 2.28 24 3.434 24 5.457z",
  },
  "amazon.com": {
    key: "amazon",
    path: "M.045 18.02c.072-.116.187-.124.348-.022 3.636 2.11 7.594 3.166 11.87 3.166 2.852 0 5.668-.533 8.447-1.595l.315-.14c.138-.06.234-.1.293-.13.226-.088.39-.046.525.13.12.174.09.336-.12.48-.256.19-.6.41-1.006.654-1.244.743-2.64 1.316-4.185 1.726a17.617 17.617 0 01-10.951-.577 17.88 17.88 0 01-5.43-3.35c-.1-.074-.151-.15-.151-.22 0-.047.021-.09.051-.13zm6.565-6.218c0-1.005.247-1.863.743-2.577.495-.71 1.17-1.25 2.04-1.615.796-.335 1.756-.575 2.912-.72.39-.046 1.033-.103 1.92-.174v-.37c0-.93-.105-1.558-.3-1.875-.302-.43-.78-.65-1.44-.65h-.182c-.48.046-.896.196-1.246.46-.35.27-.575.63-.675 1.096-.06.3-.206.465-.435.51l-2.52-.315c-.248-.06-.372-.18-.372-.39 0-.046.007-.09.022-.15.247-1.29.855-2.25 1.82-2.88.976-.616 2.1-.975 3.39-1.05h.54c1.65 0 2.957.434 3.888 1.29.135.15.27.3.405.48.12.165.224.314.283.45.075.134.15.33.195.57.06.254.105.42.135.51.03.104.062.3.076.615.01.313.02.493.02.553v5.28c0 .376.06.72.165 1.036.105.313.21.54.315.674l.51.674c.09.136.136.256.136.36 0 .12-.06.226-.18.314-1.2 1.05-1.86 1.62-1.963 1.71-.165.135-.375.15-.63.045a6.062 6.062 0 01-.526-.496l-.31-.347a9.391 9.391 0 01-.317-.42l-.3-.435c-.81.886-1.603 1.44-2.4 1.665-.494.15-1.093.227-1.83.227-1.11 0-2.04-.343-2.76-1.034-.72-.69-1.08-1.665-1.08-2.94l-.05-.076zm3.753-.438c0 .566.14 1.02.425 1.364.285.34.675.512 1.155.512.045 0 .106-.007.195-.02.09-.016.134-.023.166-.023.614-.16 1.08-.553 1.424-1.178.165-.28.285-.58.36-.91.09-.32.12-.59.135-.8.015-.195.015-.54.015-1.005v-.54c-.84 0-1.484.06-1.92.18-1.275.36-1.92 1.17-1.92 2.43l-.035-.02zm9.162 7.027c.03-.06.075-.11.132-.17.362-.243.714-.41 1.05-.5a8.094 8.094 0 011.612-.24c.14-.012.28 0 .41.03.65.06 1.05.168 1.172.33.063.09.099.228.099.39v.15c0 .51-.149 1.11-.424 1.8-.278.69-.664 1.248-1.156 1.68-.073.06-.14.09-.197.09-.03 0-.06 0-.09-.012-.09-.044-.107-.12-.064-.24.54-1.26.806-2.143.806-2.64 0-.15-.03-.27-.087-.344-.145-.166-.55-.257-1.224-.257-.243 0-.533.016-.87.046-.363.045-.7.09-1 .135-.09 0-.148-.014-.18-.044-.03-.03-.036-.047-.02-.077 0-.017.006-.03.02-.063v-.06z",
  },
  "ebay.com": {
    key: "ebay",
    path: "M6.056 12.132v-4.92h1.2v3.026c.59-.703 1.402-.906 2.202-.906 1.34 0 2.828.904 2.828 2.855 0 .233-.015.457-.06.668.24-.953 1.274-1.305 2.896-1.344.51-.018 1.095-.018 1.56-.018v-.135c0-.885-.556-1.244-1.53-1.244-.72 0-1.245.3-1.305.81h-1.275c.136-1.29 1.5-1.62 2.686-1.62 1.064 0 1.995.27 2.415 1.02l-.436-.84h1.41l2.055 4.125 2.055-4.126H24l-3.72 7.305h-1.346l1.07-2.04-2.33-4.38c.13.255.2.555.2.93v2.46c0 .346.01.69.04 1.005H16.8a6.543 6.543 0 01-.046-.765c-.603.734-1.32.96-2.32.96-1.48 0-2.272-.78-2.272-1.695 0-.15.015-.284.037-.405-.3 1.246-1.36 2.086-2.767 2.086-.87 0-1.694-.315-2.2-.93 0 .24-.015.494-.04.734h-1.18c.02-.39.04-.855.04-1.245v-1.05h-4.83c.065 1.095.818 1.74 1.853 1.74.718 0 1.355-.3 1.568-.93h1.24c-.24 1.29-1.61 1.725-2.79 1.725C.95 15.009 0 13.822 0 12.232c0-1.754.982-2.91 3.116-2.91 1.688 0 2.93.886 2.94 2.806v.005zm9.137.183c-1.095.034-1.77.233-1.77.95 0 .465.36.97 1.305.97 1.26 0 1.935-.69 1.935-1.814v-.13c-.45 0-.99.006-1.484.022h.012zm-6.06 1.875c1.11 0 1.876-.806 1.876-2.02s-.768-2.02-1.893-2.02c-1.11 0-1.89.806-1.89 2.02s.765 2.02 1.875 2.02h.03zm-4.35-2.514c-.044-1.125-.854-1.546-1.725-1.546-.944 0-1.694.474-1.815 1.546z",
  },
  "etsy.com": {
    key: "etsy",
    path: "M8.559 2.445c0-.325.033-.52.59-.52h7.465c1.3 0 2.02 1.11 2.54 3.193l.42 1.666h1.27c.23-4.728.43-6.784.43-6.784s-3.196.36-5.09.36H6.635L1.521.196v1.37l1.725.326c1.21.24 1.5.496 1.6 1.606 0 0 .11 3.27.11 8.64 0 5.385-.09 8.61-.09 8.61 0 .973-.39 1.333-1.59 1.573l-1.722.33V24l5.13-.165h8.55c1.935 0 6.39.165 6.39.165.105-1.17.75-6.48.855-7.064h-1.2l-1.284 2.91c-1.005 2.28-2.476 2.445-4.11 2.445h-4.906c-1.63 0-2.415-.64-2.415-2.05V12.8s3.62 0 4.79.096c.912.064 1.463.325 1.76 1.598l.39 1.695h1.41l-.09-4.278.192-4.305h-1.391l-.45 1.89c-.283 1.244-.48 1.47-1.754 1.6-1.666.17-4.815.14-4.815.14V2.45h-.05z",
  },
};

const KNOWN_PLATFORMS: { value: string; label: string }[] = [
  { value: "", label: "(none)" },
  { value: "x.com", label: "Twitter / X" },
  { value: "instagram.com", label: "Instagram" },
  { value: "facebook.com", label: "Facebook" },
  { value: "tiktok.com", label: "TikTok" },
  { value: "linkedin.com", label: "LinkedIn" },
  { value: "reddit.com", label: "Reddit" },
  { value: "telegram.org", label: "Telegram" },
  { value: "youtube.com", label: "YouTube" },
  { value: "threads.com", label: "Threads" },
  { value: "pinterest.com", label: "Pinterest" },
  { value: "snapchat.com", label: "Snapchat" },
  { value: "discord.com", label: "Discord" },
  { value: "twitch.tv", label: "Twitch" },
  { value: "gmail.com", label: "Gmail" },
  { value: "amazon.com", label: "Amazon" },
  { value: "ebay.com", label: "eBay" },
  { value: "etsy.com", label: "Etsy" },
];

function PlatformPill({ platform }: { platform: string }) {
  if (!platform) return <span className="muted">—</span>;
  const known = KNOWN_PLATFORMS.find((candidate) => candidate.value === platform);
  const mark = PLATFORM_MARKS[platform];
  return (
    <span className="platform-pill" title={platform}>
      <span className={`glyph pm-${mark?.key ?? "other"}`}>
        {mark
          ? <svg className="brandmark" viewBox="0 0 24 24" aria-hidden="true"><path d={mark.path} /></svg>
          : platform.slice(0, 1).toUpperCase()}
      </span>
      {known?.label ?? platform}
    </span>
  );
}

/**
 * Group selector used in every dialog: a styled <select> of existing groups
 * plus "➕ New group…", which flips to an inline text field so you can create a
 * group on the fly. Consistent with the other modal selects (no native datalist).
 */
function GroupPicker({ value, onChange, groups, allowCreate = true }: { value: string; onChange: (v: string) => void; groups: string[]; allowCreate?: boolean }) {
  const { t } = useTranslation();
  const [creating, setCreating] = useState(false);
  if (creating) {
    return (
      <div className="grouppick">
        <input autoFocus placeholder={t("new group name")} value={value} onChange={(e) => onChange(e.target.value)} />
        <button type="button" className="btn gp-back tip" data-tip={t("Pick an existing group")} title={t("Pick an existing group")} onClick={() => { setCreating(false); onChange(""); }}><Icon name="chevronLeft" /></button>
      </div>
    );
  }
  return (
    <select
      value={groups.includes(value) ? value : ""}
      onChange={(e) => {
        if (e.target.value === "__new__") { setCreating(true); onChange(""); }
        else onChange(e.target.value);
      }}
    >
      <option value="">{t("(ungrouped)")}</option>
      {groups.map((g) => <option key={g} value={g}>{g}</option>)}
      {allowCreate && <option value="__new__">{t("➕ New group…")}</option>}
    </select>
  );
}

function PlatformPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { t } = useTranslation();
  const known = KNOWN_PLATFORMS.some((p) => p.value === value);
  const [creating, setCreating] = useState(false);
  if (creating || (!!value && !known)) {
    return (
      <div className="grouppick">
        <input autoFocus placeholder={t("new platform (e.g. linkedin.com)")} value={value} onChange={(e) => onChange(e.target.value)} />
        <button type="button" className="btn gp-back tip" data-tip={t("Pick a known platform")} title={t("Pick a known platform")} onClick={() => { setCreating(false); onChange(""); }}><Icon name="chevronLeft" /></button>
      </div>
    );
  }
  return (
    <select value={value} onChange={(e) => { if (e.target.value === "__new__") { setCreating(true); onChange(""); } else onChange(e.target.value); }}>
      {KNOWN_PLATFORMS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
      <option value="__new__">{t("➕ New platform…")}</option>
    </select>
  );
}

function ModeSwitchConfirmation({
  mode,
  busy,
  error,
  onConfirm,
  onCancel,
}: {
  mode: "local" | "cloud";
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const toLocal = mode === "local";
  return (
    <div className="modal-backdrop" onClick={onCancel}>
      <div className="modal mode-confirm" role="dialog" aria-modal="true" aria-labelledby="mode-confirm-title" onClick={(event) => event.stopPropagation()}>
        <div className="modal-head" id="mode-confirm-title">{toLocal ? t("Switch to Local?") : t("Switch to Cloud?")}</div>
        <div className="modal-body">
          <p>
            {toLocal
              ? t("Cloud profiles will not appear until you switch back. Local mode does not contact AliasMode Cloud.")
              : t("Your Local profiles stay on this computer. AliasMode does not upload them to Cloud automatically.")}
          </p>
          <p className="hint">{t("AliasMode saves and closes active browsers, then restarts automatically.")}</p>
          {error && <div className="modal-err" role="alert">{error}</div>}
        </div>
        <div className="modal-foot">
          <button className="btn ghost" type="button" disabled={busy} onClick={onCancel}>{t("Cancel")}</button>
          <button className="btn primary" type="button" disabled={busy} onClick={onConfirm}>
            {busy ? t("Switching…") : toLocal ? t("Switch to Local") : t("Switch to Cloud")}
          </button>
        </div>
      </div>
    </div>
  );
}

// On Windows the app places the windows itself, Firefox included and at any display scale.
async function arrangeWindows() {
  const invoke = /Windows/.test(navigator.userAgent) ? desktopInvoke() : undefined;
  if (invoke) return void await invoke("tile_windows", { pids: await arrangeSync({ native: true }) });
  const { availWidth, availHeight, availLeft = 0, availTop = 0 } = window.screen as Screen & { availLeft?: number; availTop?: number };
  await arrangeSync({ area: { left: availLeft, top: availTop, width: availWidth, height: availHeight } });
}

function SyncDialog({ profiles, onClose, onStarted }: { profiles: UiProfile[]; onClose: () => void; onStarted: (sync: SyncState | null) => void }) {
  const { t } = useTranslation();
  const [leader, setLeader] = useState(profiles[0]?.id ?? "");
  const [arrange, setArrange] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const start = async () => {
    setBusy(true); setError("");
    try {
      onStarted(await startSync(leader, profiles.map((profile) => profile.id)));
      onClose();
      if (arrange) await arrangeWindows().catch(() => {});
      void bringToFront(leader).catch(() => {});
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); setBusy(false); }
  };
  return (
    <div className="modal-backdrop" onClick={busy ? undefined : onClose}>
      <div className="modal mode-confirm" role="dialog" aria-modal="true" aria-labelledby="sync-title" onClick={(event) => event.stopPropagation()}>
        <div className="modal-head" id="sync-title">{t("Synchronize profiles")}</div>
        <div className="modal-body">
          <p>{t("Work in the main profile. The other profiles repeat your clicks, typing, scrolling and pages.")}</p>
          <label className="fld">{t("Main profile")}
            <select className="select" value={leader} disabled={busy} onChange={(event) => setLeader(event.target.value)}>
              {profiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name || profile.id}</option>)}
            </select>
          </label>
          <label className="extchk">
            <input type="checkbox" checked={arrange} disabled={busy} onChange={(event) => setArrange(event.target.checked)} />
            <span>{t("Arrange windows side by side")}</span>
          </label>
          <p className="hint">{t("The other profiles first open the page that the main profile shows.")}</p>
          {error && <div className="modal-err" role="alert">{error}</div>}
        </div>
        <div className="modal-foot">
          <button className="btn ghost" type="button" disabled={busy} onClick={onClose}>{t("Cancel")}</button>
          <button className="btn primary" type="button" disabled={busy || !leader} onClick={() => void start()}>{busy ? t("Starting…") : t("Start")}</button>
        </div>
      </div>
    </div>
  );
}

async function copyPlainText(value: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }
  const textarea = document.createElement("textarea");
  textarea.value = value;
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  const copied = document.execCommand("copy");
  textarea.remove();
  if (!copied) throw new Error("copy failed");
}

function CopyField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await copyPlainText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="fld grow">
      <span>{label}</span>
      {/* Copy sits inside the field rather than beside it: a separate bordered
          button per credential turned the dialog into a grid of grey boxes. */}
      <div className="inputwrap">
        <input value={value} onChange={(event) => onChange(event.target.value)} />
        <button
          type="button"
          className={`inline-action tip${copied ? " ok" : ""}`}
          data-tip={copied ? t("Copied") : t("Copy {name}", { name: label })}
          aria-label={t("Copy {name}", { name: label })}
          onClick={copy}
        >
          <Icon name={copied ? "check" : "copy"} className="sm" />
        </button>
      </div>
    </div>
  );
}

const AUTOMATIC_FINGERPRINT_FIELDS = [
  ["User agent", "Automatic"],
  ["Browser version", "Automatic · latest installed"],
  ["GPU", "Automatic"],
  ["CPU", "Automatic"],
  ["RAM", "Automatic"],
  ["Fingerprint seed", "Automatic · unique and stable"],
  ["Timezone", "Stored · set from the proxy automatically"],
  ["Canvas / WebGL / audio", "Automatic"],
  ["WebRTC", "Automatic · proxy-aware"],
] as const;

// A template literal, so the translation key holds the same line breaks as the source.
const FINGERPRINT_EDIT_WARNING = `These settings work together. Changing them can create an inconsistent fingerprint, make your browser easier to detect, or trigger account verification. We recommend automatic settings. Custom changes are your responsibility.

Save fingerprint changes?`;

const CLOAKBROWSER_NOTE = "CloakBrowser profiles on one computer can be linked to each other. Use AliasMode Chromium or AliasMode Firefox for separate identities.";

/** "Client/Platform" on two lines: the parent path above, the last part below. Each line gets the full
    column width, so a long folder name never hides which client folder the profile is in. */
function FolderPath({ name }: { name: string }) {
  const cut = name.lastIndexOf("/");
  return <span className="folder-path">
    {cut > 0 && <span className="anc">{name.slice(0, cut).split("/").join(" / ")} /</span>}
    <span className="leaf">{cut > 0 ? name.slice(cut + 1) : name}</span>
  </span>;
}

/** host:port with the port set back, so a column of proxies scans by host. */
/** An extension with the proxy permission can choose where the browser's traffic goes. */
function ExtensionProxyWarning() {
  const { t } = useTranslation();
  return <p className="ext-proxy-warn"><Icon name="warning" className="sm" />{t("This extension can send traffic around the profile's proxy.")}</p>;
}

function ProxyText({ value }: { value: string }) {
  const cut = value.lastIndexOf(":");
  const port = cut > 0 ? value.slice(cut + 1) : "";
  return /^\d{1,5}$/.test(port)
    ? <span className="proxy-cell">{value.slice(0, cut)}<span className="port">:{port}</span></span>
    : <span className="proxy-cell">{value}</span>;
}

/** Browser marks (Simple Icons paths, 24px box) for the browser choice and the roster. */
const ENGINE_MARKS = {
  chromium: "M12 0C8.21 0 4.831 1.757 2.632 4.501l3.953 6.848A5.454 5.454 0 0 1 12 6.545h10.691A12 12 0 0 0 12 0zM1.931 5.47A11.943 11.943 0 0 0 0 12c0 6.012 4.42 10.991 10.189 11.864l3.953-6.847a5.45 5.45 0 0 1-6.865-2.29zm13.342 2.166a5.446 5.446 0 0 1 1.45 7.09l.002.001h-.002l-5.344 9.257c.206.01.413.016.621.016 6.627 0 12-5.373 12-12 0-1.54-.29-3.011-.818-4.364zM12 16.364a4.364 4.364 0 1 1 0-8.728 4.364 4.364 0 0 1 0 8.728Z",
  firefox: "M8.824 7.287c.008 0 .004 0 0 0zm-2.8-1.4c.006 0 .003 0 0 0zm16.754 2.161c-.505-1.215-1.53-2.528-2.333-2.943.654 1.283 1.033 2.57 1.177 3.53l.002.02c-1.314-3.278-3.544-4.6-5.366-7.477-.091-.147-.184-.292-.273-.446a3.545 3.545 0 01-.13-.24 2.118 2.118 0 01-.172-.46.03.03 0 00-.027-.03.038.038 0 00-.021 0l-.006.001a.037.037 0 00-.01.005L15.624 0c-2.585 1.515-3.657 4.168-3.932 5.856a6.197 6.197 0 00-2.305.587.297.297 0 00-.147.37c.057.162.24.24.396.17a5.622 5.622 0 012.008-.523l.067-.005a5.847 5.847 0 011.957.222l.095.03a5.816 5.816 0 01.616.228c.08.036.16.073.238.112l.107.055a5.835 5.835 0 01.368.211 5.953 5.953 0 012.034 2.104c-.62-.437-1.733-.868-2.803-.681 4.183 2.09 3.06 9.292-2.737 9.02a5.164 5.164 0 01-1.513-.292 4.42 4.42 0 01-.538-.232c-1.42-.735-2.593-2.121-2.74-3.806 0 0 .537-2 3.845-2 .357 0 1.38-.998 1.398-1.287-.005-.095-2.029-.9-2.817-1.677-.422-.416-.622-.616-.8-.767a3.47 3.47 0 00-.301-.227 5.388 5.388 0 01-.032-2.842c-1.195.544-2.124 1.403-2.8 2.163h-.006c-.46-.584-.428-2.51-.402-2.913-.006-.025-.343.176-.389.206-.406.29-.787.616-1.136.974-.397.403-.76.839-1.085 1.303a9.816 9.816 0 00-1.562 3.52c-.003.013-.11.487-.19 1.073-.013.09-.026.181-.037.272a7.8 7.8 0 00-.069.667l-.002.034-.023.387-.001.06C.386 18.795 5.593 24 12.016 24c5.752 0 10.527-4.176 11.463-9.661.02-.149.035-.298.052-.448.232-1.994-.025-4.09-.753-5.844z",
} as const;

function browserLabel(engine: "chromium" | "firefox", chromiumRuntime?: string): string {
  if (engine === "firefox") return "AliasMode Firefox";
  return chromiumRuntime ? "AliasMode Chromium" : "CloakBrowser";
}

/** The profile-editor fields a preset sets. Blank settings keep the profile's value; Firefox keeps its operating system. */
function presetEditFields(settings: FingerprintPresetSettings, engine: "chromium" | "firefox"): Record<string, unknown> {
  const set: Record<string, unknown> = {};
  if (settings.screen) set.resolution = settings.screen;
  if (settings.platformOs && engine === "chromium") set.platformOs = settings.platformOs;
  if (settings.timezone) set.timezone = settings.timezone;
  if (settings.locale) set.locale = settings.locale;
  if (settings.cores) set.cores = settings.cores;
  if (settings.blockMedia) set.blockMedia = true;
  return set;
}

/** New Profile form fields for a preset: every setting is replaced, so a blank one goes back to automatic. */
function presetCreateFields(settings: FingerprintPresetSettings) {
  return {
    screen: settings.screen ?? "",
    platformOs: settings.platformOs ?? "",
    timezone: settings.timezone ?? "",
    locale: settings.locale ?? "",
    cores: settings.cores ?? "",
    blockMedia: settings.blockMedia ? "1" : "",
  };
}

function FingerprintPresetPicker({
  presets,
  initialSelected = "",
  currentSettings,
  onApply,
  onPresetsChange,
  disabled = false,
}: {
  presets: FingerprintPreset[];
  initialSelected?: string;
  /** The form's fingerprint settings, saved by "Save as preset". */
  currentSettings: () => FingerprintPresetSettings;
  onApply: (preset: FingerprintPreset) => void;
  onPresetsChange: (presets: FingerprintPreset[]) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [selected, setSelected] = useState(initialSelected);
  const [name, setName] = useState(initialSelected);
  const [makeDefault, setMakeDefault] = useState(presets.find((preset) => preset.name === initialSelected)?.isDefault ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (request: () => Promise<FingerprintPreset[]>) => {
    setBusy(true);
    setError(null);
    try {
      onPresetsChange(await request());
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const choose = (value: string) => {
    setSelected(value);
    setError(null);
    const preset = presets.find((item) => item.name === value);
    if (!preset) return;
    setName(preset.name);
    setMakeDefault(preset.isDefault);
    onApply(preset);
  };
  const save = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    if (presets.some((preset) => preset.name === trimmed) && !await confirm({
      title: t("Replace preset"),
      message: t("Replace the preset “{name}” with these settings?", { name: trimmed }),
      confirmLabel: t("Replace"),
      danger: true,
    })) return;
    if (await run(() => saveFingerprintPreset({ name: trimmed, settings: currentSettings(), isDefault: makeDefault }))) setSelected(trimmed);
  };
  const remove = async () => {
    if (!selected || !await confirm({
      title: t("Delete preset"),
      message: t("Delete the preset “{name}”? Profiles that used it keep their settings.", { name: selected }),
      confirmLabel: t("Delete"),
      danger: true,
    })) return;
    if (await run(() => deleteFingerprintPreset(selected))) {
      setSelected("");
      setName("");
      setMakeDefault(false);
    }
  };
  const locked = disabled || busy;
  return (
    <div className="preset-picker">
      <label className="fld">
        <span>{t("Fingerprint preset")}</span>
        <div className="preset-row">
          <select className="select" value={selected} disabled={locked || !presets.length} onChange={(event) => choose(event.target.value)}>
            <option value="">{presets.length ? t("No preset") : t("No presets saved yet")}</option>
            {presets.map((preset) => (
              <option key={preset.name} value={preset.name}>{preset.isDefault ? `${preset.name} · ${t("default")}` : preset.name}</option>
            ))}
          </select>
          {selected && <button type="button" className="btn xs ghost" disabled={locked} onClick={remove}>{t("Delete")}</button>}
        </div>
      </label>
      <div className="preset-row">
        <label className="fld preset-name">
          <input value={name} disabled={locked} maxLength={60} placeholder={t("Preset name")} aria-label={t("Preset name")} onChange={(event) => setName(event.target.value)} />
        </label>
        <label className="extchk">
          <input type="checkbox" checked={makeDefault} disabled={locked} onChange={(event) => setMakeDefault(event.target.checked)} />
          <span>{t("Default for new profiles")}</span>
        </label>
        <button type="button" className="btn xs" disabled={locked || !name.trim()} onClick={save}>{t("Save as preset")}</button>
      </div>
      <div className="hint">{t("A preset stores screen, operating system, timezone, language, CPU and save proxy traffic. Blank settings stay automatic. Each profile keeps its own fingerprint seed.")}</div>
      {error && <div className="hint err">{error}</div>}
    </div>
  );
}

function FingerprintSettings({
  engine,
  chromiumRuntime,
  screen,
  onScreenChange,
  platformOs,
  onPlatformOsChange,
  timezone,
  onTimezoneChange,
  locale,
  onLocaleChange,
  cores,
  onCoresChange,
  seed,
  onSeedChange,
  disabled = false,
  onUndo,
  hardware,
  hostOs,
}: {
  engine: "chromium" | "firefox";
  chromiumRuntime?: string;
  screen: string;
  onScreenChange: (value: string) => void;
  platformOs: string;
  onPlatformOsChange?: (value: string) => void;
  timezone?: string;
  onTimezoneChange?: (value: string) => void;
  locale?: string;
  onLocaleChange?: (value: string) => void;
  cores?: string;
  onCoresChange?: (value: string) => void;
  seed?: string;
  onSeedChange?: (value: string) => void;
  disabled?: boolean;
  onUndo?: () => void;
  hardware?: { gpu?: string; cores?: number };
  /** This computer's operating system: another one gets a warning. */
  hostOs?: string;
}) {
  const { t } = useTranslation();
  return (
    <details className="fingerprint-settings">
      <summary>
        <span>{t("Fingerprint settings")}</span>
        <span className="automatic-badge">{onTimezoneChange ? t("Advanced") : t("Automatic")}</span>
      </summary>
      <div className="fingerprint-grid">
        <label className="fld">
          <span>{t("Browser")}</span>
          <input value={browserLabel(engine, chromiumRuntime)} readOnly tabIndex={-1} className="ro" />
        </label>
        <label className="fld">
          <span>{t("Screen")}</span>
          <input value={screen} disabled={disabled} placeholder={t("Automatic · e.g. 1920x1080")} onChange={(event) => onScreenChange(event.target.value)} />
        </label>
        <label className="fld">
          <span>{t("Operating system")}</span>
          {onPlatformOsChange ? (
            <select value={platformOs} disabled={disabled} onChange={(event) => onPlatformOsChange(event.target.value)}>
              <option value="">{t("Automatic — match this computer")}</option>
              <option value="windows">Windows</option>
              <option value="macos">macOS</option>
              <option value="linux">Linux</option>
            </select>
          ) : (
            <input value={{ windows: "Windows", macos: "macOS", linux: "Linux" }[platformOs] ?? "Automatic"} readOnly tabIndex={-1} className="ro" />
          )}
          {platformOs && hostOs && platformOs !== hostOs && <small>{t("Less safe on strict sites like Amazon, Nike and Google.")}</small>}
        </label>
        {onTimezoneChange && (
          <label className="fld">
            <span>{t("Timezone")}</span>
            <input value={timezone ?? ""} disabled={disabled} placeholder={t("Automatic · e.g. Europe/Paris")} onChange={(event) => onTimezoneChange(event.target.value)} />
          </label>
        )}
        {onLocaleChange && (
          <label className="fld">
            <span>{t("Language")}</span>
            <input value={locale ?? ""} disabled={disabled} placeholder={t("Automatic · e.g. en-US")} onChange={(event) => onLocaleChange(event.target.value)} />
          </label>
        )}
        {onCoresChange && (
          <label className="fld">
            <span>{t("CPU")}</span>
            <input value={cores ?? ""} disabled={disabled} inputMode="numeric" placeholder={hardware?.cores ? t("Automatic · {n} cores", { n: hardware.cores }) : t("Automatic · e.g. 8")} onChange={(event) => onCoresChange(event.target.value)} />
          </label>
        )}
        {onSeedChange && (
          <label className="fld">
            <span>{t("Fingerprint seed")}</span>
            <input value={seed ?? ""} disabled={disabled} inputMode="numeric" onChange={(event) => onSeedChange(event.target.value)} />
          </label>
        )}
        {AUTOMATIC_FINGERPRINT_FIELDS.filter(([label]) => !(
          (label === "Timezone" && onTimezoneChange) || (label === "CPU" && onCoresChange) || (label === "Fingerprint seed" && onSeedChange)
        )).map(([label, value]) => {
          // A stored value is the same on every computer that opens the profile.
          const stored = label === "GPU" ? hardware?.gpu : label === "CPU" && hardware?.cores ? t("{n} cores", { n: hardware.cores }) : undefined;
          return (
            <label className="fld" key={label}>
              <span>{t(label)}</span>
              <input value={stored ? t("Stored · {value}", { value: stored }) : t(value)} title={stored} readOnly tabIndex={-1} className="ro" />
            </label>
          );
        })}
        <div className="hint">{t("We recommend keeping every setting automatic. Custom values can make the browser look inconsistent, easier to detect, and can trigger account checks.")}</div>
        <div className="hint">{onTimezoneChange
          ? `${t("Leave a field blank to keep it automatic. A timezone you type stays when the proxy changes.")}${chromiumRuntime && cores ? ` ${t("AliasMode Chromium shows at most the processor count of the computer it runs on.")}` : ""}`
          : engine === "firefox"
            ? t("AliasMode Firefox uses its native profile. Automation connects through Playwright instead of CDP, and add-ons come from addons.mozilla.org.")
            : t("The browser keeps the locked values coordinated. Screen and operating system are the only fingerprint settings you can override.")}</div>
        {onUndo && <button type="button" className="btn ghost" disabled={disabled} onClick={onUndo}>{t("Undo fingerprint edits")}</button>}
      </div>
    </details>
  );
}

type DesktopInvoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;
type DesktopUpdateStatus =
  | { state: "upToDate"; currentVersion: string }
  | { state: "available"; currentVersion: string; version: string; highlights: string[] };
type DesktopUpdateProgress =
  | { phase: "preparing" | "reconnecting" | "verifying" | "closingBrowsers" | "installing" }
  | { phase: "downloading"; percent: number | null; downloadedBytes: number; totalBytes: number | null };
type DesktopUpdateMessage =
  | DesktopUpdateProgress
  | { phase: "ready"; version: string; highlights: string[] };
type SavedSessionPhase = "restoring" | "manual-signin" | "retryable-failure";
type RemoteMcpCredential =
  | { version: 1; state: "active"; connectorId: string; deviceId: string; token: string }
  | { version: 1; state: "disabled" };
interface RemoteMcpSettings {
  state: "idle" | "loading" | "active" | "disabled" | "error";
  connectorId?: string;
  deviceId?: string;
  url?: string;
  token?: string;
  error?: string;
}

function parseRemoteMcpCredential(value: string): RemoteMcpCredential {
  const parsed = JSON.parse(value) as Record<string, unknown>;
  if (parsed.version !== 1) throw new Error("Stored Remote MCP settings are invalid.");
  if (parsed.state === "disabled") return { version: 1, state: "disabled" };
  if (
    parsed.state === "active" &&
    typeof parsed.connectorId === "string" && parsed.connectorId &&
    typeof parsed.deviceId === "string" && parsed.deviceId &&
    typeof parsed.token === "string" && parsed.token
  ) {
    return {
      version: 1,
      state: "active",
      connectorId: parsed.connectorId,
      deviceId: parsed.deviceId,
      token: parsed.token,
    };
  }
  throw new Error("Stored Remote MCP settings are invalid.");
}

async function readDesktopRemoteMcpCredential(): Promise<RemoteMcpCredential | null | undefined> {
  const invoke = desktopInvoke();
  if (!invoke) return undefined;
  const value = await invoke("credential_get", { key: "remote_mcp_connector" });
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") throw new Error("Stored Remote MCP settings are invalid.");
  return parseRemoteMcpCredential(value);
}

async function storeDesktopRemoteMcpCredential(value: RemoteMcpCredential): Promise<void> {
  const invoke = desktopInvoke();
  if (!invoke) throw new Error("Remote MCP settings are available in the desktop app.");
  await invoke("credential_set", { key: "remote_mcp_connector", secret: JSON.stringify(value) });
}

async function deleteDesktopRemoteMcpCredential(): Promise<void> {
  const invoke = desktopInvoke();
  if (invoke) await invoke("credential_delete", { key: "remote_mcp_connector" });
}

function isUpdateHighlights(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= 3 && value.every((highlight) => typeof highlight === "string");
}

function parseDesktopUpdateStatus(value: unknown): DesktopUpdateStatus {
  if (!value || typeof value !== "object") throw new Error("AliasMode returned an invalid update status.");
  const status = value as Record<string, unknown>;
  if (status.state === "upToDate" && typeof status.currentVersion === "string") {
    return { state: "upToDate", currentVersion: status.currentVersion };
  }
  if (
    status.state === "available" &&
    typeof status.currentVersion === "string" &&
    typeof status.version === "string" &&
    isUpdateHighlights(status.highlights)
  ) {
    return {
      state: "available",
      currentVersion: status.currentVersion,
      version: status.version,
      highlights: status.highlights,
    };
  }
  throw new Error("AliasMode returned an invalid update status.");
}

function parseDesktopUpdateMessage(value: unknown): DesktopUpdateMessage {
  if (!value || typeof value !== "object") throw new Error("AliasMode returned invalid update progress.");
  const progress = value as Record<string, unknown>;
  if (progress.phase === "ready" && typeof progress.version === "string" && isUpdateHighlights(progress.highlights)) {
    return { phase: "ready", version: progress.version, highlights: progress.highlights };
  }
  if (
    progress.phase === "preparing" ||
    progress.phase === "reconnecting" ||
    progress.phase === "verifying" ||
    progress.phase === "closingBrowsers" ||
    progress.phase === "installing"
  ) {
    return { phase: progress.phase };
  }
  const isByteCount = (value: unknown): value is number =>
    typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
  if (
    progress.phase === "downloading" &&
    (progress.percent === null ||
      (typeof progress.percent === "number" && Number.isInteger(progress.percent) && progress.percent >= 0 && progress.percent <= 100)) &&
    isByteCount(progress.downloadedBytes) &&
    (progress.totalBytes === null || isByteCount(progress.totalBytes))
  ) {
    return {
      phase: "downloading",
      percent: progress.percent as number | null,
      downloadedBytes: progress.downloadedBytes,
      totalBytes: progress.totalBytes as number | null,
    };
  }
  throw new Error("AliasMode returned invalid update progress.");
}

function desktopInvoke(): DesktopInvoke | undefined {
  return (window as any).__TAURI_INTERNALS__?.invoke as DesktopInvoke | undefined;
}

// On Windows the app raises a Firefox window itself: Windows lets only the active app move another
// app's window forward, and Firefox's own raise only restores a minimized window.
async function bringToFront(id: string) {
  const result = await raiseProfile(id);
  if (result?.ok && typeof result.browserPid === "number") {
    await desktopInvoke()?.("raise_window", { pid: result.browserPid }).catch(() => {});
  }
  return result;
}

function UpdateHighlights({ version, highlights }: { version: string; highlights: string[] }) {
  const { t } = useTranslation();
  if (highlights.length === 0) return null;
  return (
    <details className="update-highlights">
      <summary>{t("What’s new in {version}", { version })}</summary>
      <ul>{highlights.map((highlight) => <li key={highlight}>{highlight}</li>)}</ul>
    </details>
  );
}

function DesktopUpdateProgressView({ progress }: { progress: DesktopUpdateProgress }) {
  const { t } = useTranslation();
  const percent = progress.phase === "downloading" ? progress.percent : null;
  const label = progress.phase === "preparing"
    ? t("Preparing update…")
    : progress.phase === "downloading"
      ? percent === null ? t("Downloading update…") : t("Downloading update… {percent}%", { percent: String(percent) })
      : progress.phase === "reconnecting"
        ? t("Connection lost. Reconnecting…")
        : progress.phase === "verifying"
          ? t("Verifying update…")
          : progress.phase === "closingBrowsers"
            ? t("Saving and closing browsers…")
            : t("Installing and restarting…");
  // Megabytes received, so a slow download still shows movement between percent steps.
  const size = progress.phase !== "downloading"
    ? null
    : progress.totalBytes === null
      ? t("{downloaded} MB", { downloaded: String(Math.floor(progress.downloadedBytes / 1e6)) })
      : t("{downloaded} of {total} MB", {
        downloaded: String(Math.floor(progress.downloadedBytes / 1e6)),
        total: String(Math.ceil(progress.totalBytes / 1e6)),
      });
  return (
    <div className="update-progress" role="status">
      <span>{size ? `${label} ${size}` : label}</span>
      <progress max={100} value={percent ?? undefined} aria-label={t("Update progress")} />
    </div>
  );
}

/** Percent of the bytes these browser downloads have received. */
function downloadPercent(downloads: RuntimeDownload[]): number {
  const total = downloads.reduce((sum, download) => sum + download.totalBytes, 0);
  const received = downloads.reduce((sum, download) => sum + download.receivedBytes, 0);
  return Math.floor(received * 100 / total);
}

/** The browser downloads that opening this profile waits for. */
function profileDownloads(profile: UiProfile, downloads: RuntimeDownload[]): RuntimeDownload[] {
  const runtime = profile.engine === "firefox" ? "firefox" : profile.chromiumRuntime ?? "cloakbrowser";
  return downloads.filter((download) => download.runtime === runtime);
}

function RuntimeDownloadProgressView({ downloads }: { downloads: RuntimeDownload[] }) {
  const { t } = useTranslation();
  const percent = downloadPercent(downloads);
  return (
    <div className="update-progress" role="status">
      <span>{t("Downloading browser… {percent}%", { percent: String(percent) })}</span>
      <progress max={100} value={percent} aria-label={t("Browser download progress")} />
    </div>
  );
}

async function readDesktopCloudCredentials(): Promise<{
  refreshToken?: string;
  deviceCredential?: string;
  queueKey?: string;
} | null> {
  const invoke = desktopInvoke();
  if (!invoke) return null;
  const [refreshToken, deviceCredential, queueKey] = await Promise.all([
    invoke("credential_get", { key: "refresh_token" }),
    invoke("credential_get", { key: "device_credential" }),
    invoke("credential_get", { key: "queue_encryption_key" }),
  ]);
  return {
    ...(typeof refreshToken === "string" && refreshToken ? { refreshToken } : {}),
    ...(typeof deviceCredential === "string" && deviceCredential ? { deviceCredential } : {}),
    ...(typeof queueKey === "string" && queueKey ? { queueKey } : {}),
  };
}

async function storeDesktopCloudCredentials(
  refreshToken: string,
  deviceCredential: string,
  createdQueueKey?: string,
): Promise<boolean> {
  const invoke = desktopInvoke();
  if (!invoke) return false;
  if (createdQueueKey) {
    await invoke("credential_set", { key: "queue_encryption_key", secret: createdQueueKey });
  }
  await invoke("credential_set", { key: "device_credential", secret: deviceCredential });
  await invoke("credential_set", { key: "refresh_token", secret: refreshToken });
  return true;
}

const BLANK_FORM = {
  name: "", engine: "chromium" as "chromium" | "firefox", chromiumRuntime: "" as "" | "aliasmode", group: "", platform: "", proxyType: "http", host: "", port: "", user: "", pass: "",
  screen: "", platformOs: "", customNo: "", username: "", password: "", email: "", emailPassword: "", twofa: "",
  timezone: "", locale: "", cores: "", blockMedia: "", notes: "",
};

const BLANK_COOKIE_FORM = { name: "", value: "", domain: "", path: "/" };

async function readClipboardText(): Promise<string> {
  if (!navigator.clipboard?.readText) {
    throw new Error("Clipboard read is unavailable here. Paste into the box instead (Ctrl+V / Cmd+V).");
  }
  try {
    return await navigator.clipboard.readText();
  } catch {
    throw new Error("Clipboard permission denied. Allow clipboard access or paste into the box (Ctrl+V / Cmd+V).");
  }
}

function normalizeProxyFallback(value: string | undefined): ParsedProxyType {
  if (value === "socks5") return "socks5";
  if (value === "https") return "https";
  return "http";
}

function proxyAutofillSummary(
  parsed: ParsedProxyInput,
  t: (source: string, values?: Record<string, string | number>) => string,
): string {
  const type = proxyTypeLabel(parsed.type);
  const fields = parsed.user ? (parsed.pass ? "host, port, user, pass" : "host, port, user") : "host, port";
  return parsed.explicitType
    ? t("{type} detected · {fields} filled", { type, fields })
    : t("{type} · {fields} filled", { type, fields });
}

type ProxyCheckUiState = {
  checking: boolean;
  result: ProxyCheckResult | null;
  error: "invalid" | "unavailable" | null;
};

const EMPTY_PROXY_CHECK: ProxyCheckUiState = { checking: false, result: null, error: null };

function proxyFailureMessage(t: (s: string) => string, reason: ProxyCheckResult["reason"]): string {
  if (reason === "authentication_failed") return t("Proxy authentication failed.");
  if (reason === "timeout") return t("Proxy connection timed out.");
  if (reason === "dns_failed") return t("Proxy host could not be resolved.");
  if (reason === "unreachable") return t("Proxy server is unreachable.");
  if (reason === "proxy_bypassed") return t("Traffic did not use this proxy.");
  return t("Proxy connection failed.");
}

type ProxyTypeHintState = Extract<ProxyPreflight, { ok: false }>;

/** Shown when Save stops on a proxy that did not connect; offers the other type when that one works. */
function ProxyTypeHint({ hint, busy, onUseType, onSaveAnyway }: {
  hint: ProxyTypeHintState;
  busy: boolean;
  onUseType: (type: ProxyKind, result: ProxyCheckResult) => void;
  onSaveAnyway: () => void;
}) {
  const { t } = useTranslation();
  // Save is at the foot of a long dialog: bring the reason into view.
  const box = useRef<HTMLDivElement>(null);
  // A block body: scrollIntoView returns a promise in current Chromium, and React would call it as the cleanup.
  useEffect(() => { void box.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [hint]);
  const other = hint.alternative && proxyTypeLabel(hint.alternative.type);
  return (
    <div ref={box} className="modal-err proxy-type-hint" role="alert">
      <Icon name="alert" className="sm" />
      <span>
        <strong>{other ? t("Proxy did not connect as {type}.", { type: proxyTypeLabel(hint.type) }) : proxyFailureMessage(t, hint.result.reason)}</strong>{" "}
        {other ? t("It works as {other}.", { other }) : t("Check the proxy details.")}
      </span>
      <span className="proxy-type-actions">
        {hint.alternative && (
          <button type="button" className="btn sm primary" disabled={busy} onClick={() => onUseType(hint.alternative!.type, hint.alternative!.result)}>
            {t("Use {type}", { type: other! })}
          </button>
        )}
        <button type="button" className="btn sm" disabled={busy} onClick={onSaveAnyway}>{t("Save anyway")}</button>
      </span>
    </div>
  );
}

function ProxyCheckFeedback({ hasProxy, state, hinted }: { hasProxy: boolean; state: ProxyCheckUiState; hinted: boolean }) {
  const { t } = useTranslation();
  if (!hasProxy) return <ProxyProviderOffer placement="profile-dialog" />;
  if (state.error) {
    const invalid = state.error === "invalid";
    return (
      <>
        <div className={`proxy-check-result ${invalid ? "failed" : "unavailable"}`} role="status">
          <Icon name={invalid ? "alert" : "activity"} className="sm" />
          <span>{invalid
            ? t("Proxy details are invalid. Check them and try again.")
            : t("Proxy check is unavailable. Try again later.")}</span>
        </div>
        {invalid
          ? <ProxyProviderOffer placement="profile-dialog-check-failed" replacement />
          : <ProxyProviderOffer placement="profile-dialog" />}
      </>
    );
  }
  const result = state.result;
  // A profile that already has a proxy keeps the offer, so it also shows in Edit profile.
  if (!result) return <ProxyProviderOffer placement="profile-dialog" />;
  const location = [result.city, result.region, result.country].filter(Boolean).join(", ");
  const exit = [result.ip ? `Exit IP: ${result.ip}` : "", location].filter(Boolean).join(" · ");
  if (result.status === "working") {
    return (
      <>
        <div className="proxy-check-result working" role="status">
          <Icon name="check" className="sm" />
          <span><strong>{t("Proxy is working.")}</strong>{exit && <> {exit}.</>}{result.rotating && <> {t("Rotating exit IPs detected.")}</>}</span>
        </div>
        <ProxyProviderOffer placement="profile-dialog" />
      </>
    );
  }
  if (result.status === "unstable") {
    return (
      <>
        <div className="proxy-check-result unstable" role="status">
          <Icon name="warning" className="sm" />
          <span><strong>{t("Proxy checks were mixed.")}</strong> {t("{successes} of {attempts} succeeded.", { successes: result.successes, attempts: result.attempts })}</span>
        </div>
        <ProxyProviderOffer placement="profile-dialog-check-failed" replacement />
      </>
    );
  }
  if (result.status === "failed") {
    return (
      <>
        {!hinted && (
          <div className="proxy-check-result failed" role="status">
            <Icon name="alert" className="sm" />
            <span>{proxyFailureMessage(t, result.reason)}</span>
          </div>
        )}
        <ProxyProviderOffer placement="profile-dialog-check-failed" replacement />
      </>
    );
  }
  return (
    <>
      <div className="proxy-check-result unavailable" role="status">
        <Icon name="activity" className="sm" />
        <span>{t("Proxy check is unavailable. Try again later.")}</span>
      </div>
      <ProxyProviderOffer placement="profile-dialog" />
    </>
  );
}

function App() {
  const { t, language, setLanguage } = useTranslation();
  const confirm = useConfirm();
  const [profiles, setProfiles] = useState<UiProfile[]>([]);
  const [registeredGroups, setRegisteredGroups] = useState<string[]>([]);
  const [localFolders, setLocalFolders] = useState<FolderInfo[]>([]);
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(readCollapsedFolders);
  const [folderQuery, setFolderQuery] = useState("");
  const [helpMenu, setHelpMenu] = useState<{ left: number; bottom: number } | null>(null);
  const [sharedOnly, setSharedOnly] = useState(false);
  const [folderMenu, setFolderMenu] = useState<string | null>(null);
  const [folderMenuPosition, setFolderMenuPosition] = useState({ left: 0, top: 0 });
  const [rowMenu, setRowMenu] = useState<{ id: string; left: number; top?: number; bottom?: number } | null>(null);
  const [newFolderParent, setNewFolderParent] = useState<string | null>(null);
  const [movingFolder, setMovingFolder] = useState<string | null>(null);
  const [folderParent, setFolderParent] = useState("");
  const [folderMoveBusy, setFolderMoveBusy] = useState(false);
  const [folderMoveErr, setFolderMoveErr] = useState<string | null>(null);
  const [accessTarget, setAccessTarget] = useState<{ kind: "folder" | "profile"; id: string; name: string; folder: string } | null>(null);
  const [appMode, setAppMode] = useState<AppModeConfig | null>(null);
  const [modeBusy, setModeBusy] = useState(false);
  const [modeErr, setModeErr] = useState<string | null>(null);
  const [restartRequired, setRestartRequired] = useState(false);
  // "profiles" is the roster; "settings" replaces it in the same content area
  // rather than opening a dialog — Settings outgrew a modal. New profile and
  // Edit stay dialogs: short forms, and a page felt like too much ceremony.
  const [view, setView] = useState<"profiles" | "scripts" | "settings" | "extensions" | "proxies" | "trash" | "services" | "agent">("profiles");
  const [scriptRunOpen, setScriptRunOpen] = useState(false);
  const [scriptRunProfiles, setScriptRunProfiles] = useState<UiProfile[]>([]);
  const [showCreate, setShowCreate] = useState(false);
  const [createProxyOpen, setCreateProxyOpen] = useState(false);
  /** Saved proxies that no profile uses, for the New profile form, and the one the form took. */
  const [savedProxies, setSavedProxies] = useState<SavedProxyView[]>([]);
  const [pickedSavedProxy, setPickedSavedProxy] = useState("");
  const [editCredsOpen, setEditCredsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("general");
  const [remoteMcp, setRemoteMcp] = useState<RemoteMcpSettings>({ state: "idle" });
  const [remoteMcpTokenVisible, setRemoteMcpTokenVisible] = useState(false);
  const [remoteMcpCopied, setRemoteMcpCopied] = useState<"url" | "token" | null>(null);
  const [cloudEvents, setCloudEvents] = useState<CloudDiagnosticEvent[]>([]);
  const [cloudEventsBusy, setCloudEventsBusy] = useState(false);
  const [cloudEventsErr, setCloudEventsErr] = useState<string | null>(null);
  const [pendingMode, setPendingMode] = useState<"local" | "cloud" | null>(null);
  const [cloudAuth, setCloudAuth] = useState<CloudAuthState | null>(null);
  const [savedSessionPhase, setSavedSessionPhase] = useState<SavedSessionPhase>("restoring");
  const [scheduledRefreshPending, setScheduledRefreshPending] = useState(false);
  const [authView, setAuthView] = useState<"signin" | "signup" | "verify">("signin");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [authErr, setAuthErr] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [confirmationEmail, setConfirmationEmail] = useState("");
  const [authCode, setAuthCode] = useState("");
  const [localPrompt, setLocalPrompt] = useState(false);
  const [invitationCode, setInvitationCode] = useState("");
  const [team, setTeam] = useState<CloudTeamState | null>(null);
  const [teamBusy, setTeamBusy] = useState(false);
  const [teamErr, setTeamErr] = useState<string | null>(null);
  const [healthSources, setHealthSources] = useState<HealthSource[]>([]);
  const [appVersion, setAppVersion] = useState("");
  const [desktopUpdate, setDesktopUpdate] = useState<DesktopUpdateStatus | null>(null);
  const [desktopUpdateResult, setDesktopUpdateResult] = useState<DesktopUpdateResult | null>(null);
  const [desktopUpdateResultDismissed, setDesktopUpdateResultDismissed] = useState(false);
  const [desktopUpdateChecking, setDesktopUpdateChecking] = useState(false);
  const [desktopUpdateInstalling, setDesktopUpdateInstalling] = useState(false);
  const [desktopUpdateProgress, setDesktopUpdateProgress] = useState<DesktopUpdateProgress | null>(null);
  const [desktopUpdateErr, setDesktopUpdateErr] = useState<string | null>(null);
  const [closeToTray, setCloseToTray] = useState<"ask" | "tray" | "quit" | null>(null);
  const [logDir, setLogDir] = useState<string | undefined>(undefined);
  const [diskSpace, setDiskSpace] = useState<DiskSpace | null>(null);
  const [diskWarningDismissed, setDiskWarningDismissed] = useState(false);
  const [storageInfo, setStorageInfo] = useState<StorageInfo | null>(null);
  const [storageWarningDismissed, setStorageWarningDismissed] = useState(false);
  const [storageDataInput, setStorageDataInput] = useState("");
  const [storageRuntimesInput, setStorageRuntimesInput] = useState("");
  const [storageSeparateRuntimes, setStorageSeparateRuntimes] = useState(false);
  const [storageKeepBackup, setStorageKeepBackup] = useState(true);
  const [storageDataValidation, setStorageDataValidation] = useState<StorageValidationResult | null>(null);
  const [storageRuntimesValidation, setStorageRuntimesValidation] = useState<StorageValidationResult | null>(null);
  const [storageValidating, setStorageValidating] = useState(false);
  const [storageBusy, setStorageBusy] = useState(false);
  const [storageResetting, setStorageResetting] = useState(false);
  const [storageErr, setStorageErr] = useState<string | null>(null);
  const [storageNotice, setStorageNotice] = useState<string | null>(null);
  const [logView, setLogView] = useState<{ file: string; content: string } | null>(null);
  const [logErr, setLogErr] = useState<string | null>(null);
  const [diag, setDiag] = useState<DiagnoseReport | null>(null);
  const [showDiag, setShowDiag] = useState(false);
  const [q, setQ] = useState("");
  const [group, setGroup] = useState("all");
  const [profilePage, setProfilePage] = useState(0);
  const [pageSize, setPageSize] = useState(readPageSize);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "no", dir: 1 });
  const [hiddenCols, setHiddenCols] = useState<Set<ColumnKey>>(readHiddenColumns);
  const [colsOpen, setColsOpen] = useState(false);
  const [nodesOpen, setNodesOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [groupsOpen, setGroupsOpen] = useState(true);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(readSidebarCollapsed);
  const [railForced, setRailForced] = useState(readRailForced);
  const [tableScrolled, setTableScrolled] = useState(false);
  const [theme, setTheme] = useState<ThemeChoice>(readTheme);
  /** What each row is doing now. A close that starts during an open replaces it, so only the newest action ends the state. */
  const [busy, setBusy] = useState<Record<string, RowAction>>({});
  const rowActions = useRef(new Map<string, RowAction>());
  const beginRow = (id: string, kind: RowAction["kind"]): RowAction => {
    const action = { kind };
    rowActions.current.set(id, action);
    setBusy((b) => ({ ...b, [id]: action }));
    return action;
  };
  const endRow = (id: string, action: RowAction) => {
    if (rowActions.current.get(id) !== action) return;
    rowActions.current.delete(id);
    setBusy((b) => { const n = { ...b }; delete n[id]; return n; });
  };
  const [runtimeDownloads, setRuntimeDownloads] = useState<RuntimeDownload[]>([]);
  // Two error slots so an auto-refresh can't silently wipe why an action failed:
  // actionErr is sticky (Open/Close/move/import), connErr tracks load() only.
  const [actionErr, setActionErr] = useState<string | null>(null);
  const [connErr, setConnErr] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null); // transient success banner
  const [loaded, setLoaded] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [deleting, setDeleting] = useState(false);
  const deleteInFlight = useRef(false);
  const rosterLoader = useRef(serialLoader(() => loadRoster()));
  // Active profile export: null when idle, otherwise how far the server-side
  // collection has progressed ({completed: total} = file being built).
  const [exportProgress, setExportProgress] = useState<ExportProgress | null>(null);
  const [moveTarget, setMoveTarget] = useState("");
  const [newMode, setNewMode] = useState(false);
  const [newGroup, setNewGroup] = useState("");
  const [dragging, setDragging] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createErr, setCreateErr] = useState<string | null>(null);
  const [form, setForm] = useState(BLANK_FORM);
  const [presets, setPresets] = useState<FingerprintPreset[]>([]);
  const [bulkPreset, setBulkPreset] = useState("");
  useEffect(() => { fetchFingerprintPresets().then(setPresets).catch(() => { /* an older server has no presets */ }); }, []);
  const [createProxyCheck, setCreateProxyCheck] = useState<ProxyCheckUiState>(EMPTY_PROXY_CHECK);
  const [createProxyHint, setCreateProxyHint] = useState<ProxyTypeHintState | null>(null);
  const createProxyCheckGeneration = useRef(0);
  const [cookieTargets, setCookieTargets] = useState<UiProfile[] | null>(null);
  const [cookieForm, setCookieForm] = useState(BLANK_COOKIE_FORM);
  const [cookieText, setCookieText] = useState("");
  const [cookieErr, setCookieErr] = useState<string | null>(null);
  const [cookieSaving, setCookieSaving] = useState(false);
  const [pendingView, setPendingView] = useState<{ profile: UiProfile; cookies: Array<{ domain: string; name: string }> | null; error: string | null; busy: boolean } | null>(null);
  const [proxyPaste, setProxyPaste] = useState("");
  const [proxyPasteOk, setProxyPasteOk] = useState<string | null>(null);
  const [proxyPasteErr, setProxyPasteErr] = useState<string | null>(null);
  // Edit modal + bulk export/update + group rename
  const [editId, setEditId] = useState<string | null>(null);
  const [editExpectedVersion, setEditExpectedVersion] = useState<number | null>(null);
  const [editForm, setEditForm] = useState<Record<string, string>>({});
  const [editInitialFingerprint, setEditInitialFingerprint] = useState<Record<string, string>>({});
  const [editInitialProxy, setEditInitialProxy] = useState({ proxy: "", proxyType: "http" });
  const [editProxyFields, setEditProxyFields] = useState({ host: "", port: "", user: "", pass: "" });
  const [editProxyPaste, setEditProxyPaste] = useState("");
  const [editProxyPasteOk, setEditProxyPasteOk] = useState<string | null>(null);
  const [editProxyPasteErr, setEditProxyPasteErr] = useState<string | null>(null);
  const [outreachOfferDismissed, setOutreachOfferDismissed] = useState(() => {
    try { return localStorage.getItem("aliasmode.offers.xreacherDismissed") === "1"; } catch { return false; }
  });
  const [editProxyCheck, setEditProxyCheck] = useState<ProxyCheckUiState>(EMPTY_PROXY_CHECK);
  const [editProxyHint, setEditProxyHint] = useState<ProxyTypeHintState | null>(null);
  const editProxyCheckGeneration = useRef(0);
  const [editErr, setEditErr] = useState<string | null>(null);
  const [editSaving, setEditSaving] = useState(false);
  const [editLoading, setEditLoading] = useState(false);
  // Cloud profile open on this device: edits land in the local cache and sync
  // to Cloud with the running session — no expectedVersion handshake.
  const [editLive, setEditLive] = useState(false);
  // Null until the profile detail loads, so a failed load never names a browser.
  const [editEngine, setEditEngine] = useState<"chromium" | "firefox" | null>(null);
  const [editChromiumRuntime, setEditChromiumRuntime] = useState("");
  const [editHardware, setEditHardware] = useState<{ gpu?: string; cores?: number } | undefined>();
  const [timezoneBusy, setTimezoneBusy] = useState(false);
  const editFetchId = useRef<string | null>(null);
  const [editMobile, setEditMobile] = useState<NonNullable<EditProfile["desktopConversion"]> | null>(null);
  const [editTotp, setEditTotp] = useState<{ code: string; secs: number } | null>(null);
  const [twoFaFlash, setTwoFaFlash] = useState<{ id: string; code: string } | null>(null);
  const [editExts, setEditExts] = useState<string[]>([]);
  const [editInitialExts, setEditInitialExts] = useState<string[]>([]);
  // Local extension registry + Extensions page
  const [extensions, setExtensions] = useState<Extension[]>([]);
  const [groupExtensionDefaults, setGroupExtensionDefaultsState] = useState<GroupExtensionDefaults[]>([]);
  const [groupDefaultName, setGroupDefaultName] = useState("");
  const [groupDefaultExts, setGroupDefaultExts] = useState<string[]>([]);
  const [groupDefaultBusy, setGroupDefaultBusy] = useState(false);
  const [extSource, setExtSource] = useState("");
  const [extInstallBusy, setExtInstallBusy] = useState(false);
  const [extBusy, setExtBusy] = useState(false);
  const [extErr, setExtErr] = useState<string | null>(null);
  const extFileRef = useRef<HTMLInputElement>(null);
  const [sync, setSync] = useState<SyncState | null>(null);
  const [syncOpen, setSyncOpen] = useState(false);
  const syncing = !!sync;
  useEffect(() => {
    let live = true;
    const read = () => void fetchSync().then((value) => { if (live) setSync(value); }, () => {});
    read();
    const timer = syncing ? setInterval(read, 2000) : undefined;
    return () => { live = false; clearInterval(timer); };
  }, [syncing]);
  const [bulkExt, setBulkExt] = useState(""); // extension chosen for bulk assign
  // Update-from-file modal (export → edit → re-upload, matched by id)
  const [showUpdate, setShowUpdate] = useState(false);
  const [updateFile, setUpdateFile] = useState<File | null>(null);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [updateErr, setUpdateErr] = useState<string | null>(null);
  const [updateResult, setUpdateResult] = useState<string | null>(null);
  const [updateOver, setUpdateOver] = useState(false);
  const updateFileRef = useRef<HTMLInputElement>(null);
  const [exportOpen, setExportOpen] = useState(false); // open state of the selection bar's "More" menu (it holds the exports)
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameVal, setRenameVal] = useState("");
  const [addingGroup, setAddingGroup] = useState(false);
  const [sidebarGroupName, setSidebarGroupName] = useState("");
  // Bulk add accounts from provider files or pasted AdsPower text.
  const [showBulk, setShowBulk] = useState(false);
  const [bulkFiles, setBulkFiles] = useState<File[]>([]);
  const [bulkText, setBulkText] = useState("");
  const [bulkGroup, setBulkGroup] = useState("");
  const [bulkPlatform, setBulkPlatform] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkErr, setBulkErr] = useState<string | null>(null);
  const [bulkOver, setBulkOver] = useState(false);
  // One source at a time: two full-height inputs stacked made it ambiguous which
  // one the Import button would actually read.
  const [bulkSource, setBulkSource] = useState<"file" | "paste">("file");
  // After an import, offer proxies for the profiles that have none, until dismissed.
  const [showImportOffer, setShowImportOffer] = useState(false);
  const bulkFileRef = useRef<HTMLInputElement>(null);
  // Batch create profiles from a pasted clipboard list of proxies.
  const [showBatchProxies, setShowBatchProxies] = useState(false);
  const [batchProxyText, setBatchProxyText] = useState("");
  const [batchProxyDefaultType, setBatchProxyDefaultType] = useState<ProxyKind>("http");
  const [batchProxyPrefix, setBatchProxyPrefix] = useState("Profile");
  const [batchProxyGroup, setBatchProxyGroup] = useState("");
  const [batchProxyEngine, setBatchProxyEngine] = useState<"chromium" | "firefox">("chromium");
  const [batchProxyDeduplicate, setBatchProxyDeduplicate] = useState(false);
  const [batchProxyBusy, setBatchProxyBusy] = useState(false);
  const [batchProxyProgress, setBatchProxyProgress] = useState<{ completed: number; total: number } | null>(null);
  const [batchProxyErr, setBatchProxyErr] = useState<string | null>(null);
  const [batchProxyNotice, setBatchProxyNotice] = useState<string | null>(null);
  const authGeneration = useRef(0);
  const remoteMcpInFlight = useRef<Promise<void> | null>(null);
  const remoteMcpAccountExit = useRef(false);
  const publishedRuntimeReadiness = useRef<string | null>(null);
  const [runtimeReadinessAttempt, setRuntimeReadinessAttempt] = useState(0);
  const restoreInFlight = useRef(false);
  const savedSessionRestoreEnabled = useRef(true);
  const desktopUpdateCheckStarted = useRef(false);
  const isCloudMode = appMode?.mode === "cloud";
  // Profiles that need a proxy. Local mode only: a Cloud profile shows no
  // proxy until its encrypted payload is fetched, so the count would be wrong.
  const profilesWithoutProxy = isCloudMode ? 0 : profiles.filter((p) => !p.proxy?.trim()).length;
  const workspaceReady = appMode?.mode === "local" || (isCloudMode && cloudWorkspaceReady(cloudAuth));
  const canEditCloud = !isCloudMode || cloudAuth?.workspace?.role === "owner" || cloudAuth?.workspace?.role === "admin" ||
    team?.folders.some((folder) => folder.permission === "edit" && !folder.archivedAt) === true;
  const canManageCloudFolders = cloudAuth?.workspace?.role === "owner" || cloudAuth?.workspace?.role === "admin";
  // In-app wallet and proxy store, when this AliasMode Cloud has it. Otherwise
  // the offers stay links to NobleProxy.
  const cloudStore = useCloudStore(isCloudMode && workspaceReady && !restartRequired, `${cloudAuth?.user?.id ?? ""}:${cloudAuth?.workspace?.id ?? ""}`);
  const storeSnapshot = cloudStore.state?.available === true ? cloudStore.state : null;
  // Store placement events go to Cloud only while the in-app store is available (never in Local mode).
  // Cloud's proxyStoreMode "link" keeps the wallet (AI credits, renewals, owned proxies) but sells proxies on NobleProxy's page.
  const storeSells = !!storeSnapshot && storeSnapshot.wallet.proxyStoreMode !== "link";
  useStoreEvents(storeSells);
  // Support AliasMode: the supporter record in Cloud mode, the panel's placement while it is open, and the prompt card.
  const support = useSupportStatus(isCloudMode && workspaceReady && !restartRequired, `${cloudAuth?.user?.id ?? ""}:${cloudAuth?.workspace?.id ?? ""}`);
  const supporter = supporterOf(support.state);
  const [supportSource, setSupportSource] = useState<SupportSource | null>(null);
  const supportPrompt = useSupportPrompt({ eligible: isCloudMode && support.state?.available === true, supporter: isActiveSupporter(supporter) });
  // The invitation to the Telegram group, once the workspace is on screen.
  const telegram = telegramGroup(language);
  const telegramPrompt = useTelegramPrompt(!!appMode && workspaceReady && !restartRequired && loaded, telegram.key);
  const openCountedProfile = async (id: string) => {
    const result = await openProfile(id);
    if (result?.ok !== false) supportPrompt.note({ kind: "open" });
    return result;
  };
  // Each way into the store records its placement; the Buy tab view, Pay and the purchase carry it.
  const [storeEntry, setStoreEntry] = useState<{ src: ProxySrc; key: number }>({ src: "direct", key: 0 });
  const enterStore = useCallback((src: ProxySrc) => {
    trackStoreEvent("entry_click", src);
    setStoreEntry((current) => ({ src, key: current.key + 1 }));
  }, []);
  // Offers open the shop on the Proxies page: the quantity is preselected and the shop scrolls into view.
  const [storeRequest, setStoreRequest] = useState({ quantity: 0, key: 0 });
  // "Ask agent" on the profile list opens the agent panel with these profiles in the composer.
  const [agentDraft, setAgentDraft] = useState<{ text: string; key: number; send?: boolean }>({ text: "", key: 0 });
  const askAgent = (picked: UiProfile[]) => {
    setAgentDraft((current) => ({ text: `Profiles: ${picked.map((profile) => `${profile.name} (${profile.id})`).join(", ")}\n\n`, key: current.key + 1 }));
  };
  const sendToAgent = (text: string, send = true) => setAgentDraft((current) => ({ text, key: current.key + 1, send }));
  const openStore = useCallback((quantity: number, src: ProxySrc) => {
    enterStore(src);
    setStoreRequest((current) => ({ quantity, key: current.key + 1 }));
    setView("proxies");
    void cloudStore.reload();
  }, [cloudStore.reload, enterStore]);

  // Proxies that failed their last check: a number on the Proxies item and a mark on the profile rows.
  const [proxyHealth, setProxyHealth] = useState<ProxyHealth["profiles"]>({});
  const [savedProxyCount, setSavedProxyCount] = useState(0);
  const [proxyMarks, setProxyMarks] = useState<Pick<ProxyHealth, "marks" | "marked">>({ marks: {}, marked: {} });
  const [proxyRefresh, setProxyRefresh] = useState(0);
  const [proxyAsk, setProxyAsk] = useState<{ filter: ProxyFilter; key: number }>({ filter: "all", key: 0 });
  const proxyToolsReady = !!appMode && !appMode.legacyRemote && workspaceReady && !restartRequired && loaded;
  const proxyAccount = `${appMode?.mode}:${cloudAuth?.user?.id ?? ""}:${cloudAuth?.workspace?.id ?? ""}`;
  const loadProxyHealth = useCallback(async () => {
    try {
      const response = await fetch("/ui/api/proxy-health");
      const body = response.ok ? await response.json() as ProxyHealth : null;
      if (body?.ok) {
        setProxyHealth(body.profiles ?? {}); setSavedProxyCount(body.saved ?? 0);
        setProxyMarks({ marks: body.marks ?? {}, marked: body.marked ?? {} });
      }
    } catch { /* the marks keep their last state */ }
  }, []);
  useEffect(() => {
    if (proxyToolsReady) void loadProxyHealth();
    else { setProxyHealth({}); setSavedProxyCount(0); setProxyMarks({ marks: {}, marked: {} }); }
  }, [proxyToolsReady, proxyAccount, loadProxyHealth]);
  // An open looks up the proxy's exit, so the marks are read again when the running browsers change.
  const runningProfiles = profiles.filter((profile) => profile.running).map((profile) => profile.id).join();
  useEffect(() => { if (proxyToolsReady) void loadProxyHealth(); }, [runningProfiles]);
  const changeIp = async (profile: UiProfile, proxyId: string) => {
    setActionErr(null);
    flash(t("Changing the IP of {name}…", { name: profile.name }));
    try {
      const { text, problems } = newExitText(await changeProxyIp(proxyId, { ids: [profile.id], pool: [] }, t), t);
      if (problems) setActionErr(text);
      else flash(text);
    } catch (error) {
      // Only the fixed client messages reach the page.
      setActionErr(error instanceof ProxyToolsError ? error.message : t("The change-IP link could not be opened. Check the link and your connection."));
    } finally {
      void loadProxyHealth();
      setProxyRefresh((key) => key + 1);
    }
  };
  const dismissCountry = async (proxyId: string) => {
    try {
      if (!(await proxyRequest("dismiss-country", { proxyId })).ok) throw new Error();
      await loadProxyHealth();
    } catch { setActionErr(t("The warning could not be dismissed. Try again.")); }
  };
  useProxyAutoCheck(proxyToolsReady, proxyAccount, () => { void loadProxyHealth(); setProxyRefresh((key) => key + 1); });
  const proxyProblems = useMemo(() => proxyProblemCount(profiles, proxyHealth), [profiles, proxyHealth]);
  const showProxyProblems = () => { setProxyAsk((current) => ({ filter: "problem", key: current.key + 1 })); setView("proxies"); };

  // The app resolves "system" itself and stamps the result on <html>, so the
  // stylesheet carries exactly one dark palette instead of a duplicated media query.
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      document.documentElement.dataset.theme =
        theme === "system" ? (media.matches ? "dark" : "light") : theme;
    };
    apply();
    // Only follow the OS while the operator has actually asked us to.
    if (theme !== "system") return;
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [theme]);

  useEffect(() => {
    const media = window.matchMedia(RAIL_MEDIA);
    const apply = () => setRailForced(media.matches);
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, []);

  // "/" jumps to the profile search, as in most desktop tools. Typing in a field or an open dialog keeps the key.
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey || !searchRef.current) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest("input, textarea, select, [contenteditable]") || document.querySelector(".modal-backdrop")) return;
      event.preventDefault();
      searchRef.current.focus();
      searchRef.current.select();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // Escape closes whatever dialog is open, topmost first — standard desktop
  // behavior the mouse-only close buttons don't cover.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (accessTarget) { setAccessTarget(null); return; }
      if (movingFolder) { if (!folderMoveBusy) setMovingFolder(null); return; }
      if (pendingMode) { if (!modeBusy) setPendingMode(null); return; }
      if (logView || logErr) { setLogView(null); setLogErr(null); return; }
      if (showUpdate) { setShowUpdate(false); return; }
      if (showBatchProxies) { if (!batchProxyBusy) closeBatchProxies(); return; }
      if (showBulk) { closeBulk(); return; }
      if (pendingView) { if (!pendingView.busy) setPendingView(null); return; }
      if (cookieTargets) { if (!cookieSaving) closeCookie(); return; }
      if (editId) { closeEdit(); return; }
      if (showCreate) closeCreate();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  const reloadGroupExtensionDefaults = async () => {
    try {
      setGroupExtensionDefaultsState(await fetchGroupExtensionDefaults());
    } catch (error) {
      setExtErr(error instanceof Error ? error.message : String(error));
    }
  };

  // One roster request at a time: on a slow link a large roster takes longer
  // than the poll interval, and stacked requests share the bandwidth until
  // every one of them fails.
  const { load: reloadRoster, poll: pollRoster } = rosterLoader.current;
  // A change can give a profile another proxy, so its marks are read again with the list.
  const load = async () => {
    await reloadRoster();
    void loadProxyHealth();
  };

  const loadRoster = async () => {
    try {
      const roster = await fetchProfiles();
      setProfiles(roster.profiles);
      setRegisteredGroups(roster.groups);
      setLocalFolders(roster.folders ?? []);
      setHealthSources(roster.healthSources);
      setConnErr(null); // manages connectivity only; never clears an action error
    } catch (e) {
      setConnErr(String(e));
    } finally {
      setLoaded(true);
    }
  };

  const loadCloudEvents = async () => {
    if (!isCloudMode) {
      setCloudEvents([]);
      setCloudEventsErr(null);
      return;
    }
    setCloudEventsBusy(true);
    setCloudEventsErr(null);
    try {
      setCloudEvents((await fetchCloudEvents()).slice().reverse());
    } catch {
      setCloudEventsErr("Recent diagnostics could not be loaded.");
    } finally {
      setCloudEventsBusy(false);
    }
  };

  const loadTeam = async () => {
    if (!isCloudMode) return;
    setTeamBusy(true);
    setTeamErr(null);
    try { setTeam(await fetchCloudTeam()); }
    catch (error) { setTeamErr(error instanceof Error ? error.message : String(error)); }
    finally { setTeamBusy(false); }
  };

  const checkDesktopUpdate = async (manual: boolean) => {
    const invoke = desktopInvoke();
    if (!invoke) {
      if (manual) setDesktopUpdateErr("Updates are available only in the desktop app.");
      return;
    }
    setDesktopUpdateChecking(true);
    if (manual) setDesktopUpdateErr(null);
    try {
      setDesktopUpdate(parseDesktopUpdateStatus(await invoke("check_for_updates")));
    } catch (error) {
      if (manual) setDesktopUpdateErr(error instanceof Error ? error.message : String(error));
    } finally {
      setDesktopUpdateChecking(false);
    }
  };

  const installDesktopUpdate = async () => {
    const invoke = desktopInvoke();
    if (!invoke || desktopUpdate?.state !== "available") return;
    const onProgress = new Channel<unknown>();
    onProgress.onmessage = (value) => {
      try {
        const message = parseDesktopUpdateMessage(value);
        if (message.phase === "ready") {
          setDesktopUpdate((status) => status?.state === "available"
            ? { ...status, version: message.version, highlights: message.highlights }
            : status);
        } else {
          setDesktopUpdateProgress(message);
        }
      } catch { /* Ignore malformed native progress without interrupting the update. */ }
    };
    setDesktopUpdateInstalling(true);
    setDesktopUpdateProgress({ phase: "preparing" });
    setDesktopUpdateErr(null);
    try {
      await invoke("update_now", { onProgress });
    } catch (error) {
      setDesktopUpdateErr(error instanceof Error ? error.message : String(error));
      setDesktopUpdateProgress(null);
      setDesktopUpdateInstalling(false);
    }
  };

  const provisionRemoteMcp = async (): Promise<RemoteMcpSettings> => {
    const created = await createCloudConnector();
    if (
      created.state !== "active" ||
      typeof created.connectorId !== "string" || !created.connectorId ||
      typeof created.deviceId !== "string" || !created.deviceId ||
      typeof created.url !== "string" || !created.url ||
      typeof created.token !== "string" || !created.token
    ) {
      throw new Error("AliasMode Cloud returned invalid Remote MCP settings.");
    }
    try {
      await storeDesktopRemoteMcpCredential({
        version: 1,
        state: "active",
        connectorId: created.connectorId,
        deviceId: created.deviceId,
        token: created.token,
      });
    } catch {
      await revokeCloudConnector(created.connectorId).catch(() => undefined);
      throw new Error("The Remote MCP access key could not be stored securely.");
    }
    return {
      state: "active",
      connectorId: created.connectorId,
      deviceId: created.deviceId,
      url: created.url,
      token: created.token,
    };
  };

  const runRemoteMcpTask = (work: () => Promise<void>): Promise<void> => {
    if (remoteMcpAccountExit.current) return Promise.resolve();
    if (remoteMcpInFlight.current) return remoteMcpInFlight.current;
    const task = work().finally(() => {
      if (remoteMcpInFlight.current === task) remoteMcpInFlight.current = null;
    });
    remoteMcpInFlight.current = task;
    return task;
  };

  const loadRemoteMcp = (): Promise<void> => runRemoteMcpTask(async () => {
    if (!isCloudMode || !cloudWorkspaceReady(cloudAuth)) {
      setRemoteMcp({ state: "idle" });
      return;
    }
    setRemoteMcpTokenVisible(false);
    setRemoteMcpCopied(null);
    setRemoteMcp({ state: "loading" });
    try {
      const stored = await readDesktopRemoteMcpCredential();
      if (stored === undefined) {
        throw new Error("Remote MCP settings are available in the desktop app.");
      }
      if (stored?.state === "disabled") {
        setRemoteMcp({ state: "disabled" });
        return;
      }
      if (stored?.state === "active") {
        const status = await fetchCloudConnector(stored.connectorId);
        if (status.state === "active" && status.url) {
          setRemoteMcp({
            state: "active",
            connectorId: stored.connectorId,
            deviceId: stored.deviceId,
            url: status.url,
            token: stored.token,
          });
          return;
        }
      }
      setRemoteMcp(await provisionRemoteMcp());
    } catch (error) {
      setRemoteMcp({ state: "error", error: error instanceof Error ? error.message : String(error) });
    }
  });

  const enableRemoteMcp = (): Promise<void> => runRemoteMcpTask(async () => {
    setRemoteMcp({ state: "loading" });
    setRemoteMcpTokenVisible(false);
    try {
      setRemoteMcp(await provisionRemoteMcp());
    } catch (error) {
      setRemoteMcp({ state: "error", error: error instanceof Error ? error.message : String(error) });
    }
  });

  const disableRemoteMcp = async () => {
    if (remoteMcp.state !== "active" || !remoteMcp.connectorId) return;
    if (!await confirm({
      title: t("Disable Remote MCP"),
      message: t("Disable this Remote MCP connection? Connected clients will stop working."),
      confirmLabel: t("Disable"),
      danger: true,
    })) return;
    await runRemoteMcpTask(async () => {
      setRemoteMcp({ state: "loading" });
      setRemoteMcpTokenVisible(false);
      try {
        await revokeCloudConnector(remoteMcp.connectorId!);
        await storeDesktopRemoteMcpCredential({ version: 1, state: "disabled" });
        setRemoteMcp({ state: "disabled" });
      } catch (error) {
        setRemoteMcp({ state: "error", error: error instanceof Error ? error.message : String(error) });
      }
    });
  };

  const regenerateRemoteMcp = async () => {
    if (remoteMcp.state !== "active" || !remoteMcp.connectorId) return;
    if (!await confirm({
      title: t("New access key"),
      message: t("Generate a new Remote MCP access key? Existing clients will disconnect."),
      confirmLabel: t("Generate key"),
      danger: true,
    })) return;
    await runRemoteMcpTask(async () => {
      setRemoteMcp({ state: "loading" });
      setRemoteMcpTokenVisible(false);
      try {
        await revokeCloudConnector(remoteMcp.connectorId!);
        await storeDesktopRemoteMcpCredential({ version: 1, state: "disabled" });
        setRemoteMcp(await provisionRemoteMcp());
      } catch (error) {
        setRemoteMcp({ state: "error", error: error instanceof Error ? error.message : String(error) });
      }
    });
  };

  const copyRemoteMcp = async (kind: "url" | "token", value: string) => {
    try {
      await copyPlainText(value);
      setRemoteMcpCopied(kind);
      window.setTimeout(() => setRemoteMcpCopied((current) => current === kind ? null : current), 1200);
    } catch {
      setRemoteMcp((current) => ({ ...current, error: "Remote MCP connection details could not be copied." }));
    }
  };

  const prepareRemoteMcpForAccountExit = async (bestEffort = false) => {
    remoteMcpAccountExit.current = true;
    try {
      if (remoteMcpInFlight.current) await remoteMcpInFlight.current;
      const connector = await readDesktopRemoteMcpCredential();
      if (connector?.state === "active") {
        await revokeCloudConnector(connector.connectorId);
        await storeDesktopRemoteMcpCredential({ version: 1, state: "disabled" });
        setRemoteMcp({ state: "disabled" });
        setRemoteMcpTokenVisible(false);
      }
    } catch (error) {
      if (!bestEffort) throw error;
    }
  };

  const openAccountSettings = (tab: SettingsTab = "general") => {
    setModeErr(null);
    setSettingsTab(tab);
    setView("settings");
    setRemoteMcpTokenVisible(false);
    void loadRemoteMcp();
    void loadCloudEvents();
    void loadTeam();
  };

  /** Leaving Settings must never keep a revealed Remote MCP key on screen. */
  const closeAccountSettings = () => {
    setRemoteMcpTokenVisible(false);
    setRemoteMcpCopied(null);
    setView("profiles");
  };

  const chooseMode = async (mode: "local" | "cloud"): Promise<boolean> => {
    setModeBusy(true);
    setModeErr(null);
    try {
      const result = await selectAppMode(mode);
      setAppMode(result.config);
      const needsRestart = result.restartRequired === true;
      setRestartRequired(needsRestart);
      const invoke = desktopInvoke();
      if (needsRestart && invoke) await invoke("restart_after_mode_change");
      return true;
    } catch (error) {
      setModeErr(error instanceof Error ? error.message : String(error));
      return false;
    } finally {
      setModeBusy(false);
    }
  };

  const requestModeSwitch = (mode: "local" | "cloud") => {
    setModeErr(null);
    setPendingMode(mode);
  };

  const confirmModeSwitch = async () => {
    if (!pendingMode) return;
    if (await chooseMode(pendingMode)) {
      setPendingMode(null);
      closeAccountSettings();
    }
  };

  const restoreSavedSession = async (startup: boolean) => {
    if (!savedSessionRestoreEnabled.current || restoreInFlight.current) return;
    restoreInFlight.current = true;
    const generation = authGeneration.current;
    if (startup) {
      setSavedSessionPhase("restoring");
      setAuthBusy(true);
    }
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const stored = await readDesktopCloudCredentials();
          if (generation !== authGeneration.current || !savedSessionRestoreEnabled.current) return;
          if (!stored?.refreshToken || !stored.deviceCredential || !stored.queueKey) {
            setCloudAuth({ authenticated: false });
            setSavedSessionPhase("manual-signin");
            setScheduledRefreshPending(false);
            setAuthErr(null);
            return;
          }
          const result = await restoreCloudSession(
            stored.refreshToken,
            stored.deviceCredential,
            stored.queueKey,
            startup,
          );
          if (generation !== authGeneration.current || !savedSessionRestoreEnabled.current) return;
          if (typeof result.refreshToken !== "string" || !result.refreshToken) {
            throw new Error("Cloud did not return a refresh token");
          }
          await storeDesktopCloudCredentials(result.refreshToken, stored.deviceCredential);
          if (generation !== authGeneration.current || !savedSessionRestoreEnabled.current) return;
          setCloudAuth({
            authenticated: true,
            expiresAt: result.expiresAt,
            user: result.user,
            workspace: result.workspace,
            legal: result.legal,
          });
          setSavedSessionPhase("manual-signin");
          setScheduledRefreshPending(false);
          setAuthErr(null);
          return;
        } catch (error) {
          if (generation !== authGeneration.current || !savedSessionRestoreEnabled.current) return;
          if (error instanceof CloudSessionRestoreError && !error.retryable) {
            await deleteDesktopRemoteMcpCredential().catch(() => undefined);
            setRemoteMcp({ state: "idle" });
            setRemoteMcpTokenVisible(false);
            setCloudAuth({ authenticated: false });
            setSavedSessionPhase("manual-signin");
            setScheduledRefreshPending(false);
            setAuthErr(error.message);
            return;
          }
          if (attempt === 0) continue;
          const message = error instanceof CloudSessionRestoreError
            ? error.message
            : "Saved Cloud session could not be restored. Try again when the connection is available.";
          setAuthErr(message);
          if (startup) setSavedSessionPhase("retryable-failure");
          else setScheduledRefreshPending(true);
        }
      }
    } finally {
      restoreInFlight.current = false;
      if (startup && generation === authGeneration.current) setAuthBusy(false);
    }
  };

  const signInInstead = async () => {
    savedSessionRestoreEnabled.current = false;
    const generation = ++authGeneration.current;
    setAuthBusy(true);
    setAuthErr(null);
    try {
      await prepareRemoteMcpForAccountExit(true);
      await forgetCloudSession();
      await deleteDesktopRemoteMcpCredential().catch(() => undefined);
      setRemoteMcp({ state: "idle" });
      if (generation !== authGeneration.current) return;
      setCloudAuth({ authenticated: false });
      setSavedSessionPhase("manual-signin");
      setScheduledRefreshPending(false);
      setProfiles([]);
      setHealthSources([]);
      setSelected(new Set());
      setTeam(null);
      setCloudEvents([]);
      setAuthPassword("");
      setAuthNotice(null);
    } catch (error) {
      if (generation === authGeneration.current) {
        savedSessionRestoreEnabled.current = true;
        setAuthErr(error instanceof Error ? error.message : String(error));
      }
    } finally {
      remoteMcpAccountExit.current = false;
      if (generation === authGeneration.current) setAuthBusy(false);
    }
  };

  const submitCloudAuth = async () => {
    const generation = authGeneration.current;
    setAuthBusy(true);
    setAuthErr(null);
    setAuthNotice(null);
    try {
      if (authView === "signup") {
        const result = await signUpCloud(authEmail, authPassword);
        if (result.verificationRequired) {
          setConfirmationEmail(authEmail);
          setAuthCode("");
          setAuthView("verify");
        } else {
          setAuthNotice(t("Account created. You can sign in now."));
          setAuthView("signin");
        }
      } else {
        if (authView === "verify") {
          await verifyCloudSignUp(confirmationEmail, authCode);
          // The code works once: if the sign-in below fails, the user retries from the sign-in form.
          setAuthView("signin");
        }
        const stored = await readDesktopCloudCredentials();
        const result = await signInCloud(authEmail, authPassword, stored?.queueKey);
        if (generation !== authGeneration.current) return;
        if (typeof result.refreshToken !== "string" || !result.refreshToken) {
          throw new Error("Cloud did not return a refresh token");
        }
        if (typeof result.deviceCredential !== "string" || !result.deviceCredential) {
          throw new Error("Cloud did not return a device credential");
        }
        if (
          !stored?.queueKey &&
          result.queueKeyPersisted !== true &&
          (typeof result.queueKey !== "string" || !result.queueKey)
        ) {
          throw new Error("Cloud did not initialize encrypted pending sync");
        }
        const persisted = await storeDesktopCloudCredentials(
          result.refreshToken,
          result.deviceCredential,
          typeof result.queueKey === "string" ? result.queueKey : undefined,
        );
        if (generation !== authGeneration.current) return;
        savedSessionRestoreEnabled.current = true;
        setCloudAuth({
          authenticated: true,
          expiresAt: result.expiresAt,
          user: result.user,
          workspace: result.workspace,
          legal: result.legal,
        });
        setSavedSessionPhase("manual-signin");
        setScheduledRefreshPending(false);
        setAuthPassword("");
        if (!persisted) setAuthNotice(t("Signed in for this run; desktop credential storage is unavailable."));
      }
    } catch (error) {
      if (generation !== authGeneration.current) return;
      if (error instanceof CloudAuthError && error.code === "email_not_confirmed") {
        // An account that was never confirmed signs in through the code screen.
        setConfirmationEmail(authEmail);
        setAuthCode("");
        setAuthView("verify");
        setAuthNotice(t("Confirm your email first. Enter the code from the email, or send a new code."));
      } else if (error instanceof CloudAuthError && error.code === "otp_invalid") {
        setAuthErr(t("The code is wrong or has expired. Check the newest email, or send a new code."));
      } else {
        setAuthErr(error instanceof Error ? error.message : String(error));
      }
    } finally {
      if (generation === authGeneration.current) setAuthBusy(false);
    }
  };

  const signOut = async () => {
    setAuthBusy(true);
    setAuthErr(null);
    try {
      await prepareRemoteMcpForAccountExit();
      await signOutCloud();
      await deleteDesktopRemoteMcpCredential().catch(() => undefined);
      setRemoteMcp({ state: "idle" });
      authGeneration.current++;
      setCloudAuth({ authenticated: false });
      setSavedSessionPhase("manual-signin");
      setScheduledRefreshPending(false);
      setProfiles([]);
      setHealthSources([]);
      setSelected(new Set());
      setTeam(null);
      setCloudEvents([]);
      setAuthPassword("");
      setAuthNotice(null);
      closeAccountSettings();
    } catch (error) {
      setAuthErr(error instanceof Error ? error.message : String(error));
    } finally {
      remoteMcpAccountExit.current = false;
      setAuthBusy(false);
    }
  };

  const resendConfirmation = async () => {
    setAuthBusy(true);
    setAuthErr(null);
    try {
      await resendCloudSignUp(confirmationEmail);
      setAuthCode("");
      setAuthNotice(t("We sent a new email to {email}.", { email: confirmationEmail }));
    } catch (error) {
      setAuthErr(error instanceof Error ? error.message : String(error));
    } finally {
      setAuthBusy(false);
    }
  };

  const forgotPassword = async () => {
    const email = authEmail.trim();
    setAuthErr(null);
    setAuthNotice(null);
    if (!email) {
      setAuthErr(t("Enter your email, then select Forgot password."));
      return;
    }
    setAuthBusy(true);
    try {
      await requestCloudPasswordReset(email);
      setAuthNotice(t("If {email} has an account, a password reset link is on its way. Check spam too.", { email }));
    } catch (error) {
      setAuthErr(error instanceof Error ? error.message : String(error));
    } finally {
      setAuthBusy(false);
    }
  };

  const acceptInvitation = async () => {
    setAuthBusy(true);
    setAuthErr(null);
    try {
      await acceptCloudInvitation(invitationCode);
      setInvitationCode("");
      setAuthNotice("Invitation accepted.");
      setCloudAuth(await fetchCloudAuth());
      await Promise.all([load(), loadTeam()]);
    } catch (error) {
      setAuthErr(error instanceof Error ? error.message : String(error));
    } finally {
      setAuthBusy(false);
    }
  };

  const acceptCurrentLegal = async () => {
    setAuthBusy(true);
    setAuthErr(null);
    try {
      const result = await acceptCloudLegal();
      setCloudAuth((state) => state ? { ...state, legal: result.legal } : state);
    } catch (error) {
      setAuthErr(error instanceof Error ? error.message : String(error));
    } finally {
      setAuthBusy(false);
    }
  };

  useEffect(() => {
    const invoke = desktopInvoke();
    if (!invoke) return;
    void invoke("get_close_to_tray")
      .then((value) => setCloseToTray(value === true ? "tray" : value === false ? "quit" : "ask"))
      .catch(() => {});
  }, [view, settingsTab]);

  const loadStorageInfo = useCallback(async () => {
    try {
      const info = await fetchStorageInfo();
      setStorageInfo(info);
      if (info.customRuntimesDir) setStorageSeparateRuntimes(true);
    } catch {
      // Storage info is optional in tests or legacy setups without a state root.
    }
  }, []);

  useEffect(() => {
    void loadStorageInfo();
  }, [loadStorageInfo]);

  useEffect(() => {
    if (view === "settings" && settingsTab === "general") {
      void loadStorageInfo();
    }
  }, [view, settingsTab, loadStorageInfo]);

  useEffect(() => {
    const trimmed = storageDataInput.trim();
    if (!trimmed) {
      setStorageDataValidation(null);
      return;
    }
    let cancelled = false;
    setStorageValidating(true);
    const timer = window.setTimeout(() => {
      void validateStoragePath(trimmed, "data")
        .then((result) => {
          if (!cancelled) setStorageDataValidation(result);
        })
        .catch((error) => {
          if (!cancelled) {
            setStorageDataValidation({
              ok: false,
              normalizedPath: trimmed,
              error: error instanceof Error ? error.message : String(error),
              warnings: [],
              freeBytes: null,
            });
          }
        })
        .finally(() => {
          if (!cancelled) setStorageValidating(false);
        });
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [storageDataInput]);

  useEffect(() => {
    const trimmed = storageSeparateRuntimes ? storageRuntimesInput.trim() : "";
    if (!trimmed) {
      setStorageRuntimesValidation(null);
      return;
    }
    let cancelled = false;
    setStorageValidating(true);
    const timer = window.setTimeout(() => {
      void validateStoragePath(trimmed, "runtimes")
        .then((result) => {
          if (!cancelled) setStorageRuntimesValidation(result);
        })
        .catch((error) => {
          if (!cancelled) {
            setStorageRuntimesValidation({
              ok: false,
              normalizedPath: trimmed,
              error: error instanceof Error ? error.message : String(error),
              warnings: [],
              freeBytes: null,
            });
          }
        })
        .finally(() => {
          if (!cancelled) setStorageValidating(false);
        });
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [storageRuntimesInput, storageSeparateRuntimes]);

  const formatStorageBytes = (bytes: number): string => {
    if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
    if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
    if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${bytes} B`;
  };

  const browseStorageFolder = async (kind: "data" | "runtimes") => {
    const invoke = desktopInvoke();
    if (!invoke) return;
    setStorageErr(null);
    try {
      const current = kind === "data"
        ? (storageDataInput.trim() || storageInfo?.activeDataDir)
        : (storageRuntimesInput.trim() || storageInfo?.activeRuntimesDir);
      const picked = await invoke("pick_storage_directory", {
        initialDir: current || null,
        title: kind === "data" ? t("Choose data folder") : t("Choose browser runtimes folder"),
      });
      if (typeof picked === "string" && picked.trim()) {
        if (kind === "data") setStorageDataInput(picked);
        else setStorageRuntimesInput(picked);
      }
    } catch (error) {
      setStorageErr(error instanceof Error ? error.message : String(error));
    }
  };

  const applyStorageMigration = async () => {
    const nextDataDir = storageDataInput.trim() || undefined;
    const nextRuntimesDir = storageSeparateRuntimes && storageRuntimesInput.trim()
      ? storageRuntimesInput.trim()
      : undefined;
    if (!nextDataDir && !nextRuntimesDir) return;
    setStorageBusy(true);
    setStorageErr(null);
    setStorageNotice(null);
    try {
      const result = await migrateStorage({
        ...(nextDataDir ? { dataDir: nextDataDir } : {}),
        ...(nextRuntimesDir ? { runtimesDir: nextRuntimesDir } : {}),
        keepBackup: storageKeepBackup,
      });
      setStorageInfo(result.storage);
      setStorageDataInput("");
      setStorageRuntimesInput("");
      setStorageDataValidation(null);
      setStorageRuntimesValidation(null);
      setRestartRequired(true);
      setStorageNotice(t("Storage location updated. Restart AliasMode to use the new folder."));
      const invoke = desktopInvoke();
      if (invoke) {
        await invoke("restart_after_mode_change");
      }
    } catch (error) {
      setStorageErr(error instanceof Error ? error.message : String(error));
    } finally {
      setStorageBusy(false);
    }
  };

  const handleResetStorage = async () => {
    const ok = await confirm({
      title: t("Reset to default"),
      message: t("Reset storage location to default? AliasMode will switch back to the default folder on restart. Your custom folder will remain on disk."),
      confirmLabel: t("Reset to default"),
    });
    if (!ok) return;
    setStorageResetting(true);
    setStorageErr(null);
    setStorageNotice(null);
    try {
      const result = await resetStorage({ kind: "all" });
      setStorageInfo(result.storage);
      setStorageDataInput("");
      setStorageRuntimesInput("");
      setStorageSeparateRuntimes(false);
      setStorageDataValidation(null);
      setStorageRuntimesValidation(null);
      setRestartRequired(true);
      setStorageNotice(t("Storage location reset to default. Restart AliasMode to apply."));
      const invoke = desktopInvoke();
      if (invoke) {
        await invoke("restart_after_mode_change");
      }
    } catch (error) {
      setStorageErr(error instanceof Error ? error.message : String(error));
    } finally {
      setStorageResetting(false);
    }
  };

  const changeCloseToTray = async (choice: "ask" | "tray" | "quit") => {
    const previous = closeToTray;
    setCloseToTray(choice);
    try {
      await desktopInvoke()?.("set_close_to_tray", { value: choice === "ask" ? null : choice === "tray" });
    } catch {
      setCloseToTray(previous);
    }
  };

  useEffect(() => {
    const invoke = desktopInvoke();
    if (!invoke) return;
    let active = true;
    void invoke("last_update_result")
      .then((value) => {
        if (!active) return;
        const result = parseDesktopUpdateResult(value);
        setDesktopUpdateResult(result);
        // A successful update shows at the first start of its version only (a cookie outlives restarts).
        setDesktopUpdateResultDismissed(updateSuccessAlreadyShown(result, readPref(UPDATE_SUCCESS_SHOWN_KEY)));
        if (result?.state === "succeeded") writePref(UPDATE_SUCCESS_SHOWN_KEY, result.version);
      })
      .catch((error) => {
        if (active) setDesktopUpdateErr(error instanceof Error ? error.message : String(error));
      });
    return () => { active = false; };
  }, []);

  // A newly installed version is a success moment for the support prompt card, once the supporter record is known.
  const supportLoaded = support.state !== null;
  useEffect(() => {
    if (supportLoaded && desktopUpdateResult?.state === "succeeded") supportPrompt.note({ kind: "update", version: desktopUpdateResult.version });
  }, [supportLoaded, desktopUpdateResult]);

  useEffect(() => {
    fetchAppMode().then((config) => {
      setAppMode(config);
      setRestartRequired(config.restartRequired === true);
    }).catch((error) => {
      setConnErr(String(error));
      setLoaded(true);
    });
  }, []);

  useEffect(() => {
    if (restartRequired) return;
    const readiness = appMode?.mode === "local"
      ? "local"
      : appMode?.mode === "cloud" && cloudAuth !== null
        ? cloudAuth.authenticated ? "cloud_authenticated" : "sign_in_required"
        : null;
    const invoke = desktopInvoke();
    if (!readiness || !invoke || publishedRuntimeReadiness.current === readiness) return;
    let active = true;
    let retry: number | undefined;
    publishedRuntimeReadiness.current = readiness;
    void invoke("agent_runtime_ready", { readiness }).catch(() => {
      if (!active || publishedRuntimeReadiness.current !== readiness) return;
      publishedRuntimeReadiness.current = null;
      retry = window.setTimeout(() => {
        if (active) setRuntimeReadinessAttempt((attempt) => attempt + 1);
      }, 500);
    });
    return () => {
      active = false;
      if (retry !== undefined) window.clearTimeout(retry);
    };
  }, [appMode?.mode, cloudAuth?.authenticated, restartRequired, runtimeReadinessAttempt]);

  useEffect(() => {
    if (!appMode || restartRequired || desktopUpdateCheckStarted.current) return;
    desktopUpdateCheckStarted.current = true;
    void checkDesktopUpdate(false);
  }, [appMode?.mode, restartRequired]);

  useEffect(() => {
    if (appMode?.mode !== "cloud" || restartRequired) return;
    let active = true;
    const generation = authGeneration.current;
    setSavedSessionPhase("restoring");
    const restore = async () => {
      try {
        const state = await fetchCloudAuth();
        if (cloudSessionContextReady(state)) {
          if (active && generation === authGeneration.current) {
            setCloudAuth(state);
            setSavedSessionPhase("manual-signin");
            setAuthErr(null);
          }
          return;
        }
      } catch {
        // A saved session can still recover when the first status probe fails.
      }
      if (active && generation === authGeneration.current) await restoreSavedSession(true);
    };
    void restore();
    return () => { active = false; };
  }, [appMode?.mode, restartRequired]);

  useEffect(() => {
    if (
      appMode?.mode !== "cloud" ||
      restartRequired ||
      !cloudAuth?.authenticated ||
      !cloudAuth.expiresAt
    ) return;
    const delay = Math.max(1_000, cloudAuth.expiresAt - Date.now() - 60_000);
    const timer = window.setTimeout(() => { void restoreSavedSession(false); }, delay);
    return () => window.clearTimeout(timer);
  }, [appMode?.mode, restartRequired, cloudAuth?.authenticated, cloudAuth?.expiresAt]);

  useEffect(() => {
    if (appMode?.mode !== "cloud" || restartRequired) return;
    const retryWhenOnline = () => {
      if (savedSessionPhase === "retryable-failure") void restoreSavedSession(true);
      else if (scheduledRefreshPending) void restoreSavedSession(false);
    };
    window.addEventListener("online", retryWhenOnline);
    return () => window.removeEventListener("online", retryWhenOnline);
  }, [appMode?.mode, restartRequired, savedSessionPhase, scheduledRefreshPending]);

  useEffect(() => {
    if (!isCloudMode || !workspaceReady || restartRequired) return;
    void loadTeam();
  }, [isCloudMode, restartRequired, workspaceReady]);

  useEffect(() => {
    if (view !== "settings" || !isCloudMode || !workspaceReady || restartRequired) return;
    void loadRemoteMcp();
  }, [view, isCloudMode, restartRequired, workspaceReady]);

  useEffect(() => {
    if (!appMode || !workspaceReady || restartRequired) return;
    load();
    fetchHealth().then((health) => { setAppVersion(health.version); setLogDir(health.logDir); }).catch(() => {});
    // The extension registry is local to this computer in both modes; Cloud
    // profiles carry assignments and load the matching uploads at launch.
    fetchExtensions().then(setExtensions).catch(() => {});
    if (appMode.mode === "local") {
      fetchDiagnose().then(setDiag).catch(() => {});
    }
  }, [appMode?.mode, restartRequired, workspaceReady]);

  useEffect(() => {
    if (view !== "extensions" || !appMode || !workspaceReady || restartRequired) return;
    void reloadGroupExtensionDefaults();
    void reloadExtensions();
  }, [view, appMode?.mode, restartRequired, workspaceReady]);

  useEffect(() => {
    const editable = groupExtensionDefaults.filter((item) => item.permission === "edit");
    if (!editable.some((item) => item.name === groupDefaultName)) {
      setGroupDefaultName(editable[0]?.name ?? "");
    }
  }, [groupExtensionDefaults, groupDefaultName]);

  useEffect(() => {
    setGroupDefaultExts(
      groupExtensionDefaults.find((item) => item.name === groupDefaultName)?.extensions ?? [],
    );
  }, [groupExtensionDefaults, groupDefaultName]);

  const rowsMoving = Object.values(busy).some((action) => action.kind !== "working");
  useEffect(() => {
    if (!appMode || !workspaceReady || restartRequired) return;
    // Faster while a profile opens or closes, so its row shows the new state at once.
    const t = setInterval(pollRoster, rowsMoving ? 1000 : REFRESH_MS);
    return () => clearInterval(t);
  }, [appMode?.mode, restartRequired, workspaceReady, rowsMoving]);

  // Both browsers delete saved site data when the profiles drive is almost full.
  useEffect(() => {
    let live = true;
    const check = () => void fetchDiskSpace().then((next) => { if (live) setDiskSpace(next); }).catch(() => {});
    check();
    const timer = setInterval(check, 60_000);
    return () => { live = false; clearInterval(timer); };
  }, []);

  // Browser runtime downloads: read once when the profile count changes (a new profile
  // starts its download), then every second while one runs or a row is busy opening.
  const anyBusy = Object.values(busy).some(Boolean);
  useEffect(() => {
    let live = true;
    let timer: number | undefined;
    const poll = () => {
      void fetchRuntimeDownloads().then((next) => {
        if (!live) return;
        setRuntimeDownloads(next);
        if (next.length > 0 || anyBusy) timer = window.setTimeout(poll, 1000);
      }).catch(() => {
        // A missed check must not freeze the label while a row still opens.
        if (live && anyBusy) timer = window.setTimeout(poll, 1000);
      });
    };
    poll();
    return () => { live = false; window.clearTimeout(timer); };
  }, [anyBusy, profiles.length]);

  // Live 2FA code in the Edit modal: fetch the current TOTP, count it down
  // locally, and refetch when the window rolls over.
  useEffect(() => {
    if (!editId || isCloudMode) { setEditTotp(null); return; }
    let alive = true;
    const tick = async () => {
      try {
        const r = await fetchTotp(editId);
        if (alive) setEditTotp(r.code ? { code: r.code, secs: r.secondsRemaining ?? 30 } : null);
      } catch { if (alive) setEditTotp(null); }
    };
    tick();
    const timer = setInterval(() => {
      setEditTotp((t) => {
        if (!t) return t;
        if (t.secs <= 1) { tick(); return t; }
        return { ...t, secs: t.secs - 1 };
      });
    }, 1000);
    return () => { alive = false; clearInterval(timer); };
  }, [editId, isCloudMode]);

  const folders = useMemo<FolderInfo[]>(() => {
    if (isCloudMode) return team?.folders.filter((folder) => !folder.archivedAt) ?? [];
    const metadata = new Map(localFolders.map((folder) => [folder.name, folder]));
    return [...new Set([...registeredGroups, ...profiles.map((profile) => profile.group).filter(Boolean)])]
      .map((name) => metadata.get(name) ?? { name });
  }, [isCloudMode, team?.folders, localFolders, registeredGroups, profiles]);
  const tree = useMemo(() => folderTree(folders), [folders]);
  const folderSearch = folderQuery.trim().toLowerCase();
  const visibleTree = useMemo(() => {
    if (!folderSearch) return tree.filter((folder) => !folder.ancestors.some((name) => collapsedFolders.has(name)));
    const keep = new Set<string>();
    for (const folder of tree) {
      if (`${folder.label ?? ""}\n${folder.name}`.toLowerCase().includes(folderSearch)) {
        keep.add(folder.name);
        folder.ancestors.forEach((name) => keep.add(name));
      }
    }
    return tree.filter((folder) => keep.has(folder.name));
  }, [tree, collapsedFolders, folderSearch]);
  useEffect(() => {
    if (folders.length === 0) return;
    const names = new Set(folders.map((folder) => folder.name));
    const kept = [...collapsedFolders].filter((name) => names.has(name));
    if (kept.length !== collapsedFolders.size) { setCollapsedFolders(new Set(kept)); return; }
    try { localStorage.setItem(COLLAPSED_FOLDERS_KEY, JSON.stringify(kept)); } catch {}
  }, [folders, collapsedFolders]);
  const groups = useMemo(() => ["all", ...tree.map((folder) => folder.name)], [tree]);
  const selectedScope = useMemo(() => folderScope(folders, group), [folders, group]);
  const sharedProfiles = useMemo(() => isCloudMode
    ? profiles.filter((profile) => !folders.some((folder) => folder.name === profile.group)) : [], [isCloudMode, profiles, folders]);
  const breadcrumb = tree.find((folder) => folder.name === group);
  const selectFolder = (name: string) => { setSharedOnly(false); setGroup(name); setView("profiles"); };
  const folderLabel = (name: string) => folders.find((folder) => folder.name === name)?.label ?? name;

  /**
   * Every profile's visible "No.", resolved once against the unsorted roster so
   * sorting or paging can never renumber a row underneath the operator.
   */
  const numbering = useMemo(() => {
    const map = new Map<string, { value: string; custom: boolean }>();
    profiles.forEach((profile, index) => map.set(profile.id, displayNo(profile, index)));
    return map;
  }, [profiles]);

  const sortField = (p: UiProfile, key: SortKey): string | number => {
    switch (key) {
      // A Cloud profile this device has not stored yet has no number of its own; it waits at the end.
      case "no": return !p.customNo && isCloudMode && p.serial == null ? Infinity : Number(numbering.get(p.id)?.value ?? 0);
      case "name": return p.name.toLowerCase();
      case "group": return p.group.toLowerCase();
      case "platform": return p.platform.toLowerCase();
      case "proxy": return (p.proxy ?? "").toLowerCase();
      case "status": return p.running ? 0 : 1;
      default: return 0;
    }
  };

  const filtered = useMemo(() => {
    const matched = profiles.filter((p) => {
      if (sharedOnly ? !sharedProfiles.includes(p) : group !== "all" && !selectedScope.has(p.group)) return false;
      if (q) {
        const needle = q.toLowerCase();
        const no = numbering.get(p.id)?.value ?? "";
        if (
          !p.id.toLowerCase().includes(needle) &&
          !p.name.toLowerCase().includes(needle) &&
          !no.includes(needle) &&
          !(p.tags ?? []).some((tag) => tag.toLowerCase().includes(needle)) &&
          !(p.notes ?? "").toLowerCase().includes(needle)
        ) return false;
      }
      return true;
    });
    // Only the chosen column decides the order: opening or closing a browser never moves its row.
    return matched.sort((a, b) => {
      const left = sortField(a, sort.key);
      const right = sortField(b, sort.key);
      if (left < right) return -sort.dir;
      if (left > right) return sort.dir;
      return a.id.localeCompare(b.id);
    });
  }, [profiles, group, sharedOnly, sharedProfiles, selectedScope, q, sort, numbering]);

  const profilePageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const visibleProfilePage = Math.min(profilePage, profilePageCount - 1);
  const visibleProfiles = filtered.slice(visibleProfilePage * pageSize, (visibleProfilePage + 1) * pageSize);
  useEffect(() => setProfilePage(0), [q, group, sharedOnly, pageSize]);

  const editSerial = editId ? profiles.find((profile) => profile.id === editId)?.serial ?? null : null;
  const editRunning = editId ? profiles.find((profile) => profile.id === editId)?.running === true : false;
  const createHasProxy = !!(form.host.trim() || form.port.trim() || form.user.trim() || form.pass);
  const editHasProxy = !!(editForm.proxy ?? "").trim();
  const editProxyChanged = (editForm.proxy ?? "") !== editInitialProxy.proxy ||
    (editHasProxy && editForm.proxyType !== editInitialProxy.proxyType);

  const pastedRecordCount = bulkText.trim() ? countPastedRecords(bulkText) : null;
  const batchProxyParsed = useMemo(
    () => parseProxyList(batchProxyText, batchProxyDefaultType, { deduplicate: batchProxyDeduplicate }),
    [batchProxyText, batchProxyDefaultType, batchProxyDeduplicate],
  );

  const folderMenuRef = useDismiss<HTMLSpanElement>(folderMenu !== null, () => setFolderMenu(null));
  const helpRef = useDismiss<HTMLDivElement>(helpMenu !== null, () => setHelpMenu(null));
  const rowMenuRef = useDismiss<HTMLSpanElement>(rowMenu !== null, () => setRowMenu(null));
  const colsRef = useDismiss<HTMLDivElement>(colsOpen, () => setColsOpen(false));
  const nodesRef = useDismiss<HTMLDivElement>(nodesOpen, () => setNodesOpen(false));
  const exportRef = useDismiss<HTMLDivElement>(exportOpen, () => setExportOpen(false));

  const columnVisible = (key: ColumnKey) => key === "action" || !hiddenCols.has(key);
  const toggleColumn = (key: ColumnKey) =>
    setHiddenCols((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      writeSetting(HIDDEN_COLUMNS_KEY, JSON.stringify([...next, NOTES_COLUMN_KNOWN]));
      return next;
    });
  const applyPageSize = (size: number) => { setPageSize(size); writeSetting(PAGE_SIZE_KEY, String(size)); };
  const chooseTheme = (choice: ThemeChoice) => {
    setTheme(choice);
    writeSetting(THEME_KEY, choice);
    try { document.cookie = themeCookie(choice); } catch {}
  };
  const [servicesSettingErr, setServicesSettingErr] = useState("");
  const showServices = async (shown: boolean) => {
    setServicesSettingErr("");
    setAppMode((current) => current ? { ...current, servicesHidden: !shown } : current);
    try {
      await saveServicesHidden(!shown);
    } catch (error) {
      setAppMode((current) => current ? { ...current, servicesHidden: shown } : current);
      setServicesSettingErr(error instanceof Error ? error.message : String(error));
    }
  };
  const [localApi, setLocalApi] = useState<LocalApiKeySettings | null>(null);
  const [localApiKeyVisible, setLocalApiKeyVisible] = useState(false);
  const [localApiKeyCopied, setLocalApiKeyCopied] = useState(false);
  const [localApiErr, setLocalApiErr] = useState("");
  const updateLocalApi = async (change?: Parameters<typeof localApiKeySettings>[0]) => {
    setLocalApiErr("");
    setLocalApiKeyCopied(false);
    try {
      setLocalApi(await localApiKeySettings(change));
    } catch {
      setLocalApiErr(change ? "Could not save the Local API key setting" : "Could not load the Local API key setting");
    }
  };
  const copyLocalApiKey = async (key: string) => {
    setLocalApiErr("");
    try {
      await copyPlainText(key);
      setLocalApiKeyCopied(true);
    } catch {
      setLocalApiErr("Could not copy the key");
    }
  };
  // A revealed key is hidden again when the user leaves the tab.
  useEffect(() => {
    setLocalApiKeyVisible(false);
    if (view === "settings" && settingsTab === "developer") void updateLocalApi();
  }, [view, settingsTab]);
  const showIpCheck = async (shown: boolean) => {
    setServicesSettingErr("");
    setAppMode((current) => current ? { ...current, ipCheckOff: !shown } : current);
    try {
      await saveIpCheckOff(!shown);
    } catch (error) {
      setAppMode((current) => current ? { ...current, ipCheckOff: shown } : current);
      setServicesSettingErr(error instanceof Error ? error.message : String(error));
    }
  };
  const showNoProxyReminder = async (shown: boolean) => {
    setServicesSettingErr("");
    setAppMode((current) => current ? { ...current, noProxyReminderOff: !shown } : current);
    try {
      await saveNoProxyReminderOff(!shown);
    } catch (error) {
      setAppMode((current) => current ? { ...current, noProxyReminderOff: shown } : current);
      setServicesSettingErr(error instanceof Error ? error.message : String(error));
    }
  };
  const toggleSidebar = () =>
    setSidebarCollapsed((collapsed) => {
      writeSetting(SIDEBAR_KEY, collapsed ? "0" : "1");
      return !collapsed;
    });
  const toggleSort = (key: SortKey) =>
    setSort((current) => (current.key === key ? { key, dir: current.dir === 1 ? -1 : 1 } : { key, dir: 1 }));
  const refreshRoster = async () => {
    setRefreshing(true);
    try { await Promise.all([load(), isCloudMode ? loadTeam() : Promise.resolve()]); } finally { setRefreshing(false); }
  };
  useEffect(() => {
    if (profilePage !== visibleProfilePage) setProfilePage(visibleProfilePage);
  }, [profilePage, visibleProfilePage]);

  const runningCount = profiles.filter((p) => p.running).length;
  const selectedMobileCount = profiles.filter((p) => selected.has(p.id) && p.mobilePersona).length;
  const existingGroups = groups.slice(1); // drop the "all" pseudo-group
  const editableGroups = isCloudMode
    ? existingGroups.filter((name) => team?.folders.some((folder) => folder.name === name && folder.permission === "edit" && !folder.archivedAt))
    : existingGroups;
  const selectedEditable = [...selected].every((id) => profiles.find((profile) => profile.id === id)?.permission === "edit");
  // Bulk assignment offers the extensions of the browsers among the selected profiles.
  const selectedEngines = new Set([...selected].map((id) => profiles.find((profile) => profile.id === id)?.engine));
  const bulkExtensionChoices = extensions.filter((item) => selectedEngines.has(item.engine));
  const folderCounts = useMemo(() => {
    const counts = new Map<string, number>();
    const byName = new Map(tree.map((folder) => [folder.name, folder]));
    for (const profile of profiles) {
      for (const name of [profile.group, ...(byName.get(profile.group)?.ancestors ?? [])]) counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    return counts;
  }, [tree, profiles]);
  const countFor = (g: string) => folderCounts.get(g) ?? 0;
  const canEditGroup = (name: string) => !isCloudMode ||
    team?.folders.some((folder) => folder.name === name && folder.permission === "edit" && !folder.archivedAt) === true;
  const selectedMovable = !isCloudMode || [...selected].every((id) => canEditGroup(profiles.find((profile) => profile.id === id)?.group ?? ""));
  // Close only makes sense when at least one selected browser is open.
  const selectedRunning = profiles.some((profile) => profile.running && selected.has(profile.id));
  const selectedOpen = profiles.filter((profile) => profile.running && selected.has(profile.id));
  const syncMissed = sync?.followers.filter((item) => item.missed > 0) ?? [];
  const nameOf = (id: string) => profiles.find((profile) => profile.id === id)?.name || id;
  const editableDefaultGroups = groupExtensionDefaults.filter((item) => item.permission === "edit");
  const installedExtensionIds = new Set(extensions.map((item) => item.id));
  const storedGroupDefaultExts = groupExtensionDefaults.find((item) => item.name === groupDefaultName)?.extensions ?? [];
  const editExtensionChoices: Array<Extension & { missing: boolean }> = [
    ...extensions.filter((item) => item.engine === editEngine).map((item) => ({ ...item, missing: false })),
    ...[...new Set([...editInitialExts, ...editExts])]
      .filter((id) => !installedExtensionIds.has(id) && extensionEngine(id) === editEngine)
      .map((id) => ({ id, name: id, engine: extensionEngine(id), missing: true })),
  ];
  const groupDefaultExtensionChoices: Array<Extension & { missing: boolean }> = [
    ...extensions.map((item) => ({ ...item, missing: false })),
    ...[...new Set([...storedGroupDefaultExts, ...groupDefaultExts])]
      .filter((id) => !installedExtensionIds.has(id))
      .map((id) => ({ id, name: id, engine: extensionEngine(id), missing: true })),
  ];
  const groupDefaultProfileCount = profiles.filter((profile) => profile.group === groupDefaultName).length;

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const allVisibleSelected = visibleProfiles.length > 0 && visibleProfiles.every((p) => selected.has(p.id));
  const selectedFilteredCount = filtered.filter((p) => selected.has(p.id)).length;
  const selectedOutsideFilter = selected.size - selectedFilteredCount;
  const allFilteredSelected = filtered.length > 0 && selectedFilteredCount === filtered.length && selectedOutsideFilter === 0;
  const selectionScope = `${filtered.length.toLocaleString()} ${q ? t("matching profiles") : t("profiles")}${group === "all" ? "" : ` in “${group}”`}`;
  const selectAllFiltered = () => setSelected(new Set(filtered.map((p) => p.id)));
  const toggleAll = () =>
    setSelected((s) => {
      const n = new Set(s);
      if (allVisibleSelected) visibleProfiles.forEach((p) => n.delete(p.id));
      else visibleProfiles.forEach((p) => n.add(p.id));
      return n;
    });

  const moveSelected = async () => {
    const ids = [...selected];
    const group = newMode ? newGroup.trim() : moveTarget;
    if (ids.length === 0 || !group) return;
    setActionErr(null);
    try {
      if (isCloudMode && newMode) await cloudWorkspaceAction("create-folder", { name: group });
      const r = await moveProfiles(ids, group);
      if (r.ok === false) {
        setActionErr(r.error || "move failed");
        return;
      }
      setSelected(new Set());
      setNewMode(false);
      setNewGroup("");
      setMoveTarget("");
      await load();
    } catch (e) {
      setActionErr(String(e));
    }
  };

  const deleteSelected = async () => {
    const ids = [...selected];
    if (ids.length === 0 || deleteInFlight.current) return;
    if (!await confirm({
      title: appMode?.legacyRemote ? t("Delete profiles") : t("Move to Trash"),
      message: appMode?.legacyRemote
        ? `Delete ${ids.length} profile(s)? This removes them from the roster (and any saved session). This can't be undone.`
        : `Move all ${ids.length.toLocaleString()} selected profiles to Trash? This includes every selected page. You can restore them with their saved data.`,
      confirmLabel: appMode?.legacyRemote ? t("Delete") : t("Move to Trash"),
      danger: true,
    })) return;
    if (deleteInFlight.current) return;
    deleteInFlight.current = true;
    setDeleting(true);
    setActionErr(null);
    const generation = authGeneration.current;
    try {
      const r = await deleteProfiles(ids);
      if (generation !== authGeneration.current) return;
      if (r.ok === false) {
        setActionErr(r.error || "delete failed");
        return;
      }
      const problems = [
        r.locked?.length && `${r.locked.length} in use, not deleted`,
        r.failed?.length && `${r.failed.length} failed`,
      ].filter(Boolean);
      if (problems.length) setActionErr(`${problems.join("; ")}. These profiles remain selected.`);
      setSelected(new Set([...(r.locked ?? []), ...(r.failed ?? [])]));
      flash(`${r.deleted.toLocaleString()} profiles ${appMode?.legacyRemote ? "deleted" : "moved to Trash"}`);
      await load();
    } catch (e) {
      if (generation === authGeneration.current) setActionErr(String(e));
    } finally {
      deleteInFlight.current = false;
      setDeleting(false);
    }
  };

  /** A Cloud close whose final capture failed gets a translated notice instead of the server's English one. */
  const actionWarning = (r: any): string => r.captureFailed
    ? t("Browser closed, but its latest session could not be read. Cloud keeps the last saved copy, and this device saves the newer session to Cloud the next time you open the profile here.")
    : r.warning;
  const fingerprintPage = language.startsWith("ru") ? "ru" : language.startsWith("zh") ? "zh-cn" : "en";
  const act = async (id: string, fn: (id: string) => Promise<any>, kind: RowAction["kind"] = "working") => {
    setActionErr(null);
    const action = beginRow(id, kind);
    try {
      const r = await fn(id);
      await load(); // refresh first; load() no longer clears action errors
      if (r?.cancelled) return; // the user closed the profile while it was opening
      if (r && r.ok === false) setActionErr(r.error || "action failed");
      else if (r && r.warning) setActionErr(actionWarning(r));
    } catch (e) {
      await load().catch(() => {});
      setActionErr(String(e));
    } finally {
      endRow(id, action);
    }
  };

  // Opening a profile without a proxy asks first, until the user says "Don't show again".
  const [noProxyAsk, setNoProxyAsk] = useState<{ profiles: UiProfile[]; open: () => void } | null>(null);
  const openWithReminder = (picked: UiProfile[], open: () => void) => {
    const without = appMode?.noProxyReminderOff ? [] : picked.filter(opensWithoutProxy);
    if (without.length) setNoProxyAsk({ profiles: without, open });
    else open();
  };
  const closeNoProxyAsk = useCallback((never: boolean) => {
    setNoProxyAsk(null);
    if (never) void showNoProxyReminder(false);
  }, []);
  const addMissingProxy = (picked: UiProfile[]) => {
    if (picked.length === 1) { openEdit(picked[0]!.id); return; }
    setProxyAsk((current) => ({ filter: "missing", key: current.key + 1 }));
    setView("proxies");
  };

  /** The row's Open or Close button. It keeps one width in every state, so nothing beside it moves. */
  const openCloseButton = (p: UiProfile) => {
    const kind = busy[p.id]?.kind;
    if (kind === "closing") {
      return (
        <button className="btn sm verb" disabled><Icon name="power" className="sm" />{t("Closing…")}</button>
      );
    }
    if (p.running) {
      // Close works during an open too: it ends that open.
      return (
        <button className="btn sm verb solid-danger" aria-label={t("Close {name}", { name: p.name })} disabled={kind === "working"} onClick={() => act(p.id, closeProfile, "closing")}>
          <Icon name="power" className="sm" />{t("Close")}
        </button>
      );
    }
    if (kind === "opening") {
      // Before the browser shows, a click cancels the open. A browser download shows its progress.
      const waiting = profileDownloads(p, runtimeDownloads);
      const percent = waiting.length > 0 ? String(downloadPercent(waiting)) : null;
      return (
        <button
          className="btn sm verb tip"
          data-tip={percent ? `${t("Downloading browser… {percent}%", { percent })} ${t("Click to cancel")}` : t("Click to cancel")}
          aria-label={t("Cancel opening {profile}", { profile: p.name })}
          onClick={() => act(p.id, closeProfile, "closing")}
        ><Icon name={percent ? "import" : "close"} className="sm" />{percent ? `${percent}%` : t("Opening…")}</button>
      );
    }
    return (
      <button
        className="btn sm verb primary"
        aria-label={t("Open {name}", { name: p.name })}
        title={p.lockedBy ? t("Open — session writer: {name}; this browser will not save its session back", { name: p.lockedBy }) : undefined}
        disabled={kind === "working"}
        onClick={() => openWithReminder([p], () => void act(p.id, openCountedProfile, "opening"))}
      >
        <Icon name="play" className="sm" />{t("Open")}
      </button>
    );
  };

  /**
   * A session Cloud refused is kept encrypted here. Restoring writes it back as
   * the profile's current session, replacing the logins Cloud holds now.
   */
  const restoreSession = async (profile: UiProfile) => {
    const savedAt = profile.parkedSession
      ? new Date(profile.parkedSession.savedAt).toLocaleString()
      : "";
    if (!await confirm({
      title: t("Restore session"),
      message: `Restore the session saved on this device for ${profile.name} (${savedAt})?\n\n` +
        "Its cookies and logins replace the ones Cloud has for this profile. " +
        "Everything else keeps its current Cloud values.",
      confirmLabel: t("Restore session"),
      danger: true,
    })) return;
    void act(profile.id, restoreParkedSession);
  };

  const startNewIdentity = async (profile: UiProfile) => {
    if (!await confirm({
      title: t("New identity"),
      message: t("Start a new identity? This deletes this profile's cookies, logins, history, bookmarks, saved passwords and add-ons installed inside the browser, and gives it a new fingerprint. A Cloud profile is reset on every computer: other computers finish the reset when they next open it. Extensions assigned in AliasMode stay."),
      confirmLabel: t("Start new identity"),
      danger: true,
    })) return;
    void act(profile.id, newProfileIdentity);
  };

  const openCookie = (targets: UiProfile[]) => {
    setCookieTargets(targets);
    setCookieForm({ ...BLANK_COOKIE_FORM, domain: targets.length === 1 ? targets[0]!.platform : "" });
    setCookieText("");
    setCookieErr(null);
  };
  const closeCookie = () => {
    setCookieTargets(null);
    setCookieForm(BLANK_COOKIE_FORM);
    setCookieText("");
    setCookieErr(null);
  };
  const openPendingCookies = async (profile: UiProfile) => {
    setPendingView({ profile, cookies: null, error: null, busy: false });
    try {
      const result = await fetchPendingCookies(profile.id);
      setPendingView((view) => view && { ...view, cookies: result.cookies ?? [], error: result.ok ? null : result.error ?? t("Cookies could not be loaded.") });
    } catch (error) {
      setPendingView((view) => view && { ...view, cookies: [], error: error instanceof Error ? error.message : t("Cookies could not be loaded.") });
    }
  };
  const removePendingCookies = async () => {
    if (!pendingView) return;
    setPendingView({ ...pendingView, busy: true, error: null });
    try {
      const result = await clearPendingCookies(pendingView.profile.id);
      if (!result.ok) throw new Error(result.error || t("Cookies could not be removed."));
      setPendingView(null);
      await load().catch(() => {});
      flash(t("Pending cookies removed."));
    } catch (error) {
      setPendingView((view) => view && { ...view, busy: false, error: error instanceof Error ? error.message : t("Cookies could not be removed.") });
    }
  };
  const setCookieField = (key: keyof typeof BLANK_COOKIE_FORM, value: string) =>
    setCookieForm((current) => ({ ...current, [key]: value }));
  const submitCookie = async () => {
    if (!cookieTargets) return;
    setCookieSaving(true);
    setCookieErr(null);
    try {
      const result = await addProfileCookies(cookieTargets.map((profile) => profile.id), cookieText.trim() ? { text: cookieText } : cookieForm);
      await load().catch(() => {});
      if (result.errors?.length) {
        const names = new Map(cookieTargets.map((profile) => [profile.id, profile.name]));
        setCookieErr(result.errors.map((item) => `${names.get(item.id) ?? item.id}: ${item.error}`).join("\n"));
        return;
      }
      if (!result.ok) {
        setCookieErr(result.error || t("Cookies could not be added."));
        return;
      }
      closeCookie();
      flash(t("{count} cookie(s) added: {now} open browser(s) now, {later} profile(s) at next start.", {
        count: String(result.count ?? 0), now: String(result.live ?? 0), later: String(result.nextStart ?? 0),
      }));
    } catch (error) {
      setCookieErr(error instanceof Error ? error.message : t("Cookies could not be added."));
    } finally {
      setCookieSaving(false);
    }
  };


  const doUpload = async (files: FileList | File[]) => {
    setActionErr(null);
    try {
      const list = Array.from(files);
      if (list.length === 0) return;
      const r = await uploadExports(list);
      await load();
      if (r.ok) {
        const issues = r.errors?.length ? ` Reported ${r.errors.length} invalid record(s); invalid proxies were quarantined for repair.` : "";
        alert(`Imported ${r.profiles} profile(s) from ${r.files} file(s).${issues}`);
      }
      else setActionErr(r.error || "import failed");
    } catch (e) {
      setActionErr(String(e));
    }
  };

  // ---- Bulk add accounts from provider export files or AdsPower text ----
  const openBulk = () => {
    setBulkFiles([]);
    setBulkText("");
    setBulkGroup(group !== "all" && (!isCloudMode || editableGroups.includes(group)) ? group : "");
    setBulkPlatform("");
    setBulkErr(null);
    setBulkSource("file");
    setShowBulk(true);
  };
  const closeBulk = () => {
    setShowBulk(false);
    setBulkFiles([]);
    setBulkText("");
    setBulkErr(null);
  };
  const submitBulk = async () => {
    if ((!bulkFiles.length && !bulkText.trim()) || (isCloudMode && !bulkGroup.trim())) return;
    setBulkBusy(true);
    setBulkErr(null);
    try {
      const uploads = [...bulkFiles];
      if (bulkText.trim()) uploads.push(new File([bulkText], "pasted-adspower.txt", { type: "text/plain" }));
      if (!uploads.length) throw new Error("no rows found in the file(s)");
      const r = await uploadExports(uploads, { group: bulkGroup.trim(), platform: bulkPlatform });
      if (r.ok) {
        closeBulk();
        await load();
        setShowImportOffer(true);
        const issues = r.errors?.length ? ` Reported ${r.errors.length} invalid record(s); invalid proxies were quarantined for repair.` : "";
        alert(`Imported ${r.profiles} profile(s) from ${r.files} file(s).${issues}`);
      }
      else setBulkErr(r.error || "import failed");
    } catch (e) {
      setBulkErr(String(e));
    } finally {
      setBulkBusy(false);
    }
  };

  // ---- Batch create profiles from a pasted list of proxies ----
  const openBatchProxies = () => {
    setBatchProxyText("");
    setBatchProxyDefaultType("http");
    setBatchProxyPrefix("Profile");
    setBatchProxyGroup(group !== "all" && (!isCloudMode || editableGroups.includes(group)) ? group : "");
    setBatchProxyEngine(appMode?.defaultEngine ?? "chromium");
    setBatchProxyDeduplicate(false);
    setBatchProxyProgress(null);
    setBatchProxyErr(null);
    setBatchProxyNotice(null);
    setShowBatchProxies(true);
  };
  const closeBatchProxies = () => {
    if (batchProxyBusy) return;
    setShowBatchProxies(false);
    setBatchProxyText("");
    setBatchProxyProgress(null);
    setBatchProxyErr(null);
    setBatchProxyNotice(null);
  };
  const pasteBatchProxiesFromClipboard = async () => {
    setBatchProxyErr(null);
    setBatchProxyNotice(null);
    try {
      const text = await readClipboardText();
      if (!text.trim()) {
        setBatchProxyErr(t("Clipboard is empty. Copy a proxy list first."));
        return;
      }
      setBatchProxyText(text);
    } catch (error) {
      setBatchProxyErr(error instanceof Error ? error.message : String(error));
    }
  };
  const submitBatchProxies = async () => {
    const entries = batchProxyParsed.valid;
    if (batchProxyBusy || entries.length === 0) return;
    const rawLines = batchProxyText.split(/\r?\n/);
    const inputs = buildBatchProfileInputs(entries, {
      namePrefix: batchProxyPrefix,
      group: batchProxyGroup,
      engine: batchProxyEngine,
      ...(batchProxyEngine === "chromium" && !appMode?.legacyRemote
        ? { chromiumRuntime: appMode?.defaultChromiumRuntime || "cloakbrowser" }
        : {}),
    });
    setBatchProxyBusy(true);
    setBatchProxyErr(null);
    setBatchProxyNotice(null);
    setBatchProxyProgress({ completed: 0, total: inputs.length });
    let completed = 0;
    let created = 0;
    const failures: Array<{ line: number; error: string; raw: string }> = [];
    let cursor = 0;
    const worker = async () => {
      while (cursor < inputs.length) {
        const index = cursor++;
        const entry = entries[index]!;
        const input = inputs[index]!;
        try {
          const response = await createProfile(input);
          if (response?.ok) {
            created++;
          } else {
            failures.push({
              line: entry.line,
              error: response?.error || t("create failed"),
              raw: rawLines[entry.line - 1] ?? "",
            });
          }
        } catch (error) {
          failures.push({
            line: entry.line,
            error: error instanceof Error ? error.message : String(error),
            raw: rawLines[entry.line - 1] ?? "",
          });
        } finally {
          completed++;
          setBatchProxyProgress({ completed, total: inputs.length });
        }
      }
    };
    try {
      await Promise.all(Array.from({ length: Math.min(4, inputs.length) }, worker));
      await load();
      if (failures.length === 0) {
        setShowBatchProxies(false);
        setBatchProxyText("");
        setBatchProxyProgress(null);
        setBatchProxyErr(null);
        setBatchProxyNotice(null);
        flash(t("Created {count} profile(s) from proxy list.", { count: created }));
      } else {
        failures.sort((a, b) => a.line - b.line);
        const invalidRaw = batchProxyParsed.errors.map((item) => rawLines[item.line - 1] ?? "").filter((line) => line.trim());
        const remaining = [...failures.map((item) => item.raw).filter((line) => line.trim()), ...invalidRaw];
        setBatchProxyText(remaining.join("\n"));
        if (created > 0) {
          setBatchProxyNotice(t("Created {created} of {total} profile(s). Only failed lines remain below.", { created, total: inputs.length }));
        }
        const summary = failures.slice(0, 5).map((item) => t("Line {line}: {error}", { line: item.line, error: item.error })).join(" · ");
        const more = failures.length > 5 ? ` (+${failures.length - 5} more)` : "";
        setBatchProxyErr(`${summary}${more}`);
      }
    } finally {
      setBatchProxyBusy(false);
      setBatchProxyProgress(null);
    }
  };

  const resetCreateProxyCheck = () => {
    createProxyCheckGeneration.current++;
    setCreateProxyCheck(EMPTY_PROXY_CHECK);
    setCreateProxyHint(null);
  };
  const setF = (k: keyof typeof BLANK_FORM, v: string) => {
    if (k === "proxyType" || k === "host" || k === "port" || k === "user" || k === "pass") {
      resetCreateProxyCheck();
      // A changed field is no longer the saved proxy, so that one stays saved.
      setPickedSavedProxy("");
      setProxyPasteErr(null);
    }
    // In Chromium a Linux profile draws the emoji of Windows or macOS.
    setForm((f) => ({ ...f, [k]: v, ...(k === "platformOs" && v === "linux" && appMode?.hostOs !== "linux" ? { engine: "firefox" } : {}) }));
  };
  const loadSavedProxies = async () => {
    try {
      const response = await proxyRequest("pool-list", {});
      const body = response.ok ? await response.json() as { proxies?: SavedProxyView[] } : null;
      setSavedProxies(Array.isArray(body?.proxies) ? body.proxies : []);
    } catch { setSavedProxies([]); }
  };
  /** Fills the proxy fields from one saved proxy. It leaves the saved list when the profile is created. */
  const pickSavedProxy = async (key: string) => {
    setPickedSavedProxy(key);
    if (!key) return;
    try {
      const response = await proxyRequest("pool-take", { key });
      const body = response.ok ? await response.json() as { proxy?: { type: string; host: string; port: string | number; user?: string; pass?: string } } : null;
      if (!body?.proxy) throw new Error("gone");
      const proxy = body.proxy;
      resetCreateProxyCheck();
      setForm((current) => ({ ...current, proxyType: proxy.type, host: proxy.host, port: String(proxy.port), user: proxy.user ?? "", pass: proxy.pass ?? "" }));
      setProxyPaste(""); setProxyPasteOk(null); setProxyPasteErr(null); setCreateErr(null);
    } catch {
      setPickedSavedProxy("");
      void loadSavedProxies();
    }
  };
  // Open prefilled with the folder you're browsing; close always resets so a
  // cancelled draft never leaks into the next open.
  const openCreate = () => {
    resetCreateProxyCheck();
    const defaultPreset = presets.find((preset) => preset.isDefault);
    setForm({ ...BLANK_FORM, engine: appMode?.defaultEngine ?? "chromium", chromiumRuntime: appMode?.defaultChromiumRuntime ?? "", group: group !== "all" && (!isCloudMode || editableGroups.includes(group)) ? group : "", ...(defaultPreset ? presetCreateFields(defaultPreset.settings) : {}) });
    setProxyPaste("");
    setProxyPasteOk(null);
    setProxyPasteErr(null);
    setCreateErr(null);
    // A first profile needs no proxy, so the section starts closed until profiles use one.
    setCreateProxyOpen(profiles.some((profile) => !!profile.proxy) || savedProxyCount > 0);
    setPickedSavedProxy(""); setSavedProxies([]);
    if (savedProxyCount > 0 && !appMode?.legacyRemote) void loadSavedProxies();
    setShowCreate(true);
  };
  const closeCreate = () => {
    resetCreateProxyCheck();
    setShowCreate(false);
    setForm(BLANK_FORM);
    setProxyPaste("");
    setProxyPasteOk(null);
    setProxyPasteErr(null);
    setCreateErr(null);
  };
  const applyProxyPaste = (raw: string) => {
    try {
      const parsed = parsePastedProxy(raw, normalizeProxyFallback(form.proxyType));
      resetCreateProxyCheck();
      setPickedSavedProxy("");
      setForm((current) => ({
        ...current,
        proxyType: parsed.type,
        host: parsed.host,
        port: parsed.port,
        user: parsed.user,
        pass: parsed.pass,
      }));
      setProxyPaste("");
      setProxyPasteOk(proxyAutofillSummary(parsed, t));
      setProxyPasteErr(null);
      setCreateErr(null);
    } catch (error) {
      setProxyPasteOk(null);
      setProxyPasteErr(error instanceof Error ? error.message : String(error));
    }
  };
  const pasteProxyFromClipboard = async () => {
    setProxyPasteOk(null);
    setProxyPasteErr(null);
    try {
      const text = await readClipboardText();
      if (!text.trim()) {
        setProxyPasteErr(t("Clipboard is empty. Copy a proxy first."));
        return;
      }
      applyProxyPaste(text);
    } catch (error) {
      setProxyPasteErr(error instanceof Error ? error.message : String(error));
    }
  };
  // A full proxy string pasted into Host, Port or User fills every proxy field. Anything else pastes as usual.
  const onProxyFieldPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData("text");
    if (!/[:@\s]/.test(pasted.trim())) return;
    try { parsePastedProxy(pasted, normalizeProxyFallback(form.proxyType)); } catch { return; }
    e.preventDefault();
    applyProxyPaste(pasted);
  };
  const checkCreateProxy = async () => {
    const generation = ++createProxyCheckGeneration.current;
    setCreateProxyHint(null);
    if (form.proxyType === "https") {
      setCreateProxyCheck({ checking: false, result: null, error: "unavailable" });
      return;
    }
    setCreateProxyCheck({ checking: true, result: null, error: null });
    const proxy: ProxyCheckInput = {
      type: form.proxyType,
      host: form.host,
      port: form.port,
      user: form.user,
      pass: form.pass,
    };
    try {
      const result = await checkProxy(proxy);
      if (generation === createProxyCheckGeneration.current) {
        setCreateProxyCheck({ checking: false, result, error: null });
      }
    } catch (error) {
      if (generation === createProxyCheckGeneration.current) {
        setCreateProxyCheck({
          checking: false,
          result: null,
          error: error instanceof ProxyCheckError ? error.kind : "unavailable",
        });
      }
    }
  };
  const submitCreate = async (force = false) => {
    setCreating(true);
    setCreateErr(null);
    setCreateProxyHint(null);
    try {
      const known = createProxyCheck.result?.status;
      if (!force && form.host.trim() && form.proxyType !== "https" && known !== "working" && known !== "unstable") {
        const generation = ++createProxyCheckGeneration.current;
        setCreateProxyCheck({ checking: true, result: null, error: null });
        const verdict = await proxyPreflight({ type: form.proxyType, host: form.host, port: form.port, user: form.user, pass: form.pass }, checkProxy);
        // A field changed during the check: that proxy is not the one on screen any more.
        if (generation !== createProxyCheckGeneration.current) return;
        setCreateProxyCheck({ checking: false, result: verdict.ok ? null : verdict.result, error: null });
        if (!verdict.ok) { setCreateProxyHint(verdict); return; }
      }
      const r = await createProfile({
        name: form.name,
        engine: form.engine,
        ...(form.engine === "chromium" && !appMode?.legacyRemote ? { chromiumRuntime: form.chromiumRuntime || "cloakbrowser" } : {}),
        group: form.group,
        platform: form.platform,
        screen: form.screen,
        ...(form.platformOs ? { platformOs: form.platformOs } : {}),
        ...(form.timezone.trim() ? { timezone: form.timezone.trim() } : {}),
        ...(form.locale.trim() ? { locale: form.locale.trim() } : {}),
        ...(form.cores.trim() ? { cores: form.cores.trim() } : {}),
        ...(form.blockMedia === "1" ? { blockMedia: true } : {}),
        ...(form.notes.trim() ? { notes: form.notes.trim() } : {}),
        ...(isCloudMode ? {} : { customNo: form.customNo }),
        username: form.username,
        password: form.password,
        email: form.email,
        emailPassword: form.emailPassword,
        twofa: form.twofa,
        proxy: form.host.trim() ? { type: form.proxyType, host: form.host, port: form.port, user: form.user, pass: form.pass } : null,
      });
      if (r.ok) {
        // The saved proxy now belongs to this profile.
        if (pickedSavedProxy && form.host.trim()) await proxyRequest("pool-remove", { keys: [pickedSavedProxy] }).then(() => loadProxyHealth(), () => {});
        closeCreate();
        await load();
      } else {
        setCreateErr(r.error || "create failed"); // shown inside the modal
      }
    } catch (e) {
      setCreateErr(String(e));
    } finally {
      setCreating(false);
    }
  };

  // ---- Edit one profile (full detail) ----
  const resetEditProxyCheck = () => {
    editProxyCheckGeneration.current++;
    setEditProxyCheck(EMPTY_PROXY_CHECK);
    setEditProxyHint(null);
  };
  const setEF = (k: string, v: string) => {
    if (k === "proxy" || k === "proxyType") {
      resetEditProxyCheck();
      setTimezoneBusy(false);
    }
    setEditForm((f) => ({ ...f, [k]: v }));
  };
  // The dialog opens on the click; the detail fetch fills it in when it lands.
  // The ref discards a stale response if the operator has moved on meanwhile.
  const openEdit = (id: string) => {
    resetEditProxyCheck();
    setActionErr(null);
    editFetchId.current = id;
    setEditId(id);
    setEditForm({});
    setEditProxyFields({ host: "", port: "", user: "", pass: "" });
    setEditProxyPaste("");
    setEditProxyPasteOk(null);
    setEditProxyPasteErr(null);
    setEditInitialFingerprint({});
    setEditExts([]);
    setEditInitialExts([]);
    setEditMobile(null);
    setEditExpectedVersion(null);
    setEditLive(false);
    setEditEngine(null);
    setEditChromiumRuntime("");
    setEditHardware(undefined);
    setTimezoneBusy(false);
    setEditErr(null);
    setEditLoading(true);
    void (async () => {
      try {
        const p: EditProfile = await fetchProfileEdit(id);
        if (editFetchId.current !== id) return;
        setEditForm({
          name: p.name, group: p.group, platform: p.platform,
          proxyType: p.proxyType || "http", proxy: p.proxy,
          proxyError: p.proxyError ?? "",
          username: p.username, password: p.password,
          email: p.email, emailPassword: p.emailPassword, twofa: p.twofa,
          resolution: p.resolution, tags: p.tags, notes: p.notes ?? "",
          customNo: p.customNo ?? "",
          platformOs: p.platformOs ?? "",
          timezone: p.timezone,
          locale: p.locale ?? "",
          cores: p.cores ?? "",
          fingerprintSeed: p.fingerprintSeed ?? "",
          blockMedia: p.blockMedia ? "1" : "",
        });
        if (p.proxy.trim()) {
          try {
            const parsed = parsePastedProxy(p.proxy, normalizeProxyFallback(p.proxyType));
            setEditProxyFields({ host: parsed.host, port: parsed.port, user: parsed.user, pass: parsed.pass });
          } catch {
            setEditProxyFields({ host: "", port: "", user: "", pass: "" });
          }
        } else {
          setEditProxyFields({ host: "", port: "", user: "", pass: "" });
        }
        setEditCredsOpen([p.username, p.password, p.email, p.emailPassword, p.twofa].some((v) => !!v));
        setEditInitialProxy({ proxy: p.proxy, proxyType: p.proxyType || "http" });
        setEditInitialFingerprint({
          resolution: p.resolution, platformOs: p.platformOs ?? "", timezone: p.timezone ?? "",
          locale: p.locale ?? "", cores: p.cores ?? "", fingerprintSeed: p.fingerprintSeed ?? "",
        });
        setEditEngine(p.engine === "firefox" ? "firefox" : "chromium");
        setEditChromiumRuntime(p.chromiumRuntime ?? "");
        setEditHardware(p.hardware);
        setEditExts(p.extensions ?? []);
        setEditInitialExts(p.extensions ?? []);
        setEditMobile(p.desktopConversion ?? null);
        setEditExpectedVersion(p.expectedVersion ?? null);
        setEditLive(p.liveEdit === true);
      } catch (e) {
        if (editFetchId.current === id) setEditErr(String(e));
      } finally {
        if (editFetchId.current === id) setEditLoading(false);
      }
    })();
  };
  const closeEdit = () => {
    resetEditProxyCheck();
    editFetchId.current = null;
    setEditId(null);
    setEditExpectedVersion(null);
    setEditLive(false);
    setEditEngine(null);
    setEditChromiumRuntime("");
    setEditHardware(undefined);
    setTimezoneBusy(false);
    setEditLoading(false);
    setEditForm({});
    setEditProxyFields({ host: "", port: "", user: "", pass: "" });
    setEditProxyPaste("");
    setEditProxyPasteOk(null);
    setEditProxyPasteErr(null);
    setEditInitialFingerprint({});
    setEditExts([]);
    setEditInitialExts([]);
    setEditErr(null);
    setEditMobile(null);
  };
  const setEditProxyField = (field: "host" | "port" | "user" | "pass", value: string) => {
    const next = { ...editProxyFields, [field]: value };
    setEditProxyFields(next);
    setEditProxyPasteOk(null);
    setEditProxyPasteErr(null);
    setEF("proxy", formatProxyLegacy(next));
  };
  const clearEditProxy = () => {
    setEditProxyFields({ host: "", port: "", user: "", pass: "" });
    setEditProxyPaste("");
    setEditProxyPasteOk(null);
    setEditProxyPasteErr(null);
    setEF("proxy", "");
  };
  const applyEditProxyPaste = (raw: string) => {
    try {
      const parsed = parsePastedProxy(raw, normalizeProxyFallback(editForm.proxyType));
      const nextFields = { host: parsed.host, port: parsed.port, user: parsed.user, pass: parsed.pass };
      setEditProxyFields(nextFields);
      setEF("proxyType", parsed.type);
      setEF("proxy", formatProxyLegacy(nextFields));
      setEditProxyPaste("");
      setEditProxyPasteOk(proxyAutofillSummary(parsed, t));
      setEditProxyPasteErr(null);
      setEditErr(null);
    } catch (error) {
      setEditProxyPasteOk(null);
      setEditProxyPasteErr(error instanceof Error ? error.message : String(error));
    }
  };
  const pasteEditProxyFromClipboard = async () => {
    setEditProxyPasteOk(null);
    setEditProxyPasteErr(null);
    try {
      const text = await readClipboardText();
      if (!text.trim()) {
        setEditProxyPasteErr(t("Clipboard is empty. Copy a proxy first."));
        return;
      }
      applyEditProxyPaste(text);
    } catch (error) {
      setEditProxyPasteErr(error instanceof Error ? error.message : String(error));
    }
  };
  const onEditProxyFieldPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData("text");
    if (!/[:@\s]/.test(pasted.trim())) return;
    try { parsePastedProxy(pasted, normalizeProxyFallback(editForm.proxyType)); } catch { return; }
    e.preventDefault();
    applyEditProxyPaste(pasted);
  };
  const checkEditedProxy = async () => {
    const generation = ++editProxyCheckGeneration.current;
    setEditProxyHint(null);
    const value = editForm.proxy ?? "";
    if (editForm.proxyType === "https" || /^\s*https:\/\//i.test(value)) {
      setEditProxyCheck({ checking: false, result: null, error: "unavailable" });
      return;
    }
    setEditProxyCheck({ checking: true, result: null, error: null });
    let proxy: ProxyCheckInput;
    try {
      const parsed = parsePastedProxy(value, normalizeProxyFallback(editForm.proxyType));
      if (parsed.type === "https") {
        setEditProxyCheck({ checking: false, result: null, error: "unavailable" });
        return;
      }
      proxy = { type: parsed.type, host: parsed.host, port: parsed.port, user: parsed.user, pass: parsed.pass };
    } catch {
      if (generation === editProxyCheckGeneration.current) {
        setEditProxyCheck({ checking: false, result: null, error: "invalid" });
      }
      return;
    }
    try {
      const result = await checkProxy(proxy);
      if (generation === editProxyCheckGeneration.current) {
        setEditProxyCheck({ checking: false, result, error: null });
      }
    } catch (error) {
      if (generation === editProxyCheckGeneration.current) {
        setEditProxyCheck({
          checking: false,
          result: null,
          error: error instanceof ProxyCheckError ? error.kind : "unavailable",
        });
      }
    }
  };
  const refreshEditedTimezone = async () => {
    if (!editId || editProxyChanged || timezoneBusy || editSaving || editForm.proxyError || editLive) return;
    if (!await confirm({
      title: t("Fingerprint changes"),
      message: t(FINGERPRINT_EDIT_WARNING),
      confirmLabel: t("Save changes"),
    })) return;
    const id = editId;
    const generation = editProxyCheckGeneration.current;
    setTimezoneBusy(true);
    setEditErr(null);
    try {
      const { timezone, locale, restartRequired } = await refreshProfileTimezone(id);
      if (editFetchId.current !== id || generation !== editProxyCheckGeneration.current) return;
      setEditForm((form) => ({ ...form, timezone, locale }));
      setEditInitialFingerprint((initial) => ({ ...initial, timezone, locale }));
      await load();
      if (restartRequired) flash(t("Saved. The open browser keeps its current proxy and fingerprint until it restarts."));
    } catch (error) {
      if (editFetchId.current === id && generation === editProxyCheckGeneration.current) setEditErr(error instanceof Error ? error.message : String(error));
    } finally {
      if (editFetchId.current === id && generation === editProxyCheckGeneration.current) setTimezoneBusy(false);
    }
  };
  const saveEdit = async (force = false) => {
    if (!editId) return;
    setEditProxyHint(null);
    const editProxyValue = editForm.proxy ?? "";
    const knownEdit = editProxyCheck.result?.status;
    if (!force && editProxyChanged && editHasProxy && editForm.proxyType !== "https" && !/^\s*https:\/\//i.test(editProxyValue)
      && knownEdit !== "working" && knownEdit !== "unstable") {
      let proxy: ProxyCheckInput | null = null;
      try {
        const parsed = parsePastedProxy(editProxyValue, normalizeProxyFallback(editForm.proxyType));
        if (parsed.type !== "https") {
          proxy = { type: parsed.type, host: parsed.host, port: parsed.port, user: parsed.user, pass: parsed.pass };
        }
      } catch { /* the save reports it */ }
      if (proxy) {
        const generation = ++editProxyCheckGeneration.current;
        setEditSaving(true);
        setEditProxyCheck({ checking: true, result: null, error: null });
        const verdict = await proxyPreflight(proxy, checkProxy);
        setEditSaving(false);
        if (generation !== editProxyCheckGeneration.current) return;
        setEditProxyCheck({ checking: false, result: verdict.ok ? null : verdict.result, error: null });
        if (!verdict.ok) { setEditProxyHint(verdict); return; }
      }
    }
    const fingerprintEdits = Object.fromEntries(Object.entries(editInitialFingerprint)
      .filter(([key, value]) => editForm[key] !== value)
      .map(([key]) => [key, editForm[key] ?? ""]));
    if (Object.keys(fingerprintEdits).length && !await confirm({
      title: t("Fingerprint changes"),
      message: t(FINGERPRINT_EDIT_WARNING),
      confirmLabel: t("Save changes"),
    })) return;
    setEditSaving(true);
    setEditErr(null);
    try {
      if (isCloudMode && !editLive && editExpectedVersion === null) throw new Error("Cloud profile version is missing; close and reopen Edit");
      const r = await updateProfile(editId, {
        name: editForm.name ?? "", group: editForm.group ?? "", platform: editForm.platform ?? "",
        proxy: editForm.proxy ?? "", proxyType: editForm.proxyType ?? "http",
        username: editForm.username ?? "", password: editForm.password ?? "",
        email: editForm.email ?? "", emailPassword: editForm.emailPassword ?? "", twofa: editForm.twofa ?? "",
        tags: editForm.tags ?? "", notes: editForm.notes ?? "", blockMedia: editForm.blockMedia === "1", ...fingerprintEdits,
        ...(!isCloudMode ? { customNo: editForm.customNo ?? "" } : {}),
        ...(!sameExtensionSelection(editExts, editInitialExts) ? { extensions: editExts } : {}),
      }, isCloudMode && !editLive ? editExpectedVersion ?? undefined : undefined);
      if (r.ok) {
        closeEdit();
        await load();
        if (r.restartRequired) flash(t("Saved. The open browser keeps its current proxy and fingerprint until it restarts."));
      }
      else if (r.status === 409) {
        const message = r.error || "Cloud profile changed; reopen Edit before saving";
        closeEdit();
        setActionErr(message);
      } else setEditErr(r.error || "save failed");
    } catch (e) {
      setEditErr(String(e));
    } finally {
      setEditSaving(false);
    }
  };
  const convertEditedMobile = async () => {
    if (!editId || !editMobile) return;
    const platform = editMobile.platform === "macos" ? "macOS" : "Windows";
    const screenNote = editMobile.screenChanged ? ` Its mobile-sized screen will become ${editMobile.resolution}.` : " Its existing desktop-sized screen will be kept.";
    if (!await confirm({
      title: t("Convert to desktop"),
      message: `Convert this imported mobile persona to a stable ${platform} desktop persona?\n\n` +
        `Cookies, login/session, credentials, proxy, timezone, fingerprint seed, tags and extensions are preserved.${screenNote}\n\n` +
        "The website may treat the first launch as a new desktop device and request verification. Other unsaved edits in this dialog are not included.",
      confirmLabel: t("Convert"),
    })) return;
    setEditSaving(true);
    setEditErr(null);
    try {
      const r = await convertMobileProfile(editId);
      if (!r.ok) { setEditErr(r.error || "conversion failed"); return; }
      closeEdit();
      await load();
      flash(`Converted profile to a stable ${platform} desktop persona`);
    } catch (e) {
      setEditErr(String(e));
    } finally {
      setEditSaving(false);
    }
  };

  // ---- Extensions manager (Store URL / upload / delete) ----
  const reloadExtensions = async () => { try { setExtensions(await fetchExtensions()); } catch {} };
  const toggleGroupDefaultExt = (id: string) =>
    setGroupDefaultExts((ids) => (ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id]));
  const applyGroupExtensionDefault = async () => {
    if (!groupDefaultName) return;
    if (!await confirm({
      title: t("Extension default"),
      message: `Apply this extension default to “${groupDefaultName}”?\n\n` +
        `This replaces extension assignments on ${groupDefaultProfileCount} current profile(s). ` +
        "New and moved profiles inherit this selection. Individual profile edits can differ later. " +
        "Reopen browsers to apply the change.",
      confirmLabel: t("Apply"),
      danger: true,
    })) return;
    setGroupDefaultBusy(true);
    setExtErr(null);
    try {
      const result = await setGroupExtensionDefaults(groupDefaultName, groupDefaultExts);
      if (result.ok === false) { setExtErr(result.error || "group default update failed"); return; }
      await Promise.all([reloadGroupExtensionDefaults(), load()]);
      flash(`Updated extension defaults for “${groupDefaultName}” on ${result.updatedCount} profile(s)`);
    } catch (error) {
      setExtErr(error instanceof Error ? error.message : String(error));
    } finally {
      setGroupDefaultBusy(false);
    }
  };
  const doInstallWebStoreExtension = async () => {
    const source = extSource.trim();
    if (!source) { setExtErr(t("Paste a Chrome Web Store or addons.mozilla.org link")); return; }
    setExtInstallBusy(true);
    setExtErr(null);
    try {
      const r = await installWebStoreExtension(source);
      if (!r.ok) { setExtErr(r.error || "installation failed"); return; }
      setExtSource("");
      await reloadExtensions();
      flash(r.alreadyInstalled ? `${r.installed.name} is already installed` : `Installed ${r.installed.name}`);
    } catch (e) {
      setExtErr(String(e));
    } finally {
      setExtInstallBusy(false);
    }
  };
  const doUploadExtensions = async (files: FileList | File[]) => {
    const list = Array.from(files);
    if (!list.length) return;
    setExtBusy(true);
    setExtErr(null);
    try {
      const r = await uploadExtensions(list);
      if (!r.ok) setExtErr(r.error || "upload failed");
      await reloadExtensions();
    } catch (e) {
      setExtErr(String(e));
    } finally {
      setExtBusy(false);
    }
  };
  const doRemoveExtension = async (id: string, name: string) => {
    const message = isCloudMode
      ? `Remove extension "${name}" from this device? Cloud assignments remain and will show as not installed here.`
      : `Remove extension "${name}"? It will be unassigned from all profiles.`;
    if (!await confirm({
      title: t("Remove extension"),
      message,
      confirmLabel: t("Remove"),
      danger: true,
    })) return;
    setExtErr(null);
    try {
      const r = await removeExtension(id);
      if (!r.ok) setExtErr(r.error || "remove failed");
      setEditExts((xs) => xs.filter((x) => x !== id));
      await Promise.all([reloadExtensions(), reloadGroupExtensionDefaults()]);
    } catch (e) {
      setExtErr(String(e));
    }
  };
  const toggleEditExt = (id: string) =>
    setEditExts((xs) => (xs.includes(id) ? xs.filter((x) => x !== id) : [...xs, id]));
  const bulkAssignExt = async (op: "add" | "remove") => {
    const ids = [...selected];
    if (!ids.length || !bulkExt) return;
    setActionErr(null);
    try {
      const r = await assignExtensionBulk(ids, bulkExt, op);
      if (r.ok === false) { setActionErr(r.error || "extension assign failed"); return; }
      await load();
      const name = extensions.find((x) => x.id === bulkExt)?.name ?? "extension";
      flash(`${op === "add" ? "Added" : "Removed"} “${name}” ${op === "add" ? "to" : "from"} ${r.updated} profile(s)`);
    } catch (e) {
      setActionErr(String(e));
    }
  };

  // ---- 2FA quick-copy (row authenticator button) ----
  const copy2fa = async (id: string) => {
    setActionErr(null);
    try {
      const r = await fetchTotp(id);
      if (!r.code) { setActionErr("no 2FA secret on this profile"); return; }
      try { await navigator.clipboard.writeText(r.code); } catch {}
      setTwoFaFlash({ id, code: r.code });
      setTimeout(() => setTwoFaFlash((f) => (f && f.id === id ? null : f)), 4000);
    } catch (e) {
      setActionErr(String(e));
    }
  };

  // ---- Bulk open / close (bounded concurrency) ----
  const bulkRun = async (op: (id: string) => Promise<any>, pick: (p: UiProfile) => boolean, kind: "opening" | "closing") => {
    const ids = [...selected].filter((id) => { const p = profiles.find((x) => x.id === id); return p && pick(p); });
    if (!ids.length) return;
    setActionErr(null);
    const actions = new Map(ids.map((id) => [id, beginRow(id, kind)]));
    const issues: string[] = [];
    const settled: Promise<void>[] = [];
    await runPool(ids, 4, async (id) => {
      // Cancelled in the list before its turn came.
      if (rowActions.current.get(id) !== actions.get(id)) return;
      try {
        const r = await op(id);
        if (r?.cancelled) return;
        if (r?.ok === false) issues.push(`${id}: ${r.error || "action failed"}`);
        else if (r?.warning) issues.push(`${id}: ${actionWarning(r)}`);
      } catch (error) {
        issues.push(`${id}: ${String(error)}`);
      } finally {
        // Each row is ready again as soon as its own browser is, not when the whole batch ends.
        settled.push(load().finally(() => endRow(id, actions.get(id)!)));
      }
    });
    await Promise.all(settled);
    if (issues.length > 0) setActionErr(issues.join("; "));
  };
  const openSelected = () => {
    const openable = (p: UiProfile) => !p.running && !p.mobilePersona && !busy[p.id];
    openWithReminder(profiles.filter((p) => selected.has(p.id) && openable(p)), () => void bulkRun(openCountedProfile, openable, "opening"));
  };
  const closeSelected = () => bulkRun(closeProfile, (p) => p.running && busy[p.id]?.kind !== "closing", "closing");
  // Saves the preset's settings on each selected profile through the same editor as the Edit dialog.
  const applyPresetToSelected = async () => {
    const preset = presets.find((item) => item.name === bulkPreset);
    const targets = [...selected]
      .map((id) => profiles.find((p) => p.id === id))
      .filter((p): p is UiProfile => !!p && !p.mobilePersona);
    if (!preset || !targets.length) return;
    if (!await confirm({
      title: t("Fingerprint preset"),
      message: t("Apply the fingerprint preset “{name}” to {count} selected profiles? Open browsers keep their current fingerprint until they restart. Changing fingerprint settings can make a profile easier to detect or trigger account verification.", { name: preset.name, count: targets.length }),
      confirmLabel: t("Apply"),
    })) return;
    setActionErr(null);
    const actions = targets.map((p) => [p.id, beginRow(p.id, "working")] as const);
    const issues: string[] = [];
    let applied = 0;
    await runPool(targets, 4, async (p) => {
      const set = presetEditFields(preset.settings, p.engine === "firefox" ? "firefox" : "chromium");
      if (!Object.keys(set).length) return;
      try {
        // A closed Cloud profile saves against its current version; one open here edits the local copy.
        const view = isCloudMode ? await fetchProfileEdit(p.id) : null;
        const r = await updateProfile(p.id, set, view && !view.liveEdit ? view.expectedVersion : undefined);
        if (r.ok) applied++;
        else issues.push(`${p.name || p.id}: ${r.error || "save failed"}`);
      } catch (error) {
        issues.push(`${p.name || p.id}: ${error instanceof Error ? error.message : String(error)}`);
      }
    });
    await load();
    actions.forEach(([id, action]) => endRow(id, action));
    if (applied) flash(t("Preset applied to {count} profiles. Open browsers use it after they restart.", { count: applied }));
    if (issues.length) setActionErr(issues.join("; "));
  };
  const convertSelectedMobile = async () => {
    const ids = [...selected].filter((id) => profiles.find((p) => p.id === id)?.mobilePersona);
    if (!ids.length) return;
    if (!await confirm({
      title: t("Convert to desktop"),
      message: `Convert ${ids.length} selected mobile persona(s) to stable desktop personas?\n\n` +
        "Account data, sessions, proxies, timezones and fingerprint seeds are preserved. Android keeps the Windows desktop family used by older AliasMode; iPhone/iPad keeps macOS. A website may request device verification on first launch.",
      confirmLabel: t("Convert"),
    })) return;
    setActionErr(null);
    const actions = ids.map((id) => [id, beginRow(id, "working")] as const);
    const failed: string[] = [];
    await runPool(ids, 4, async (id) => {
      try {
        const r = await convertMobileProfile(id);
        if (!r.ok) failed.push(`${id}: ${r.error || "conversion failed"}`);
      } catch (e) {
        failed.push(`${id}: ${String(e)}`);
      }
    });
    await load().catch(() => {});
    actions.forEach(([id, action]) => endRow(id, action));
    if (failed.length) setActionErr(`${ids.length - failed.length} converted; ${failed.length} failed — ${failed.join("; ")}`);
    else flash(`Converted ${ids.length} mobile persona(s) to stable desktop personas`);
  };

  // ---- CloakBrowser profile → AliasMode Chromium ----
  const canMoveToChromium = (p: UiProfile) => appMode?.defaultChromiumRuntime === "aliasmode" && !appMode.legacyRemote
    && p.engine === "chromium" && !p.chromiumRuntime && !p.mobilePersona && !p.proxyUnknown && (!isCloudMode || (p.permission === "edit" && !p.lockedBy));
  const moveToChromium = async (picked: UiProfile[]) => {
    if (!picked.length || !await confirm({
      title: t("Move to AliasMode Chromium"),
      message: t("Move {count} profile(s) to the newer AliasMode Chromium? Each gets a new copy with its proxy, cookies, logins and extensions, and the old profile goes to Trash, where you can restore it. The old browser can open for a moment to save its latest logins. History, bookmarks and saved passwords of the old browser are not copied. A website may ask you to verify the new device.", { count: picked.length }),
      confirmLabel: t("Move"),
    })) return;
    setActionErr(null);
    const actions = new Map(picked.map((p) => [p.id, beginRow(p.id, "working")]));
    const issues: string[] = [];
    let moved = 0;
    await runPool(picked, 2, async (p) => {
      try {
        const r = await moveProfileToChromium(p.id);
        if (r?.ok) moved++;
        if (r?.ok !== true) issues.push(`${p.name}: ${r?.error || "action failed"}`);
        else if (r.warning) issues.push(`${p.name}: ${r.warning}`);
      } catch (error) {
        issues.push(`${p.name}: ${String(error)}`);
      }
    });
    await load().catch(() => {});
    actions.forEach((action, id) => endRow(id, action));
    setSelected(new Set());
    if (moved) flash(t("Moved to AliasMode Chromium: {count}", { count: moved }));
    if (issues.length) setActionErr(issues.join("; "));
  };
  const selectedMovableToChromium = profiles.filter((p) => selected.has(p.id) && canMoveToChromium(p));

  // ---- Export selected → file ----
  const exportSelected = async (format: ExportFormat) => {
    setExportOpen(false);
    if (!selected.size || exportProgress) return;
    const ids = [...selected];
    setActionErr(null);
    setExportProgress({ completed: 0, total: ids.length });
    try {
      await exportProfiles(ids, format, (progress) => setExportProgress(progress));
      flash(`Exported ${ids.length.toLocaleString()} profile${ids.length === 1 ? "" : "s"} as ${format.toUpperCase()}`);
    } catch (e) {
      setActionErr(String(e));
    } finally {
      setExportProgress(null);
    }
  };

  // ---- Transient success banner ----
  const flash = (m: string) => { setNotice(m); setTimeout(() => setNotice((cur) => (cur === m ? null : cur)), 3500); };

  // ---- File-based bulk update (export → edit → re-upload, matched by id) ----
  const openUpdate = () => { setShowUpdate(true); setUpdateFile(null); setUpdateErr(null); setUpdateResult(null); };
  const submitUpdate = async () => {
    if (!updateFile) return;
    setUpdateBusy(true); setUpdateErr(null); setUpdateResult(null);
    try {
      const r = await updateFromFile([updateFile]);
      if (!r.ok) {
        setUpdateErr(r.errors?.length
          ? r.errors.map((item: { id: string; error: string }) => `${item.id}: ${item.error}`).join(" · ")
          : r.error || "update failed");
        if (typeof r.updated !== "number") return;
      }
      let m = `Updated ${r.updated} profile(s)`;
      if (r.notFound?.length) m += ` · ${r.notFound.length} id(s) in the file matched no profile`;
      if (r.skipped) m += ` · ${r.skipped} row(s) skipped (no id)`;
      setUpdateResult(m);
      await load();
    } catch (e) {
      setUpdateErr(String(e));
    } finally {
      setUpdateBusy(false);
    }
  };

  // ---- Group create / rename / delete ----
  const createSidebarGroup = async () => {
    const name = sidebarGroupName.trim();
    if (!name) return;
    if (name === "all") {
      setActionErr("This name is reserved.");
      return;
    }
    setActionErr(null);
    try {
      const result = isCloudMode
        ? await cloudWorkspaceAction("create-folder", { name, parentName: newFolderParent })
        : await createGroup(name, newFolderParent);
      if (result.ok === false) {
        setActionErr(result.error || "create failed");
        return;
      }
      await Promise.all([load(), isCloudMode ? loadTeam() : Promise.resolve()]);
      selectFolder(result.folder?.name ?? name);
      setCollapsedFolders((current) => new Set([...current].filter((folder) => folder !== newFolderParent)));
      setSidebarGroupName("");
      setAddingGroup(false);
    } catch (error) {
      setActionErr(error instanceof Error ? error.message : String(error));
    }
  };
  const startRename = (g: string) => { setRenaming(g); setRenameVal(folderLabel(g)); };
  const remapSelectedFolder = (from: string, to: string) => {
    if (folderScope(folders, from).has(group)) selectFolder(to + group.slice(from.length));
  };
  const commitFolderMove = async () => {
    if (!movingFolder) return;
    setFolderMoveBusy(true);
    setFolderMoveErr(null);
    try {
      const result = isCloudMode
        ? await cloudWorkspaceAction("move-folder", { name: movingFolder, parentName: folderParent || null })
        : await moveGroup(movingFolder, folderParent || null);
      if (result.ok === false) throw new Error(result.error || "Move failed");
      remapSelectedFolder(movingFolder, result.folder.name);
      setMovingFolder(null);
      await Promise.all([load(), isCloudMode ? loadTeam() : Promise.resolve()]);
    } catch (error) {
      setFolderMoveErr(error instanceof Error ? error.message : String(error));
    } finally { setFolderMoveBusy(false); }
  };
  const openAccess = (target: NonNullable<typeof accessTarget>) => {
    setAccessTarget(target);
    void loadTeam();
  };
  const commitRename = async () => {
    const from = renaming, to = renameVal.trim();
    setRenaming(null);
    if (!from || !to || to === folderLabel(from)) return;
    setActionErr(null);
    try {
      const r = await renameGroup(from, to);
      if (r.ok === false) setActionErr(r.error || "rename failed");
      else {
        remapSelectedFolder(from, r.folder?.name ?? to);
        await Promise.all([load(), isCloudMode ? loadTeam() : Promise.resolve()]);
      }
    } catch (e) {
      setActionErr(String(e));
    }
  };
  const removeGroup = async (g: string) => {
    const n = countFor(g);
    const prompt = isCloudMode
      ? `Permanently delete folder "${g}"? Only an empty folder can be deleted.`
      : `Delete group "${g}"?${n ? ` Its ${n} profile(s) move to Ungrouped (not deleted).` : ""}`;
    if (!await confirm({
      title: isCloudMode ? t("Delete folder") : t("Delete group"),
      message: prompt,
      confirmLabel: t("Delete"),
      danger: true,
    })) return;
    setActionErr(null);
    try {
      const r = isCloudMode
        ? await cloudWorkspaceAction("delete-folder", { name: g })
        : await deleteGroup(g);
      if (r.ok === false) setActionErr(r.error || "delete failed");
      else {
        if (group === g) setGroup("all");
        await Promise.all([load(), isCloudMode ? loadTeam() : Promise.resolve()]);
      }
    } catch (e) {
      setActionErr(e instanceof Error ? e.message : String(e));
    }
  };

  const desktopUpdateResultSummary = desktopUpdateResult
    ? describeDesktopUpdateResult(desktopUpdateResult, t)
    : null;

  if (!appMode || !workspaceReady || restartRequired) {
    return (
      <>
        <main className="onboarding">
        <section className="onboarding-card" aria-labelledby="onboarding-title">
          <div className="onboarding-brand"><AliasLoop />AliasMode <span>by Xreacher</span></div>
          {restartRequired ? (
            <>
              <h1 id="onboarding-title">{appMode?.mode === "cloud" ? t("Switching to Cloud mode") : t("Switching to Local mode")}</h1>
              {desktopInvoke() ? (
                <>
                  <p role="status">{t("AliasMode restarts to finish the switch.")}</p>
                  {modeErr && <div className="mode-error" role="alert">{modeErr}</div>}
                  <button className="mode-primary" type="button" onClick={() => void desktopInvoke()?.("restart_after_mode_change").catch((error) => setModeErr(String(error)))}>{t("Restart AliasMode")}</button>
                </>
              ) : (
                <>
                  <p>{t("Quit and reopen AliasMode to finish the switch.")}</p>
                  {modeErr && <div className="mode-error" role="alert">{modeErr}</div>}
                  <button className="mode-primary" type="button" onClick={() => window.close()}>{t("Quit AliasMode")}</button>
                </>
              )}
            </>
          ) : appMode?.mode === "cloud" ? (
            cloudAuth?.authenticated ? (
              <>
                <h1 id="onboarding-title">{t("Review the Cloud terms")}</h1>
                <p>{t("Accept the terms to start using AliasMode Cloud.")}</p>
                <div className="auth-actions">
                  <a href="https://aliasmode.com/terms/" target="_blank" rel="noreferrer">{t("Terms")}</a>
                  <a href="https://aliasmode.com/privacy/" target="_blank" rel="noreferrer">{t("Privacy")}</a>
                  <a href="https://aliasmode.com/acceptable-use/" target="_blank" rel="noreferrer">{t("Acceptable Use")}</a>
                </div>
                {authErr && <div className="mode-error" role="alert">{authErr}</div>}
                <button
                  className="mode-primary"
                  type="button"
                  disabled={authBusy || !cloudAuth.legal}
                  onClick={() => void acceptCurrentLegal()}
                >
                  {authBusy ? t("Working…") : cloudAuth.legal ? t("Accept and continue to Cloud") : t("Checking workspace…")}
                </button>
                {modeErr && <div className="mode-error" role="alert">{modeErr}</div>}
              </>
            ) : savedSessionPhase === "restoring" ? (
              <>
                <span className="onboarding-progress" aria-hidden="true" />
                <h1 id="onboarding-title">{t("Restoring saved session")}</h1>
                <p role="status">{t("Checking the saved Cloud session on this device…")}</p>
              </>
            ) : savedSessionPhase === "retryable-failure" ? (
              <>
                <h1 id="onboarding-title">{t("Restoring saved session")}</h1>
                <p>{t("The saved session is still on this device. Reconnect and try again.")}</p>
                {authErr && <div className="mode-error" role="alert">{authErr}</div>}
                <div className="auth-actions">
                  <button className="mode-primary" type="button" disabled={authBusy} onClick={() => void restoreSavedSession(true)}>{t("Try again")}</button>
                  <button className="mode-secondary" type="button" disabled={authBusy} onClick={() => void signInInstead()}>{t("Sign in instead")}</button>
                </div>
              </>
            ) : localPrompt ? (
              <>
                <h1 id="onboarding-title">{t("Continue without Cloud?")}</h1>
                <p>{t("Local profiles stay on this computer only. They do not sync across your devices. You can switch to Cloud later in Settings.")}</p>
                {modeErr && <div className="mode-error" role="alert">{modeErr}</div>}
                <div className="local-choice">
                  <button className="mode-primary" type="button" disabled={modeBusy} onClick={() => { setModeErr(null); setLocalPrompt(false); }}>{t("Back to Cloud sign-in")}</button>
                  <button className="mode-secondary" type="button" disabled={modeBusy} onClick={() => void chooseMode("local")}>{modeBusy ? t("Switching…") : t("Continue locally")}</button>
                </div>
              </>
            ) : authView === "verify" ? (
              <>
                <h1 id="onboarding-title">{t("Check your email")}</h1>
                <p>{t("Enter the 6-digit code we sent to {email}.", { email: confirmationEmail })}</p>
                <form className="auth-form" onSubmit={(event) => { event.preventDefault(); void submitCloudAuth(); }}>
                  <label>{t("Confirmation code")}
                    <input
                      className="code-input"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      autoFocus
                      required
                      value={authCode}
                      onChange={(event) => setAuthCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
                    />
                  </label>
                  {authErr && <div className="mode-error" role="alert">{authErr}</div>}
                  {authNotice && <div className="auth-notice" role="status">{authNotice}</div>}
                  <button className="mode-primary" type="submit" disabled={authBusy || authCode.length !== 6}>{authBusy ? t("Working…") : t("Confirm and sign in")}</button>
                </form>
                <div className="auth-actions">
                  <button type="button" disabled={authBusy} onClick={() => void resendConfirmation()}>{t("Send a new code")}</button>
                  <button type="button" disabled={authBusy} onClick={() => { setAuthErr(null); setAuthNotice(null); setAuthView("signin"); }}>{t("Back to sign in")}</button>
                </div>
                <p className="auth-hint">{t("Did not get it? Check your spam folder, or send a new code. If the email has a link instead of a code, open it, then sign in.")}</p>
              </>
            ) : (
              <>
                <h1 id="onboarding-title">{authView === "signin" ? t("Sign in to AliasMode Cloud") : t("Create your Cloud account")}</h1>
                <p>{t("Sync your profiles across your computers and work with your team.")}</p>
                <form className="auth-form" onSubmit={(event) => { event.preventDefault(); void submitCloudAuth(); }}>
                  <label>{t("Email")}<input type="email" autoComplete="email" required value={authEmail} onChange={(event) => setAuthEmail(event.target.value)} /></label>
                  <label>{t("Password")}<input type="password" autoComplete={authView === "signin" ? "current-password" : "new-password"} required value={authPassword} onChange={(event) => setAuthPassword(event.target.value)} /></label>
                  {authErr && <div className="mode-error" role="alert">{authErr}</div>}
                  {authNotice && <div className="auth-notice" role="status">{authNotice}</div>}
                  <button className="mode-primary" type="submit" disabled={authBusy}>{authBusy ? t("Working…") : authView === "signin" ? t("Sign in") : t("Create account")}</button>
                </form>
                <div className="auth-actions">
                  <button type="button" onClick={() => { setAuthErr(null); setAuthNotice(null); setAuthView(authView === "signin" ? "signup" : "signin"); }}>
                    {authView === "signin" ? t("Create an account") : t("Back to sign in")}
                  </button>
                  {authView === "signin" && <button type="button" disabled={authBusy} onClick={() => void forgotPassword()}>{t("Forgot password?")}</button>}
                </div>
                {modeErr && <div className="mode-error" role="alert">{modeErr}</div>}
                <button type="button" className="continue-local" disabled={authBusy} onClick={() => { setModeErr(null); setLocalPrompt(true); }}>{t("Continue locally instead")}</button>
              </>
            )
          ) : appMode ? (
            <>
              <h1 id="onboarding-title">{t("How do you want to use AliasMode?")}</h1>
              <p>{t("Choose where browser profiles live for this installation.")}</p>
              <div className="mode-options">
                <button className="mode-option primary" type="button" disabled={modeBusy} onClick={() => chooseMode("cloud")}>
                  <span className="badge"><Icon name="cloud" className="lg" /></span>
                  <strong>AliasMode Cloud</strong>
                  <span>{t("Sync your profiles across your computers and work with your team.")}</span>
                </button>
                <button className="mode-option" type="button" disabled={modeBusy} onClick={() => chooseMode("local")}>
                  <span className="badge"><Icon name="laptop" className="lg" /></span>
                  <strong>AliasMode Local</strong>
                  <span>{t("No account. Profile data stays on this computer and analytics is off.")}</span>
                </button>
              </div>
              {modeErr && <div className="mode-error" role="alert">{modeErr}</div>}
            </>
          ) : (
            <>
              {!connErr && <span className="onboarding-progress" aria-hidden="true" />}
              <h1 id="onboarding-title">{t("Starting AliasMode")}</h1>
              <p>{connErr ?? t("Loading your configuration…")}</p>
              {connErr && <button className="mode-primary" type="button" onClick={() => window.location.reload()}>{t("Try again")}</button>}
            </>
          )}
          </section>
        </main>
        {pendingMode && (
          <ModeSwitchConfirmation
            mode={pendingMode}
            busy={modeBusy}
            error={modeErr}
            onConfirm={() => void confirmModeSwitch()}
            onCancel={() => { if (!modeBusy) setPendingMode(null); }}
          />
        )}
      </>
    );
  }

  const diagWhen = diag ? new Date(diag.generatedAt).toLocaleTimeString() : null;
  const shownColumns = COLUMNS.filter((column) => columnVisible(column.key));
  const visibleColumnCount = 1 + shownColumns.length;
  // Sum of what is actually on screen: below this the wrapper scrolls rather
  // than letting the browser crush Name down to "mia.h…".
  const tableMinWidth = CHECKBOX_COLUMN_WIDTH + shownColumns.reduce((total, column) => total + column.width, 0);
  const columnHead = (column: (typeof COLUMNS)[number]) => {
    // The Action column carries no header text: its buttons explain themselves,
    // and a floating "ACTION" label over a right-aligned cluster read as an
    // empty column. The column chooser still lists it by its registry label.
    const label = column.key === "action" ? "" : column.key === "group" && isCloudMode ? t("Folder") : t(column.label);
    // Every column declares its width, so a wide window's extra space spreads
    // proportionally across all of them — an even layout, no dead gap.
    const style = { width: column.width } as CSSProperties;
    if (!column.sort) return <th key={column.key} className={`col-${column.key}`} style={style}>{label}</th>;
    const key = column.key as SortKey;
    return (
      <th
        key={column.key}
        className={`col-${column.key} sortable${sort.key === key ? " sorted" : ""}`}
        style={style}
        aria-sort={sort.key === key ? (sort.dir === 1 ? "ascending" : "descending") : "none"}
        onClick={() => toggleSort(key)}
      >
        <span className="th-inner">
          {label}
          <Icon className="sortglyph sm" name={sort.key === key ? (sort.dir === 1 ? "sortUp" : "sortDown") : "sort"} />
        </span>
      </th>
    );
  };

  return (
    <ProxyStoreContext.Provider value={storeSells ? openStore : null}>
    <div
      className="app"
      onDragOver={(e) => { e.preventDefault(); if (isCloudMode) return; if (!dragging) setDragging(true); }}
      onDragLeave={(e) => { e.preventDefault(); if (isCloudMode) return; if (e.currentTarget === e.target) setDragging(false); }}
      onDrop={(e) => {
        e.preventDefault();
        if (isCloudMode) return;
        setDragging(false);
        if (e.dataTransfer.files?.length) doUpload(e.dataTransfer.files);
      }}
    >
      {!isCloudMode && dragging && (
        <div className="dropzone">
          <Icon name="fileImport" />
          <span>{t("Drop TXT, CSV, JSON, or XLSX profile exports to import")}</span>
        </div>
      )}

      <aside className={`sidebar${sidebarCollapsed || railForced ? " collapsed" : ""}`}>
        {/* A too-narrow window forces the rail; the toggle would be a no-op. */}
        {!railForced && (
          <button
            type="button"
            className="rail-toggle tip"
            data-tip={sidebarCollapsed ? t("Expand sidebar") : t("Collapse sidebar")}
            aria-label={sidebarCollapsed ? t("Expand sidebar") : t("Collapse sidebar")}
            aria-expanded={!sidebarCollapsed}
            onClick={toggleSidebar}
          >
            <Icon name={sidebarCollapsed ? "chevronRight" : "chevronLeft"} className="sm" />
          </button>
        )}
        <div className="brandrow">
          <div className="brand"><AliasLoop />AliasMode</div>
          {appVersion && <span className="appversion" title={appVersion}>{appVersion}</span>}
        </div>
        <div className="newrow">
          <button className="btn primary newbtn" data-tip={t("New profile")} title={t("New profile")} disabled={!canEditCloud} onClick={openCreate}>
            <Icon name="plus" /><span className="navlabel">{t("New Profile")}</span>
          </button>
          <button
            className="btn importbtn tip"
            data-tip={t("Import profiles")}
            aria-label={t("Import profiles")}
            disabled={!canEditCloud}
            title={t("Import profiles from AdsPower, GoLogin, Multilogin, Donut, and other readable exports")}
            onClick={openBulk}
          ><Icon name="fileImport" /><span className="navlabel">{t("Import profiles")}</span></button>
        </div>

        <nav className="sidenav" aria-label={t("Sections")}>
          <button
            type="button"
            className={`navitem${view === "profiles" && group === "all" && !sharedOnly ? " active" : ""}`}
            data-tip={t("All profiles")}
            title={t("All profiles")}
            onClick={() => selectFolder("all")}
          >
            <Icon name="profiles" /><span className="navlabel">{t("All profiles")}</span>
            <span className="cnt">{profiles.length}</span>
          </button>
          <button type="button" className={`navitem${view === "agent" ? " active" : ""}`} data-tip={t("Agent")} title={t("Agent")} onClick={() => setView("agent")}>
            <Icon name="agent" /><span className="navlabel">{t("Agent")}</span>
          </button>
          {isCloudMode && sharedProfiles.length > 0 && <button type="button" className={`navitem${view === "profiles" && sharedOnly ? " active" : ""}`} title={t("Shared with me")} onClick={() => { setGroup("all"); setSharedOnly(true); setView("profiles"); }}>
            <Icon name="user" /><span className="navlabel">{t("Shared with me")}</span><span className="cnt">{sharedProfiles.length}</span>
          </button>}
          {!appMode?.legacyRemote && <>
            <div className="navrow">
              <button type="button" className={`navitem${view === "proxies" ? " active" : ""}`} data-tip={t("Proxies")} title={t("Proxies")} onClick={() => { setView("proxies"); if (storeSnapshot) { if (storeSells) enterStore("proxies-tab"); void cloudStore.reload(); } }}>
                <Icon name="activity" /><span className="navlabel">{t("Proxies")}</span>
                {proxyProblems > 0 && <span className="cnt problems" title={t("Proxies with a problem")}>{proxyProblems.toLocaleString()}</span>}
              </button>
              {storeSells ? (
                <button type="button" className="navbuy" title={t("Buy proxies")} aria-label={t("Buy proxies")} onClick={() => openStore(0, "sidebar-cart")}><CartIcon /></button>
              ) : (
                <a
                  className="navbuy"
                  href={proxyOfferUrl("sidebar-cart", language)}
                  target="_blank"
                  rel="noreferrer"
                  title={t("Buy proxies at the AliasMode price")}
                  aria-label={t("Buy proxies from NobleProxy at the AliasMode user price (opens externally)")}
                ><CartIcon /></a>
              )}
            </div>
          </>}
          <button
            type="button"
            className={`navitem${view === "scripts" ? " active" : ""}`}
            data-tip={t("Scripts")}
            title={t("Scripts")}
            onClick={() => setView("scripts")}
          >
            <Icon name="file" /><span className="navlabel">{t("Scripts")}</span>
          </button>
          <button
            type="button"
            className={`navitem${view === "extensions" ? " active" : ""}`}
            data-tip={t("Extensions")}
            title={t("Extensions")}
            onClick={() => { setExtErr(null); setView("extensions"); }}
          >
            <Icon name="puzzle" /><span className="navlabel">{t("Extensions")}</span>
            {extensions.length > 0 && <span className="cnt">{extensions.length}</span>}
          </button>
          {!appMode?.servicesHidden && <button type="button" className={`navitem${view === "services" ? " active" : ""}`} data-tip={t("Services")} title={t("Services")} onClick={() => setView("services")}>
            <Icon name="services" /><span className="navlabel">{t("Services")}</span>
          </button>}
        </nav>

        <div className="sidesection">
          <button className="sidehead" onClick={() => setGroupsOpen((o) => !o)}>
            <span className={`chev${groupsOpen ? " open" : ""}`}><Icon name="chevronRight" className="sm" /></span>
            <span>{isCloudMode ? t("Folders") : t("Groups")}</span>
            <span className="grow" />
            <span className="cnt">{existingGroups.length}</span>
          </button>
          {groupsOpen && <>
            {folders.length >= FOLDER_SEARCH_MIN && (
              <div className="folder-search">
                <Icon name="search" className="sm" />
                <input
                  value={folderQuery}
                  placeholder={isCloudMode ? t("Search folders…") : t("Search groups…")}
                  aria-label={isCloudMode ? t("Search folders") : t("Search groups")}
                  onChange={(event) => setFolderQuery(event.target.value)}
                  onKeyDown={(event) => { if (event.key === "Escape") setFolderQuery(""); }}
                />
                {folderQuery && <button type="button" className="clear" aria-label={t("Clear search")} onClick={() => setFolderQuery("")}><Icon name="close" className="sm" /></button>}
              </div>
            )}
            <div className="folders">
            {existingGroups.length === 0 && <div className="folders-empty">{isCloudMode ? t("No folders yet") : t("No groups yet")}</div>}
            {folderSearch && visibleTree.length === 0 && <div className="folders-empty">{isCloudMode ? t("No folders match") : t("No groups match")}</div>}
            {visibleTree.map(({ name: g, label, depth }) => (
              <div
                key={g}
                style={{ paddingLeft: 10 + depth * 16, "--depth": depth } as CSSProperties}
                className={`folder${view === "profiles" && !sharedOnly && group === g ? " active" : ""}`}
                onClick={() => { if (renaming !== g) selectFolder(g); }}
              >
                {renaming === g ? (
                  <input
                    className="renameinput"
                    autoFocus
                    value={renameVal}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => setRenameVal(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") commitRename(); else if (e.key === "Escape") setRenaming(null); }}
                    onBlur={commitRename}
                  />
                ) : (
                  <>
                    {folders.some((folder) => folder.parentName === g) ? <button className="folder-toggle" type="button" aria-label={t("Expand or collapse {folder}", { folder: g })} aria-expanded={!collapsedFolders.has(g)} onClick={(event) => {
                      event.stopPropagation(); setCollapsedFolders((current) => { const next = new Set(current); if (next.has(g)) next.delete(g); else next.add(g); return next; });
                    }}><Icon name={collapsedFolders.has(g) ? "chevronRight" : "chevronDown"} className="sm" /></button> : <Icon name="folder" className="sm" />}
                    <button className="fname folder-select" title={g} onClick={() => selectFolder(g)}>{label ?? g}</button>
                    {!appMode?.legacyRemote && (canEditGroup(g) || canManageCloudFolders) && (
                      <span className="gactions menuwrap" ref={folderMenu === g ? folderMenuRef : undefined} onClick={(event) => event.stopPropagation()}>
                        <button type="button" title={t("Folder actions")} aria-label={t("Actions for {folder}", { folder: g })} aria-expanded={folderMenu === g} onClick={(event) => { const rect = event.currentTarget.getBoundingClientRect(); setFolderMenuPosition({ left: rect.right + 8, top: Math.min(rect.top, window.innerHeight - 220) }); setFolderMenu(folderMenu === g ? null : g); }}><Icon name="more" className="sm" /></button>
                        {folderMenu === g && <span className="popover folder-menu" style={folderMenuPosition} onClick={() => setFolderMenu(null)}>
                          {canEditGroup(g) && <>
                            <button className="pop-item" onClick={() => { setNewFolderParent(g); setSidebarGroupName(""); setAddingGroup(true); }}><Icon name="plus" className="sm" />{t("New subfolder")}</button>
                            <button className="pop-item" onClick={() => startRename(g)}><Icon name="edit" className="sm" />{t("Rename")}</button>
                          </>}
                          {(!isCloudMode || canManageCloudFolders) && <>
                            <button className="pop-item" onClick={() => { setMovingFolder(g); setFolderParent(folders.find((folder) => folder.name === g)?.parentName ?? ""); setFolderMoveErr(null); }}><Icon name="move" className="sm" />{t("Move to…")}</button>
                          </>}
                          {isCloudMode && canManageCloudFolders && <button className="pop-item" onClick={() => openAccess({ kind: "folder", id: g, name: g, folder: g })}><Icon name="user" className="sm" />{t("Manage access")}</button>}
                          {(!isCloudMode || canManageCloudFolders) && <>
                            <span className="pop-sep" />
                            <button className="pop-item danger" disabled={folders.some((folder) => folder.parentName === g)} onClick={() => void removeGroup(g)}><Icon name="trash" className="sm" />{t("Delete")}</button>
                          </>}
                        </span>}
                      </span>
                    )}
                    <span className="cnt">{countFor(g)}</span>
                  </>
                )}
              </div>
            ))}
            </div>
            {addingGroup ? (
              <div className="newgroup" title={newFolderParent ?? undefined}>
                {newFolderParent && <small>{t("In {folder}", { folder: folderLabel(newFolderParent) })}</small>}
                <input
                  autoFocus
                  aria-label={isCloudMode ? t("New folder name") : t("New group name")}
                  value={sidebarGroupName}
                  onChange={(event) => setSidebarGroupName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") void createSidebarGroup();
                    else if (event.key === "Escape") { setAddingGroup(false); setSidebarGroupName(""); }
                  }}
                />
                <button type="button" title={t("Create")} onClick={() => void createSidebarGroup()}><Icon name="check" className="sm" /></button>
                <button type="button" title={t("Cancel")} onClick={() => { setAddingGroup(false); setSidebarGroupName(""); }}><Icon name="close" className="sm" /></button>
              </div>
            ) : (
              <button className="newgroup" type="button" disabled={!canEditCloud || appMode?.legacyRemote} onClick={() => { setNewFolderParent(null); setAddingGroup(true); }}>
                <Icon name="plus" className="sm" />{isCloudMode ? t("New folder") : t("New group")}
              </button>
            )}
          </>}
        </div>

        <div className="sidefoot">
          <button type="button" className={`navitem support-nav${supporter?.tier ? ` tier-${supporter.tier}` : ""}`} data-tip={t("Support AliasMode")} title={t("Support AliasMode")}
            onClick={() => setSupportSource("sidebar")}>
            <HeartIcon filled={!!supporter?.tier} /><span className="navlabel">{t("Support AliasMode")}</span>
          </button>
          {!appMode?.legacyRemote && <button type="button" className={`navitem${view === "trash" ? " active" : ""}`} data-tip={t("Trash")} title={t("Trash")} onClick={() => setView("trash")}>
            <Icon name="trash" /><span className="navlabel">{t("Trash")}</span>
          </button>}
          <div className="helpwrap" ref={helpRef}>
            <button
              type="button"
              className={`navitem${helpMenu ? " active" : ""}`}
              data-tip={t("Help")}
              title={t("Help")}
              aria-haspopup="menu"
              aria-expanded={helpMenu !== null}
              onClick={(event) => {
                const rect = event.currentTarget.getBoundingClientRect();
                const rail = sidebarCollapsed || railForced;
                setHelpMenu(helpMenu ? null : rail ? { left: rect.right + 8, bottom: Math.max(8, window.innerHeight - rect.bottom) } : { left: rect.left, bottom: window.innerHeight - rect.top + 4 });
              }}
            >
              <Icon name="help" /><span className="navlabel">{t("Help")}</span>
            </button>
            {helpMenu && <div className="popover help-menu" role="menu" style={helpMenu} onClick={() => setHelpMenu(null)}>
              <a className="pop-item" role="menuitem" href="https://aliasmode.com/support/" target="_blank" rel="noreferrer" title={t("Support — chat with the AliasMode team")}>
                <Icon name="help" className="sm" />{t("Get support")}
              </a>
              {PROJECT_LINKS.map((link) => (
                <a key={link.label} className="pop-item" role="menuitem" href={link.label === "Telegram" ? telegram.href : link.href} target="_blank" rel="noreferrer" aria-label={t("AliasMode on {name}", { name: link.label })}>
                  <svg className="brandmark" viewBox="0 0 24 24" aria-hidden="true"><path d={link.path} /></svg>{link.label}
                </a>
              ))}
              <div className="pop-sep" />
              <a className="pop-credit" role="menuitem" href="https://xreacher.com/" target="_blank" rel="noreferrer" title="xreacher.com">
                {t("Developed by")} <span>Xreacher</span>
              </a>
            </div>}
          </div>
          <button type="button" className={`navitem${view === "settings" ? " active" : ""}`} data-tip={t("Settings")} title={t("Settings")} onClick={() => openAccountSettings()}>
            <Icon name="settings" /><span className="navlabel">{t("Settings")}</span>
          </button>
          <p className="footer-mark" aria-hidden="true">AliasMode</p>
        </div>
        {modeErr && <div className="mode-error" role="alert">{modeErr}</div>}
      </aside>

      <div className="main">
      <header className="pagehead">
        {/* Inside a folder the path is the title: one line says where you are and takes you back up. */}
        {view === "profiles" && (breadcrumb || sharedOnly) ? (
          <nav className="crumbs" aria-label={t("Folder path")}>
            <button type="button" className="crumb" onClick={() => selectFolder("all")}>{t(PAGE_TITLES.profiles)}</button>
            {sharedOnly
              ? <><span className="crumb-sep" aria-hidden="true">/</span><h1>{t("Shared with me")}</h1></>
              : [...(breadcrumb?.ancestors ?? []), group].map((name, index, path) => (
                <KeyedFragment key={name}>
                  <span className="crumb-sep" aria-hidden="true">/</span>
                  {index === path.length - 1
                    ? <h1 title={name}>{folderLabel(name)}</h1>
                    : <button type="button" className="crumb" onClick={() => selectFolder(name)}>{folderLabel(name)}</button>}
                </KeyedFragment>
              ))}
          </nav>
        ) : <h1>{t(PAGE_TITLES[view])}</h1>}
        {/* The Agent page puts the open chat's title here. */}
        {view === "agent" && <span id="agent-head-slot" className="head-slot" />}
        {view === "profiles" && loaded && (
          <span className="pagesub">
            {filtered.length === profiles.length ? t("{count} total", { count: profiles.length }) : t("{filtered} of {total}", { filtered: filtered.length, total: profiles.length })}
          </span>
        )}
        {view === "profiles" && runtimeDownloads.length > 0 && <RuntimeDownloadProgressView downloads={runtimeDownloads} />}
        <span className="spacer" />
        {view === "profiles" && <>
          {(sidebarCollapsed || railForced) && <select
            className="select group-filter"
            aria-label={isCloudMode ? t("Folder filter") : t("Group filter")}
            value={group}
            onChange={(e) => selectFolder(e.target.value)}
          >
            <option value="all">{isCloudMode ? t("All folders") : t("All groups")}</option>
            {existingGroups.map((g) => <option key={g} value={g}>{g}</option>)}
          </select>}
          <div className="searchfield">
            <Icon name="search" className="sm" />
            <input
              ref={searchRef}
              className="input search"
              placeholder={t("Search by No., id, name or tag…")}
              aria-label={t("Search profiles")}
              aria-keyshortcuts="/"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Escape") { if (q) setQ(""); else e.currentTarget.blur(); } }}
            />
            {q
              ? <button type="button" className="clear" aria-label={t("Clear search")} onClick={() => setQ("")}><Icon name="close" className="sm" /></button>
              : <kbd className="kbd" aria-hidden="true">/</kbd>}
          </div>
        </>}
        <div className="headactions">
          {view === "profiles" && <>
          {/* Health snapshots are pushed by automation workers through the hub, so
              in Local mode this list is always empty (see ui.ts: the local roster
              returns healthSources: []). Show the control only when something
              actually reports, instead of a button that can only say "none". */}
          {healthSources.length > 0 && (
          <div className="menuwrap" ref={nodesRef}>
            <button
              type="button"
              className={`iconbtn tip${nodesOpen ? " on" : ""}`}
              data-tip={t("Automation nodes")}
              aria-label={t("Automation node freshness")}
              onClick={() => setNodesOpen((o) => !o)}
            ><Icon name="activity" /></button>
            {nodesOpen && (
              <div className="popover below-right">
                <div className="pop-head">{t("Automation nodes")}</div>
                <HealthSources sources={healthSources} />
              </div>
            )}
          </div>
          )}
          <button
            type="button"
            className="iconbtn tip"
            data-tip={t("Refresh")}
            aria-label={t("Refresh profiles")}
            disabled={refreshing}
            onClick={() => void refreshRoster()}
          ><Icon name="refresh" /></button>
          <div className="menuwrap" ref={colsRef}>
            <button
              type="button"
              className={`iconbtn tip${colsOpen ? " on" : ""}`}
              data-tip={t("Columns")}
              aria-label={t("Choose visible columns")}
              aria-haspopup="menu"
              aria-expanded={colsOpen}
              onClick={() => setColsOpen((o) => !o)}
            ><Icon name="columns" /></button>
            {colsOpen && (
              <div className="popover below-right">
                <div className="pop-head">{t("Visible columns")}</div>
                {COLUMNS.filter((column) => column.key !== "action").map((column) => (
                  <label className="pop-item" key={column.key}>
                    <input type="checkbox" checked={columnVisible(column.key)} onChange={() => toggleColumn(column.key)} />
                    {column.key === "group" && isCloudMode ? t("Folder") : t(column.label)}
                  </label>
                ))}
              </div>
            )}
          </div>
          </>}
          <button
            className="account-button"
            type="button"
            aria-label={t("Open Account and Settings")}
            title={t("Account & Settings")}
            onClick={() => openAccountSettings("account")}
          >
            <span className="avatar"><Icon name="user" /></span>
            <span className="who">
              <b>{isCloudMode ? cloudAuth?.user?.email ?? t("Cloud account") : t("Local workspace")}</b>
              <span>{isCloudMode ? t(cloudAuth?.workspace?.role ?? "member") : t("No account")}</span>
            </span>
            {supporter?.tier && <SupporterBadge tier={supporter.tier} className="account-badge" />}
            <Icon name="chevronRight" className="sm" />
          </button>
        </div>
      </header>

      {(actionErr ?? connErr) && (
        <div className="error floating" role="alert">
          <Icon name="alert" />
          <span>{actionErr ?? connErr}</span>
          <button className="dismiss" aria-label={t("Dismiss error")} onClick={() => { setActionErr(null); setConnErr(null); }}>
            <Icon name="close" className="sm" />
          </button>
        </div>
      )}
      {notice && (
        <div className="notice" role="status" onClick={() => setNotice(null)}>
          <Icon name="check" className="sm" />{notice}
        </div>
      )}
      {exportProgress && (
        <div className="notice" role="status">
          <Icon name="export" className="sm" />
          {exportProgress.completed >= exportProgress.total
            ? t("Building export file…")
            : t("Preparing export: {completed} / {total} profiles", { completed: exportProgress.completed.toLocaleString(), total: exportProgress.total.toLocaleString() })}
        </div>
      )}
      {diskSpace?.low && diskSpace.freeBytes !== null && !diskWarningDismissed && (
        <div className="update-banner update-result warning" role="alert">
          <Icon name="warning" />
          <div className="update-copy">
            <strong>{t("Low disk space: {free} GB free on the drive that holds your profiles.", { free: (diskSpace.freeBytes / 1024 ** 3).toFixed(1) })}</strong>
            <span>{t("When the disk is almost full, browsers delete saved site data, which can log profiles out. Free up space on this drive.")}</span>
          </div>
          <button className="update-result-dismiss" type="button" aria-label={t("Dismiss disk space warning")} onClick={() => setDiskWarningDismissed(true)}>
            <Icon name="close" className="sm" />
          </button>
        </div>
      )}
      {storageInfo?.warning && !storageWarningDismissed && (
        <div className="update-banner update-result warning" role="alert">
          <Icon name="warning" />
          <div className="update-copy">
            <strong>{t("Storage location fallback")}</strong>
            <span>{storageInfo.warning}</span>
          </div>
          <button className="update-result-dismiss" type="button" aria-label={t("Dismiss storage warning")} onClick={() => setStorageWarningDismissed(true)}>
            <Icon name="close" className="sm" />
          </button>
        </div>
      )}
      {desktopUpdateResultSummary && !desktopUpdateResultDismissed && (
        <div
          className={`update-banner update-result ${desktopUpdateResultSummary.tone}`}
          role={desktopUpdateResultSummary.tone === "success" ? "status" : "alert"}
        >
          <Icon name={desktopUpdateResultSummary.tone === "success" ? "check" : desktopUpdateResultSummary.tone === "warning" ? "warning" : "alert"} />
          <div className="update-copy">
            <strong>{desktopUpdateResultSummary.title}</strong>
            <span>{desktopUpdateResultSummary.detail}</span>
          </div>
          <button
            className="update-result-dismiss"
            type="button"
            aria-label={t("Dismiss last update result")}
            onClick={() => setDesktopUpdateResultDismissed(true)}
          >
            <Icon name="close" className="sm" />
          </button>
        </div>
      )}
      {desktopUpdate?.state === "available" && (
        <div className="update-banner">
          <Icon name="import" />
          <div className="update-copy">
            <span role="status"><strong>{t("AliasMode {version} is available.", { version: desktopUpdate.version })}</strong> {t("The update will save active browsers and restart the app.")}</span>
            <UpdateHighlights version={desktopUpdate.version} highlights={desktopUpdate.highlights} />
            {desktopUpdateProgress && <DesktopUpdateProgressView progress={desktopUpdateProgress} />}
            {desktopUpdateErr && <span className="modal-err" role="alert">{t(desktopUpdateErr)}</span>}
          </div>
          <button className="btn primary" type="button" disabled={desktopUpdateChecking || desktopUpdateInstalling} onClick={() => void installDesktopUpdate()}>
            {desktopUpdateInstalling ? t("Updating…") : t("Update now")}
          </button>
        </div>
      )}

      {!appMode?.legacyRemote && <>
        <ProxiesPage profilesWithoutProxy={profilesWithoutProxy} key={`proxies:${appMode?.mode}:${cloudAuth?.user?.id ?? ""}:${cloudAuth?.workspace?.id ?? ""}`}
          active={view === "proxies"} marks={proxyMarks.marks} groups={[...(isCloudMode ? [] : [""]), ...groups.slice(1)]} folders={folders} onChanged={load}
          onChecked={() => void loadProxyHealth()} refreshKey={proxyRefresh} request={proxyAsk}
          replacementOffer={storeSnapshot && !storeSells ? (quantity) => <ProxyProviderOffer placement="proxies-check-failed" replacement quantity={quantity} />
            : storeSnapshot?.catalog && cloudAuth?.workspace?.role === "owner" ? (quantity, onProxies, onLeave) => <ReplacementBuy catalog={storeSnapshot.catalog!}
            balanceCents={storeSnapshot.wallet.balanceCents} quantity={quantity} pending={storeSnapshot.proxies.pendingPurchases.reduce((total, purchase) => total + purchase.quantity, 0)}
            onProxies={onProxies} onReload={cloudStore.reload} onShop={(amount) => { onLeave(); openStore(amount, "proxies-check-failed"); }} /> : undefined}
          store={storeSnapshot ? (tools) => <StorePage state={storeSnapshot} sellsProxies={storeSells} role={cloudAuth?.workspace?.role} tools={tools} toolsKey={proxyAsk.key} problems={proxyProblems}
            selectedProfileIds={profiles.filter((profile) => selected.has(profile.id)).map((profile) => profile.id)}
            requestedQuantity={storeRequest.quantity} focusKey={storeRequest.key} active={view === "proxies"} src={storeEntry.src} entryKey={storeEntry.key}
            onEnter={enterStore} onReload={cloudStore.reload} onProfilesChanged={load} onSupport={() => setSupportSource("wallet")} /> : undefined} />
        <TrashPage key={`trash:${appMode?.mode}:${cloudAuth?.user?.id ?? ""}:${cloudAuth?.workspace?.id ?? ""}`}
          active={view === "trash"} onChanged={load} folderTree={folders} />
      </>}
      <ServicesPage active={view === "services"} />
      <AgentHost key={`agent:${appMode?.mode}:${cloudAuth?.user?.id ?? ""}:${cloudAuth?.workspace?.id ?? ""}`} active={view === "agent"}
        cloudMode={isCloudMode} owner={cloudAuth?.workspace?.role === "owner"} wallet={storeSnapshot?.wallet ?? null} draft={agentDraft}
        onReloadWallet={cloudStore.reload} onUseCloud={() => requestModeSwitch("cloud")} onOpenPage={() => setView("agent")} />
      {supportSource && <SupportPanel source={supportSource} mode={isCloudMode && workspaceReady ? "cloud" : "local"} owner={cloudAuth?.workspace?.role === "owner"} state={support.state}
        balanceCents={storeSnapshot?.wallet.balanceCents ?? null} onClose={() => setSupportSource(null)}
        onReload={async () => { await Promise.all([support.reload(), cloudStore.reload()]); }}
        onUseCloud={() => { setSupportSource(null); requestModeSwitch("cloud"); }} />}
      {telegramPrompt.visible && <TelegramPrompt href={telegram.href} markPath={PROJECT_LINKS[1].path} onJoin={telegramPrompt.join} onDismiss={telegramPrompt.dismiss} />}
      {/* Never on the Agent page, where the credit notice lives. */}
      {supportPrompt.visible && !supportSource && view !== "agent" && !telegramPrompt.visible && <SupportPromptCard bonusCents={supportBonusCents(tiersOf(support.state), DEFAULT_SUPPORT_CENTS)}
        onSupport={() => { supportPrompt.hide(); setSupportSource("prompt-card"); }} onSnooze={supportPrompt.snooze} />}
      {noProxyAsk && <NoProxyReminder names={noProxyAsk.profiles.map((p) => p.name)} onClose={closeNoProxyAsk}
        onContinue={(never) => { closeNoProxyAsk(never); noProxyAsk.open(); }}
        onAdd={noProxyAsk.profiles.every((p) => !isCloudMode || (p.permission === "edit" && !p.lockedBy))
          ? (never) => { closeNoProxyAsk(never); addMissingProxy(noProxyAsk.profiles); } : undefined} />}
      {view === "profiles" ? (
      <div className="workspace">
        {showImportOffer && profilesWithoutProxy > 0 && (
          <div className="import-offer">
            <ProxyProviderOffer placement="import-no-proxy" missing={profilesWithoutProxy} />
            <button type="button" className="iconbtn" aria-label={t("Dismiss")} onClick={() => setShowImportOffer(false)}><Icon name="close" className="sm" /></button>
          </div>
        )}

        {sync && (
          <div className="toolbar syncbar" role="status">
            <Icon name="sync" className="sm" />
            <span>{t("{name} leads. Profiles that repeat it: {count}", { name: nameOf(sync.leader), count: sync.followers.length })}</span>
            {syncMissed.length > 0 && <span className="warn" title={syncMissed.map((item) => `${nameOf(item.id)}: ${item.reason}`).join("\n")}>
              {t("Actions not repeated: {count}", { count: syncMissed.reduce((sum, item) => sum + item.missed, 0) })}
            </span>}
            <span className="spacer" />
            <button type="button" className="btn" onClick={() => void arrangeWindows().catch((error) => setActionErr(String(error)))}>{t("Arrange windows")}</button>
            <button type="button" className="btn" onClick={() => void bringToFront(sync.leader)}>{t("Bring to front")}</button>
            <button type="button" className="btn solid-danger" onClick={() => { setSync(null); void stopSync().catch((error) => setActionErr(String(error))); }}>{t("Stop")}</button>
          </div>
        )}
        {syncOpen && <SyncDialog profiles={selectedOpen} onClose={() => setSyncOpen(false)} onStarted={setSync} />}

        {/* Bulk actions only exist once there is a selection to act on — an
            always-present strip of disabled buttons read as clutter. */}
        {selected.size > 0 && (
        <div className="toolbar active">
          <span className="selcount">
            <Icon name="check" className="sm" />
            {t("{count} selected", { count: selected.size })}
          </span>
          <button type="button" className="btn ghost" aria-label={t("Clear selection")} onClick={() => setSelected(new Set())}>{t("Clear selection")}</button>
          <button className="btn primary tip" data-tip={t("Open selected browsers")} disabled={!selected.size} onClick={openSelected}>
            <Icon name="play" className="sm" />{t("Open")}
          </button>
          {selectedRunning && (
          <button className="btn solid-danger tip" data-tip={t("Close selected browsers")} onClick={closeSelected}>
            <Icon name="power" className="sm" />{t("Close")}
          </button>
          )}
          {selectedOpen.length > 1 && (
          <button type="button" className="btn tip" data-tip={t("Do something in one profile, and the others repeat it")} onClick={() => setSyncOpen(true)}>
            <Icon name="sync" className="sm" />{t("Synchronize")}
          </button>
          )}
          {(!isCloudMode || selectedEditable) && (
          <div className="movewrap">
            {newMode ? (
              <input className="input" autoFocus placeholder={t("new group name")} value={newGroup} onChange={(e) => setNewGroup(e.target.value)} />
            ) : (
              <select
                className="select move-group"
                aria-label={t("Move to group")}
                title={moveTarget || t("Choose group")}
                disabled={!selected.size || !selectedMovable}
                value={moveTarget}
                onChange={(e) => (e.target.value === "__new__" ? setNewMode(true) : setMoveTarget(e.target.value))}
              >
                <option value="">{t("Move to…")}</option>
                {editableGroups.map((g) => (
                  <option key={g} value={g}>{g}</option>
                ))}
                <option value="__new__">{t("+ new group…")}</option>
              </select>
            )}
            {newMode && (
              <button className="btn ghost" onClick={() => { setNewMode(false); setNewGroup(""); }}>{t("cancel")}</button>
            )}
            <button className="btn accent" disabled={!selected.size || !selectedMovable || (newMode ? !newGroup.trim() : !moveTarget)} onClick={moveSelected}>
              <Icon name="move" className="sm" />{t("Move")}
            </button>
          </div>
          )}
          {/* Everything that is not a primary bulk action lives in one menu. The panel stays open
              while its selects are used; only outside click, Escape or an action button closes it. */}
          <div className="menuwrap" ref={exportRef}>
            <button type="button" className={`btn${exportOpen ? " on" : ""}`} aria-haspopup="menu" aria-expanded={exportOpen} onClick={() => setExportOpen((o) => !o)}>
              {t("More")}<Icon name="chevronDown" className="sm" />
            </button>
            {exportOpen && (
              <div className="moremenu popover below-right" role="menu">
                <button className="pop-item" role="menuitem" onClick={() => { setExportOpen(false); askAgent(profiles.filter((profile) => selected.has(profile.id))); }}>
                  <Icon name="agent" className="sm" />{t("Ask agent")}
                </button>
                {(!isCloudMode || selectedEditable) && <>
                <button
                  className="pop-item"
                  role="menuitem"
                  onClick={() => {
                    setExportOpen(false);
                    setScriptRunProfiles(profiles.filter((profile) => selected.has(profile.id)));
                    setScriptRunOpen(true);
                  }}
                ><Icon name="play" className="sm" />{t("Run script")}</button>
                <button
                  className="pop-item"
                  role="menuitem"
                  title={t("Open browsers get the cookies now; closed profiles at their next start")}
                  onClick={() => { setExportOpen(false); openCookie(profiles.filter((profile) => selected.has(profile.id))); }}
                ><Icon name="cookie" className="sm" />{t("Add cookies")}</button>
                {!isCloudMode && selectedMobileCount > 0 && (
                  <button className="pop-item" role="menuitem" onClick={() => { setExportOpen(false); convertSelectedMobile(); }}>
                    <Icon name="laptop" className="sm" />{t("Convert mobile ({count})", { count: selectedMobileCount })}
                  </button>
                )}
                {selectedMovableToChromium.length > 0 && (
                  <button className="pop-item" role="menuitem" onClick={() => { setExportOpen(false); void moveToChromium(selectedMovableToChromium); }}>
                    <Icon name="sync" className="sm" />{t("Move to AliasMode Chromium ({count})", { count: selectedMovableToChromium.length })}
                  </button>
                )}
                {/* Export and file edits work in Cloud; mobile conversion remains Local-only. */}
                <div className="pop-sep" />
                <div className="pop-head">{t("Export")}</div>
                <button className="pop-item" role="menuitem" disabled={!selected.size || !!exportProgress} onClick={() => { setExportOpen(false); exportSelected("csv"); }}><Icon name="file" className="sm" />{t("Export as CSV (credentials)")}</button>
                <button className="pop-item" role="menuitem" disabled={!selected.size || !!exportProgress} onClick={() => { setExportOpen(false); exportSelected("txt"); }}><Icon name="file" className="sm" />{t("Export as .txt (full profile)")}</button>
                <button className="pop-item" role="menuitem" disabled={!selected.size || !!exportProgress} onClick={() => { setExportOpen(false); exportSelected("xlsx"); }}><Icon name="file" className="sm" />{t("Export as Excel (full profile)")}</button>
                <button className="pop-item" role="menuitem" disabled={!selected.size || !!exportProgress} onClick={() => { setExportOpen(false); openUpdate(); }} title={t("Export → edit → re-upload to change credentials in bulk")}>
                  <Icon name="edit" className="sm" />{t("Edit from file")}
                </button>
                {!isCloudMode && bulkExtensionChoices.length > 0 && (
                  <>
                    <div className="pop-sep" />
                    <div className="pop-head">{t("Extension")}</div>
                    <div className="more-row">
                      <select className="select extctl-sel" aria-label={t("Extension for bulk assignment")} disabled={!selected.size} value={bulkExt} onChange={(e) => setBulkExt(e.target.value)}>
                        <option value="">{t("choose…")}</option>
                        {bulkExtensionChoices.map((x) => <option key={x.id} value={x.id}>{x.name} · {x.engine === "firefox" ? "Firefox" : "Chrome"}</option>)}
                      </select>
                      <button className="btn xs" disabled={!selected.size || !bulkExt} onClick={() => bulkAssignExt("add")}>{t("Add")}</button>
                      <button className="btn xs" disabled={!selected.size || !bulkExt} onClick={() => bulkAssignExt("remove")}>{t("Remove")}</button>
                    </div>
                    {bulkExtensionChoices.some((x) => x.id === bulkExt && x.controlsProxy) && profiles.some((profile) => selected.has(profile.id) && profile.proxy) && <ExtensionProxyWarning />}
                  </>
                )}
                {presets.length > 0 && !appMode?.legacyRemote && (
                  <>
                    <div className="pop-sep" />
                    <div className="pop-head">{t("Preset")}</div>
                    <div className="more-row">
                      <select className="select extctl-sel" aria-label={t("Fingerprint preset for the selected profiles")} disabled={!selected.size} value={bulkPreset} onChange={(e) => setBulkPreset(e.target.value)}>
                        <option value="">{t("choose…")}</option>
                        {presets.map((preset) => <option key={preset.name} value={preset.name}>{preset.name}</option>)}
                      </select>
                      <button className="btn xs" disabled={!selected.size || !bulkPreset} onClick={applyPresetToSelected}>{t("Apply")}</button>
                    </div>
                  </>
                )}
                </>}
              </div>
            )}
          </div>
          <span className="spacer" />
          {(!isCloudMode || selectedEditable) && (
            <button className="btn danger tip" data-tip={appMode?.legacyRemote ? t("Delete selected profiles") : t("Move selected profiles to Trash")} disabled={!selected.size || deleting} onClick={deleteSelected}>
              <Icon name="trash" className="sm" />{deleting ? t("Processing…") : appMode?.legacyRemote ? t("Delete") : t("Move {count} to Trash", { count: selected.size.toLocaleString() })}
            </button>
          )}
        </div>
        )}

        {/* Gmail-style: offered only once the whole page is selected and more matches sit on other pages. */}
        {selected.size > 0 && (deleting || (allVisibleSelected && filtered.length > visibleProfiles.length)) && (
          <div className="toolbar" role="status">
            {deleting
              ? <span className="muted">{t("Moving selected profiles…")}</span>
              : allFilteredSelected
                ? <span className="muted">{t("All {scope} selected", { scope: selectionScope })}</span>
                : allVisibleSelected && filtered.length > visibleProfiles.length && (
                  <button type="button" className="btn" onClick={selectAllFiltered}>{t("Select all {scope}", { scope: selectionScope })}</button>
                )}
            {!deleting && !allFilteredSelected && selectedOutsideFilter > 0 && <span className="muted">{t("This replaces your selection, excluding {count} outside this view.", { count: selectedOutsideFilter })}</span>}
          </div>
        )}

        <div
          className={`tablewrap${tableScrolled ? " scrolled" : ""}`}
          onScroll={(event) => { setTableScrolled(event.currentTarget.scrollLeft > 0); setRowMenu(null); }}
        >
          <table className="profile-table" style={{ minWidth: tableMinWidth }}>
            <thead>
              <tr>
                <th className="chk" style={{ width: CHECKBOX_COLUMN_WIDTH }}>
                  <input type="checkbox" aria-label={t("Select all visible profiles")} checked={allVisibleSelected} onChange={toggleAll} />
                </th>
                {shownColumns.map(columnHead)}
              </tr>
            </thead>
            <tbody>
              {!loaded && Array.from({ length: 12 }, (_, row) => (
                <tr key={`skeleton-${row}`} className="skeleton-row" aria-hidden="true">
                  <td className="chk" />
                  {shownColumns.map((column, index) => (
                    <td key={column.key}>{column.key !== "action" && <span className="skeleton" style={{ width: `${38 + ((row * 7 + index * 13) % 5) * 11}%` }} />}</td>
                  ))}
                </tr>
              ))}
              {visibleProfiles.map((p) => {
                // The numbering memo covers every roster profile, so this
                // lookup cannot miss; a silent fallback here would renumber
                // rows wrongly if that invariant ever broke.
                const no = numbering.get(p.id)!;
                // Running rows are editable too: an open Cloud profile is edited
                // live through the local cache. Only rows locked by ANOTHER
                // session stay read-only — that writer owns the profile.
                const canEditRow = !isCloudMode || (p.permission === "edit" && !p.lockedBy);
                return (
                <tr key={p.id} className={`${p.running ? "running" : ""}${selected.has(p.id) ? " selected" : ""}`}>
                  <td className="chk">
                    <input type="checkbox" aria-label={t("Select {name}", { name: p.name })} checked={selected.has(p.id)} onChange={() => toggle(p.id)} />
                  </td>
                  {columnVisible("no") && (
                    <td className="col-no">
                      <span className={`no-text${no.custom ? " custom" : ""}`} title={`${no.custom ? t("Custom NO.") : t("Serial")} ${no.value}`}>{no.value}</span>
                    </td>
                  )}
                  {columnVisible("name") && (
                    <td className="col-name" title={`${p.name}\n${p.id}`}>
                      <span className="name-cell">
                        <span className="n">{p.name}{p.notes && <button type="button" className="note-mark" title={p.notes} aria-label={t("Note: {note}", { note: p.notes })} disabled={!canEditRow} onClick={() => openEdit(p.id)}><Icon name="note" className="sm" /></button>}<FingerprintBadge p={p} /></span>
                        <span className="sub">
                          <span className="engine" title={p.engine === "firefox" ? t("Native Firefox profile · Playwright, MCP, and Firefox add-ons") : `${browserLabel(p.engine, p.chromiumRuntime)} · ${t("CDP, PDF, and Chrome extensions")}`}>
                            <svg className="engine-mark" viewBox="0 0 24 24" role="img" aria-label={browserLabel(p.engine, p.chromiumRuntime)}><path d={ENGINE_MARKS[p.engine]} /></svg>
                            {/* Only the optional third-party runtime needs its name spelled out. */}
                            {p.engine === "chromium" && !p.chromiumRuntime && "CloakBrowser"}
                          </span>
                          {/* A label that needs a click takes the id's place (the id stays in the tooltip), so the row keeps its height. */}
                          {!(p.restartPending || p.pendingCookieCount) && p.id}
                          {p.running && <span className="live"><StatusDot running />{t("running")}</span>}
                          {p.lockedBy && (
                            <span className="lockedby" title={t("in use by {name}", { name: p.lockedBy })}>
                              <Icon name="lock" className="sm" />{p.lockedBy}
                            </span>
                          )}
                          {p.cloudUnsavedSince && (
                            <span className="unsaved" title={p.running
                              ? t("Cloud has an older copy since {time}. This device keeps the latest session and retries.", { time: new Date(p.cloudUnsavedSince).toLocaleString() })
                              : t("Closed at {time} without its latest session in Cloud. This device saves it to Cloud the next time the profile opens here.", { time: new Date(p.cloudUnsavedSince).toLocaleString() })}>
                              <Icon name="warning" className="sm" />{t("not saved to Cloud yet")}
                            </span>
                          )}
                          {p.restartPending && (
                            <button
                              type="button"
                              className="status-chip warn tip"
                              data-tip={t("Saved proxy or fingerprint changes apply when this browser restarts. Click to restart it now.")}
                              aria-label={t("Restart {profile} so the saved changes apply", { profile: p.name })}
                              disabled={!!busy[p.id]}
                              onClick={() => act(p.id, restartProfile)}
                            ><Icon name="refresh" className="sm" /><span>{t("Applies at next start")}</span></button>
                          )}
                          {!!p.pendingCookieCount && (
                            <button
                              type="button"
                              className="status-chip tip"
                              data-tip={t("The browser sets these cookies the next time it starts. Click to see or remove them.")}
                              onClick={() => void openPendingCookies(p)}
                            ><Icon name="cookie" className="sm" /><span>{t("{count} cookie(s) at next start", { count: String(p.pendingCookieCount) })}</span></button>
                          )}
                        </span>
                      </span>
                    </td>
                  )}
                  {columnVisible("group") && (
                    <td className="col-group" title={p.group}>
                      {p.group ? <FolderPath name={p.group} /> : <span className="muted">—</span>}
                    </td>
                  )}
                  {columnVisible("platform") && <td className="col-platform"><PlatformPill platform={p.platform} /></td>}
                  {columnVisible("tags") && (
                    <td className="col-tags" title={p.tags?.length ? p.tags.join(", ") : t("No tags")}>
                      {p.tags?.length ? p.tags.map((t) => <span key={t} className="chip">{t}</span>) : <span className="muted">—</span>}
                    </td>
                  )}
                  {columnVisible("notes") && (
                    <td className="col-notes" title={p.notes}>{p.notes || <span className="muted">—</span>}</td>
                  )}
                  {columnVisible("proxy") && (
                    <td className="col-proxy" title={p.proxyError || p.proxy || t("No proxy")}>
                      {p.proxyError
                        ? <span className="proxy-cell bad"><Icon name="warning" className="sm" />{t("invalid — edit")}</span>
                        : p.proxy
                          ? <>{proxyHealth[p.id] && <button type="button" className={`proxy-flag ${proxyHealth[p.id]!.status}`}
                            title={t("This proxy failed its last check. Open the proxy list.")} onClick={(event) => { event.stopPropagation(); showProxyProblems(); }}>
                            {proxyHealth[p.id]!.status === "failed" ? t("Dead") : t("Unstable")}</button>}<ProxyText value={p.proxy} /></>
                          : <span className="muted">—</span>}
                    
                      {proxyMarks.marks[proxyMarks.marked[p.id] ?? ""]?.moved && <div><ProxyMoved
                        moved={proxyMarks.marks[proxyMarks.marked[p.id]!]!.moved!} onOpen={() => setView("proxies")}
                        onDismiss={() => void dismissCountry(proxyMarks.marked[p.id]!)} /></div>}
                    </td>
                  )}
                  {columnVisible("action") && (
                    <td className={`col-action${rowMenu?.id === p.id ? " menu-open" : ""}`}>
                      <span className="rowactions">
                        {!isCloudMode && p.has2fa && (
                          <button
                            className={`iconbtn twofa tip${twoFaFlash?.id === p.id ? " flash" : ""}`}
                            data-tip={twoFaFlash?.id === p.id ? t("Copied {code}", { code: twoFaFlash.code }) : t("Copy current 2FA code")}
                            aria-label={t("Copy current 2FA code")}
                            onClick={() => copy2fa(p.id)}
                          >
                            <Icon name={twoFaFlash?.id === p.id ? "check" : "key"} className="sm" />
                          </button>
                        )}
                        {canEditRow && (
                          <button className="iconbtn tip" data-tip={t("Edit profile")} aria-label={t("Edit {name}", { name: p.name })} onClick={() => openEdit(p.id)}>
                            <Icon name="edit" className="sm" />
                          </button>
                        )}
                        {/* A closed profile keeps this button's place, so opening it moves nothing in the row. */}
                        {p.running ? (
                          <button
                            className="iconbtn tip"
                            data-tip={t("Bring to front")}
                            aria-label={t("Bring this browser window to the front")}
                            disabled={!!busy[p.id]}
                            onClick={() => act(p.id, bringToFront)}
                          ><Icon name="raise" className="sm" /></button>
                        ) : <span className="iconslot" aria-hidden="true" />}
                        {(canManageCloudFolders && isCloudMode || canEditRow || p.running) && (
                          <span className="menuwrap" ref={rowMenu?.id === p.id ? rowMenuRef : undefined}>
                            <button
                              type="button"
                              className={`iconbtn tip${rowMenu?.id === p.id ? " on" : ""}`}
                              data-tip={rowMenu?.id === p.id ? undefined : t("More actions")}
                              aria-label={t("More actions for {profile}", { profile: p.name })}
                              aria-haspopup="menu"
                              aria-expanded={rowMenu?.id === p.id}
                              onClick={(event) => {
                                if (rowMenu?.id === p.id) { setRowMenu(null); return; }
                                const rect = event.currentTarget.getBoundingClientRect();
                                const up = window.innerHeight - rect.bottom < 230;
                                setRowMenu({ id: p.id, left: Math.max(8, rect.right - 200), ...(up ? { bottom: window.innerHeight - rect.top + 6 } : { top: rect.bottom + 6 }) });
                              }}
                            ><Icon name="more" className="sm" /></button>
                            {rowMenu?.id === p.id && <span className="popover row-menu" role="menu" style={{ left: rowMenu.left, top: rowMenu.top, bottom: rowMenu.bottom }} onClick={() => setRowMenu(null)}>
                              {isCloudMode && canManageCloudFolders && <button className="pop-item" role="menuitem" aria-label={t("Manage access for {profile}", { profile: p.name })} onClick={() => openAccess({ kind: "profile", id: p.id, name: p.name, folder: p.group })}><Icon name="user" className="sm" />{t("Manage access")}</button>}
                              {canMoveToChromium(p) && (
                                <button
                                  className="pop-item"
                                  role="menuitem"
                                  disabled={!!busy[p.id]}
                                  onClick={() => void moveToChromium([p])}
                                ><Icon name="sync" className="sm" />{t("Move to AliasMode Chromium")}</button>
                              )}
                              {canEditRow && !appMode?.legacyRemote && (
                                <button
                                  className="pop-item danger"
                                  role="menuitem"
                                  aria-label={t("Start a new identity for {profile}", { profile: p.name })}
                                  disabled={!!busy[p.id]}
                                  onClick={() => startNewIdentity(p)}
                                ><Icon name="refresh" className="sm" />{t("New identity")}</button>
                              )}
                              {proxyMarks.marks[proxyMarks.marked[p.id] ?? ""]?.changeIp && (
                                <button
                                  className="pop-item"
                                  role="menuitem"
                                  aria-label={t("Change the IP of {profile}", { profile: p.name })}
                                  onClick={() => void changeIp(p, proxyMarks.marked[p.id]!)}
                                ><Icon name="activity" className="sm" />{t("Change IP")}</button>
                              )}
                              {canEditRow && (
                                <button
                                  className="pop-item"
                                  role="menuitem"
                                  aria-label={t("Add cookies to {profile}", { profile: p.name })}
                                  onClick={() => openCookie([p])}
                                ><Icon name="cookie" className="sm" />{t("Add cookies")}</button>
                              )}
                              {p.running && (
                                <button
                                  className="pop-item"
                                  role="menuitem"
                                  aria-label={t("Open the fingerprint test in {profile}", { profile: p.name })}
                                  disabled={!!busy[p.id]}
                                  onClick={() => act(p.id, (id) => checkFingerprint(id, fingerprintPage))}
                                ><Icon name="fingerprint" className="sm" />{t("Check fingerprint")}</button>
                              )}
                            </span>}
                          </span>
                        )}
                        {p.running ? openCloseButton(p) : p.mobilePersona ? (
                          !p.lockedBy && (!isCloudMode || p.permission === "edit") ? (
                            <button className="btn sm warn" disabled={!!busy[p.id]} title={t("Convert this mobile persona to a desktop device")} onClick={() => openEdit(p.id)}>
                              <Icon name="laptop" className="sm" />{t("Convert")}
                            </button>
                          ) : null
                        ) : p.parkedSession && p.permission === "edit" ? (
                          <>
                            <button
                              className="btn sm warn tip"
                              data-tip={t("Saved on this device {time}", { time: new Date(p.parkedSession.savedAt).toLocaleString() })}
                              aria-label={t("Restore the saved session of {name}", { name: p.name })}
                              disabled={!!busy[p.id]}
                              onClick={() => restoreSession(p)}
                            >
                              <Icon name="refresh" className="sm" />{t("Restore session")}
                            </button>
                            {openCloseButton(p)}
                          </>
                        ) : (
                          openCloseButton(p)
                        )}
                      </span>
                    </td>
                  )}
                </tr>
                );
              })}
              {loaded && filtered.length === 0 && (
                <tr>
                  <td colSpan={visibleColumnCount} className="empty">
                    <div className="emptystate">
                      <span className="glyph"><Icon name="profiles" /></span>
                      {profiles.length === 0 ? (
                        <>
                          <b>{t("No profiles yet")}</b>
                          <p>{t("Create a profile or import a readable export from another browser.")}</p>
                          <div className="empty-actions">
                            <button className="btn primary" disabled={!canEditCloud} onClick={openCreate}><Icon name="plus" className="sm" />{t("New Profile")}</button>
                            <button className="btn" disabled={!canEditCloud} onClick={openBulk}><Icon name="fileImport" className="sm" />{t("Import profiles")}</button>
                            <button className="btn" disabled={!canEditCloud} onClick={openBatchProxies}><Icon name="activity" className="sm" />{t("Batch from proxies")}</button>
                          </div>
                        </>
                      ) : (
                        <>
                          <b>{t("No matches")}</b>
                          <p>{t("No profiles match the current filters.")}</p>
                          <button className="btn" onClick={() => { setQ(""); setGroup("all"); }}>{t("Clear filters")}</button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {showDiag && diag && (
          <div className="diagpanel">
            <div className="when">{t("Last diagnose: {time}", { time: diagWhen ?? "" })}</div>
            {diag.analysis.verdicts.map((v, i) => (
              <div className="v" key={i}>{v}</div>
            ))}
          </div>
        )}

        <footer className="statusbar">
          <span className="stat"><b>{profiles.length}</b> {t("profiles")}</span>
          <span className="stat"><StatusDot running={runningCount > 0} /><b>{runningCount}</b> {t("running")}</span>
          {diag && (
            <span className="diag" onClick={() => setShowDiag((s) => !s)}>
              {t("Diagnose · last {time}", { time: diagWhen ?? "" })}
              <Icon name={showDiag ? "chevronDown" : "chevronRight"} className="sm" />
            </span>
          )}
          <span className="pager">
            <button
              type="button"
              className="iconbtn"
              aria-label={t("Previous page")}
              disabled={visibleProfilePage === 0}
              onClick={() => setProfilePage(visibleProfilePage - 1)}
            ><Icon name="chevronLeft" className="sm" /></button>
            <span className="page-of">{t("Page")} <b>{visibleProfilePage + 1}</b> / {profilePageCount}</span>
            <button
              type="button"
              className="iconbtn"
              aria-label={t("Next page")}
              disabled={visibleProfilePage + 1 >= profilePageCount}
              onClick={() => setProfilePage(visibleProfilePage + 1)}
            ><Icon name="chevronRight" className="sm" /></button>
            <select className="select" aria-label={t("Rows per page")} value={pageSize} onChange={(e) => applyPageSize(Number(e.target.value))}>
              {PAGE_SIZES.map((size) => <option key={size} value={size}>{t("{size} / page", { size })}</option>)}
            </select>
          </span>
        </footer>
      </div>
      ) : view === "scripts" ? (
      <ScriptsPage onViewRun={() => setScriptRunOpen(true)} onAskAgent={sendToAgent} profiles={profiles} />
      ) : view === "extensions" ? (
      <div className="workspace">
        <div className="settingspage">
          {extErr && <div className="modal-err"><Icon name="alert" className="sm" />{extErr}</div>}
          <section className="settings-card">
            <header><Icon name="puzzle" className="sm" /><h2>{t("Install from a store")}</h2></header>
            <div className="card-body">
              <p>{t("Paste a Chrome Web Store or addons.mozilla.org link, or a Chrome extension's 32-character ID.")}</p>
              <form className="fld-row" onSubmit={(event) => { event.preventDefault(); void doInstallWebStoreExtension(); }}>
                <input
                  className="input"
                  style={{ flex: 1 }}
                  aria-label={t("Chrome Web Store or addons.mozilla.org link")}
                  placeholder="https://chromewebstore.google.com/detail/… or https://addons.mozilla.org/…"
                  value={extSource}
                  onChange={(event) => setExtSource(event.target.value)}
                />
                <button className="btn primary" type="submit" disabled={extInstallBusy || extBusy}>
                  <Icon name="plus" className="sm" />{extInstallBusy ? t("Installing…") : t("Install")}
                </button>
              </form>
              <button className="btn" type="button" disabled={extBusy || extInstallBusy} onClick={() => extFileRef.current?.click()}>
                <Icon name="import" className="sm" />{extBusy ? t("Uploading…") : t("Upload ZIP/CRX/XPI")}
              </button>
              <p className="formnote">{t("Store buttons inside the browser do not install for all profiles. Paste the store link above, or upload a ZIP/CRX archive or a signed XPI file. Chrome extensions load in Chromium profiles, Firefox add-ons in Firefox profiles.")}</p>
              <ol className="steps">
                <li>{t("Install the extension here. New installs stay unassigned.")}</li>
                <li>{t("Use")} <b>{t("Edit > Extensions")}</b> {isCloudMode ? t("to assign it to a profile.") : t("to assign it to a profile, or assign many at once from the roster toolbar.")}</li>
                <li>{t("Reopen the profile. AliasMode loads the extension when the browser starts.")}</li>
              </ol>
            </div>
          </section>
          <section className="settings-card">
            <header><Icon name="puzzle" className="sm" /><h2>{t("Installed")}</h2>{extensions.length > 0 && <span className="chip">{extensions.length}</span>}</header>
            <div className="card-body">
              {extensions.length === 0 ? (
                <div className="emptystate inline">
                  <b>{t("No extensions yet")}</b>
                  <p>{t("Uploaded extensions appear here, ready to assign to any profile.")}</p>
                </div>
              ) : (
                <div className="extlist">
                  {extensions.map((x) => (
                    <KeyedFragment key={x.id}>
                    <div className="extrow">
                      <Icon name="puzzle" className="sm" />
                      <span className="extname">{x.name}</span>
                      <span className="muted">{x.engine === "firefox" ? "Firefox" : "Chrome"}</span>
                      <span className="spacer" />
                      <button className="btn xs danger" onClick={() => doRemoveExtension(x.id, x.name)}>{t("Remove")}</button>
                    </div>
                    {x.controlsProxy && x.onProxy && <ExtensionProxyWarning />}
                    </KeyedFragment>
                  ))}
                </div>
              )}
            </div>
          </section>
          <section className="settings-card">
            <header><Icon name="folder" className="sm" /><h2>{t("Group defaults")}</h2></header>
            <div className="card-body">
              <p>{t("Choose the exact extensions assigned to this group.")}</p>
              {editableDefaultGroups.length === 0 ? (
                <p className="formnote">{t("Create an editable group before setting its extension defaults.")}</p>
              ) : (
                <>
                  <label className="fld">
                    <span>{t("Group")}</span>
                    <select
                      aria-label={t("Extension default group")}
                      value={groupDefaultName}
                      onChange={(event) => {
                        const name = event.target.value;
                        setGroupDefaultName(name);
                        setGroupDefaultExts(groupExtensionDefaults.find((item) => item.name === name)?.extensions ?? []);
                      }}
                    >
                      {editableDefaultGroups.map((item) => <option key={item.name} value={item.name}>{item.name}</option>)}
                    </select>
                  </label>
                  {groupDefaultExtensionChoices.length > 0 ? (
                    <div className="extassign">
                      {groupDefaultExtensionChoices.map((item) => (
                        <KeyedFragment key={item.id}>
                        <label className="extchk">
                          <input
                            type="checkbox"
                            checked={groupDefaultExts.includes(item.id)}
                            onChange={() => toggleGroupDefaultExt(item.id)}
                          />
                          <span>{item.name} <span className="muted">· {item.engine === "firefox" ? "Firefox" : "Chrome"}</span>{item.missing && <span className="muted">{t(" · Not installed on this device")}</span>}</span>
                        </label>
                        {item.controlsProxy && groupDefaultExts.includes(item.id) &&
                          (item.onProxy || profiles.some((profile) => profile.group === groupDefaultName && profile.proxy)) && <ExtensionProxyWarning />}
                        </KeyedFragment>
                      ))}
                    </div>
                  ) : (
                    <p className="formnote">{t("No extensions are installed. Apply an empty selection to clear this default.")}</p>
                  )}
                  <p className="formnote">
                    {t("Applying replaces assignments on {count} current profile(s). New and moved profiles inherit it.", { count: groupDefaultProfileCount })}{" "}
                    {t("Individual profiles can differ later. Reopen browsers to apply changes.")}
                  </p>
                  <button
                    type="button"
                    className="btn primary"
                    disabled={groupDefaultBusy || !groupDefaultName}
                    onClick={applyGroupExtensionDefault}
                  >
                    {groupDefaultBusy ? t("Applying…") : t("Apply group default")}
                  </button>
                </>
              )}
            </div>
          </section>
          <input
            ref={extFileRef}
            type="file"
            multiple
            accept=".zip,.crx,.xpi,application/zip,application/x-chrome-extension,application/x-xpinstall"
            style={{ display: "none" }}
            onChange={(e) => { if (e.target.files) doUploadExtensions(e.target.files); e.target.value = ""; }}
          />
        </div>
      </div>
      ) : view === "settings" ? (
      <div className="workspace">
        <div className="tabs" role="tablist" aria-label={t("Settings sections")}>
          {SETTINGS_TABS.map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={settingsTab === tab.key}
              className={`tab${settingsTab === tab.key ? " active" : ""}`}
              onClick={() => setSettingsTab(tab.key)}
            >
              {tab.key === "team" && isCloudMode ? t("Team") : t(tab.label)}
            </button>
          ))}
        </div>
        <div className="settingspage">
          {settingsTab === "general" && (
            <>
<section className="settings-card">
            <header><Icon name="sun" className="sm" /><h2>{t("Appearance")}</h2></header>
            <div className="card-body">
              <p>{t("Choose how AliasMode looks. System follows your operating system setting.")}</p>
              <div className="segmented" role="radiogroup" aria-label={t("Theme")}>
                {THEMES.map((option) => (
                  <button
                    key={option.key}
                    type="button"
                    role="radio"
                    aria-checked={theme === option.key}
                    className={theme === option.key ? "active" : ""}
                    onClick={() => chooseTheme(option.key)}
                  >
                    <Icon name={option.icon} className="sm" />{t(option.label)}
                  </button>
                ))}
              </div>
              <label className="fld"><span>{t("language.label")}</span>
                <select className="select" value={language} onChange={(event) => setLanguage(event.target.value)}>
                  {availableLanguages().map((lang) => (
                    <option key={lang} value={lang}>{languageNativeName(lang)}</option>
                  ))}
                </select>
              </label>
              {appMode && <label className="extchk">
                <input type="checkbox" checked={!appMode.servicesHidden} onChange={(event) => void showServices(event.target.checked)} />
                <span>{t("Show Services in the sidebar")}</span>
              </label>}
              {appMode && <label className="extchk">
                <input type="checkbox" checked={!appMode.ipCheckOff} onChange={(event) => void showIpCheck(event.target.checked)} />
                <span>{t("Check the IP on ipscore.gg when a profile opens without saved tabs or with a new proxy")}</span>
              </label>}
              {appMode && <label className="extchk">
                <input type="checkbox" checked={!appMode.noProxyReminderOff} onChange={(event) => void showNoProxyReminder(event.target.checked)} />
                <span>{t("Remind me before a profile without a proxy opens")}</span>
              </label>}
              {servicesSettingErr && <p className="modal-err" role="alert">{t(servicesSettingErr)}</p>}
            </div>
          </section>
<section className="settings-card update-settings">
            <header><Icon name="import" className="sm" /><h2>{t("Updates")}</h2></header>
            <div className="card-body">
            <div className="settings-row"><span>{t("Installed version")}</span><strong className="mono">{appVersion || desktopUpdate?.currentVersion || "—"}</strong></div>
            {desktopUpdateResultSummary && (
              <div
                className={`update-last-result ${desktopUpdateResultSummary.tone}`}
                role={desktopUpdateResultSummary.tone === "success" ? "status" : "alert"}
              >
                <strong>{t(desktopUpdateResultSummary.title)}</strong>
                <span>{t(desktopUpdateResultSummary.detail)}</span>
              </div>
            )}
            {desktopUpdate?.state === "upToDate" && <p role="status">{t("AliasMode is up to date.")}</p>}
            {desktopUpdate?.state === "available" && (
              <>
                <p role="status">{t("Version {version} is ready. Active browsers will be saved and closed.", { version: desktopUpdate.version })}</p>
                <UpdateHighlights version={desktopUpdate.version} highlights={desktopUpdate.highlights} />
              </>
            )}
            {!desktopUpdate && !desktopUpdateChecking && <p>{t("AliasMode checks for updates when it starts.")}</p>}
            {desktopUpdateProgress && <DesktopUpdateProgressView progress={desktopUpdateProgress} />}
            {desktopUpdateErr && <div className="modal-err" role="alert">{t(desktopUpdateErr)}</div>}
            <div className="update-actions">
              <button className="btn" type="button" disabled={desktopUpdateChecking || desktopUpdateInstalling} onClick={() => void checkDesktopUpdate(true)}>
                <Icon name="refresh" className="sm" />{desktopUpdateChecking ? t("Checking…") : t("Check for updates")}
              </button>
              {desktopUpdate?.state === "available" && (
                <button className="btn primary" type="button" disabled={desktopUpdateChecking || desktopUpdateInstalling} onClick={() => void installDesktopUpdate()}>
                  {desktopUpdateInstalling ? t("Updating…") : t("Update now")}
                </button>
              )}
            </div>
            </div>
          </section>
{storageInfo && (() => {
            const hasDataInput = storageDataInput.trim().length > 0;
            const hasRuntimesInput = storageSeparateRuntimes && storageRuntimesInput.trim().length > 0;
            const dataValid = !hasDataInput || storageDataValidation?.ok === true;
            const runtimesValid = !hasRuntimesInput || storageRuntimesValidation?.ok === true;
            const anyRunning = runningCount > 0 || storageInfo.runningBrowsers > 0;
            const canMove = (hasDataInput || hasRuntimesInput) && dataValid && runtimesValid && !storageValidating && !anyRunning && !storageBusy && !storageResetting;
            const storageWarnings = [
              ...(storageDataValidation?.warnings ?? []),
              ...(storageSeparateRuntimes ? (storageRuntimesValidation?.warnings ?? []) : []),
            ];
            return (
              <section className="settings-card">
                <header><Icon name="folder" className="sm" /><h2>{t("Data storage")}</h2></header>
                <div className="card-body">
                  <p>{t("Choose where AliasMode stores profiles, databases, logs, and downloaded browser runtimes.")}</p>
                  {storageInfo.warning && (
                    <div className="update-last-result warning" role="alert">
                      <strong>{t("Storage location fallback")}</strong>
                      <span>{storageInfo.warning}</span>
                    </div>
                  )}
                  {(storageInfo.envOverrides.dataDir || storageInfo.envOverrides.runtimesDir) && (
                    <div className="update-last-result warning" role="status">
                      <span>{t("Environment variable override is active for storage paths.")}</span>
                    </div>
                  )}
                  <div className="storage-summary">
                    <div className="storage-path-item">
                      <div className="storage-path-head">
                        <span>{t("Current data folder")}</span>
                        <span className="storage-path-meta">
                          <span className="chip">{storageInfo.customDataDir ? t("Custom") : t("Default")}</span>
                          <span>
                            {storageInfo.dataFreeBytes !== null
                              ? t("{size} used · {free} free", {
                                  size: formatStorageBytes(storageInfo.dataDirSizeBytes),
                                  free: formatStorageBytes(storageInfo.dataFreeBytes),
                                })
                              : t("{size} used", { size: formatStorageBytes(storageInfo.dataDirSizeBytes) })}
                          </span>
                        </span>
                      </div>
                      <code className="storage-path-val mono" title={storageInfo.activeDataDir}>{storageInfo.activeDataDir}</code>
                    </div>
                    <div className="storage-path-item">
                      <div className="storage-path-head">
                        <span>{t("Browser runtimes folder")}</span>
                        <span className="storage-path-meta">
                          <span className="chip">{storageInfo.customRuntimesDir ? t("Custom") : t("Default")}</span>
                          <span>{t("{size} used", { size: formatStorageBytes(storageInfo.runtimesDirSizeBytes) })}</span>
                        </span>
                      </div>
                      <code className="storage-path-val mono" title={storageInfo.activeRuntimesDir}>{storageInfo.activeRuntimesDir}</code>
                    </div>
                  </div>
                  <label className="fld">
                    <span>{t("New data folder")}</span>
                    <div className="storage-input-row">
                      <input
                        className="input mono"
                        type="text"
                        placeholder={storageInfo.activeDataDir}
                        value={storageDataInput}
                        disabled={storageBusy || storageResetting}
                        onChange={(e) => { setStorageDataInput(e.target.value); setStorageErr(null); setStorageNotice(null); }}
                      />
                      {desktopInvoke() && (
                        <button
                          type="button"
                          className="btn"
                          disabled={storageBusy || storageResetting}
                          onClick={() => void browseStorageFolder("data")}
                        >{t("Browse…")}</button>
                      )}
                    </div>
                  </label>
                  {storageDataValidation && !storageDataValidation.ok && storageDataValidation.error && (
                    <div className="modal-err" role="alert">{storageDataValidation.error}</div>
                  )}
                  <label className="extchk">
                    <input
                      type="checkbox"
                      checked={storageSeparateRuntimes}
                      disabled={storageBusy || storageResetting}
                      onChange={(e) => {
                        setStorageSeparateRuntimes(e.target.checked);
                        if (!e.target.checked) {
                          setStorageRuntimesInput("");
                          setStorageRuntimesValidation(null);
                        }
                      }}
                    />
                    <span>{t("Store browser runtimes in a separate folder")}</span>
                  </label>
                  {storageSeparateRuntimes && (
                    <label className="fld">
                      <span>{t("New browser runtimes folder")}</span>
                      <div className="storage-input-row">
                        <input
                          className="input mono"
                          type="text"
                          placeholder={storageInfo.activeRuntimesDir}
                          value={storageRuntimesInput}
                          disabled={storageBusy || storageResetting}
                          onChange={(e) => { setStorageRuntimesInput(e.target.value); setStorageErr(null); setStorageNotice(null); }}
                        />
                        {desktopInvoke() && (
                          <button
                            type="button"
                            className="btn"
                            disabled={storageBusy || storageResetting}
                            onClick={() => void browseStorageFolder("runtimes")}
                          >{t("Browse…")}</button>
                        )}
                      </div>
                    </label>
                  )}
                  {storageSeparateRuntimes && storageRuntimesValidation && !storageRuntimesValidation.ok && storageRuntimesValidation.error && (
                    <div className="modal-err" role="alert">{storageRuntimesValidation.error}</div>
                  )}
                  {storageValidating && <p className="hint">{t("Checking folder…")}</p>}
                  {storageWarnings.map((warning, index) => (
                    <div key={`${warning.code}-${index}`} className="update-last-result warning" role="status">
                      <span>{warning.message}</span>
                    </div>
                  ))}
                  <label className="extchk">
                    <input
                      type="checkbox"
                      checked={storageKeepBackup}
                      disabled={storageBusy || storageResetting}
                      onChange={(e) => setStorageKeepBackup(e.target.checked)}
                    />
                    <span>{t("Keep old folder as backup")}</span>
                  </label>
                  {anyRunning && (
                    <p className="hint" role="status">{t("Close all running browser profiles before moving data storage.")}</p>
                  )}
                  {storageErr && <div className="modal-err" role="alert">{storageErr}</div>}
                  {storageNotice && <div className="update-last-result success" role="status"><span>{storageNotice}</span></div>}
                  <div className="storage-actions">
                    <button
                      type="button"
                      className="btn primary"
                      disabled={!canMove}
                      onClick={() => void applyStorageMigration()}
                    >
                      {storageBusy ? t("Moving…") : t("Move & restart")}
                    </button>
                    {(storageInfo.customDataDir || storageInfo.customRuntimesDir) && (
                      <button
                        type="button"
                        className="btn"
                        disabled={anyRunning || storageBusy || storageResetting}
                        onClick={() => void handleResetStorage()}
                      >
                        {storageResetting ? t("Resetting…") : t("Reset to default")}
                      </button>
                    )}
                  </div>
                </div>
              </section>
            );
          })()}
{closeToTray && (
            <section className="settings-card">
              <header><Icon name="settings" className="sm" /><h2>{t("When the window closes")}</h2></header>
              <div className="card-body">
                <div className="settings-row">
                  <span>{t("Keep AliasMode running in the tray so schedules and scripts continue.")}</span>
                  <select className="select" value={closeToTray} onChange={(e) => void changeCloseToTray(e.target.value as "ask" | "tray" | "quit")}>
                    <option value="ask">{t("Ask me")}</option>
                    <option value="tray">{t("Keep running in the tray")}</option>
                    <option value="quit">{t("Quit")}</option>
                  </select>
                </div>
              </div>
            </section>
          )}
            </>
          )}
          {settingsTab === "account" && (
            <>
              <h2 className="sect-title">{t("Account information")}</h2>
              <div className="identity-card">
                <span className="identity-avatar"><Icon name="user" className="lg" /></span>
                <span className="identity-lines">
                  <b>{isCloudMode ? cloudAuth?.user?.email ?? t("Cloud account") : t("Local workspace")}</b>
                  <span>
                    {isCloudMode
                      ? `${t(cloudAuth?.workspace?.role ?? "member")} · ${cloudAuth?.workspace?.name ?? t("Cloud workspace")}`
                      : t("No account · profile data stays on this computer")}
                  </span>
                </span>
                <span className="chip">{isCloudMode ? t("Cloud") : t("Local")}</span>
              </div>
<section className="settings-card">
            <header><Icon name="user" className="sm" /><h2>{t("Account")}</h2></header>
            <div className="card-body">
            <div className="settings-row"><span>{t("Signed in as")}</span><strong>{isCloudMode ? cloudAuth?.user?.email ?? t("Cloud account") : t("Local · no account")}</strong></div>
            <div className="settings-row"><span>{t("Profiles stored")}</span><strong>{profiles.length}</strong></div>
            {isCloudMode && cloudAuth?.authenticated && (
              <button className="btn danger" type="button" disabled={authBusy} onClick={() => void signOut()}>
                <Icon name="power" className="sm" />{authBusy ? t("Signing out…") : t("Sign out / Switch account")}
              </button>
            )}
            {authErr && <p className="modal-err" role="alert">{authErr}</p>}
            </div>
          </section>

          <section className="settings-card support-settings">
            <header><HeartIcon filled className="sm" /><h2>{t("Support AliasMode")}</h2>{supporter?.tier && <SupporterBadge tier={supporter.tier} />}</header>
            <div className="card-body">
              <p>{t("AliasMode is free and open source. Supporters pay for servers and engine builds.")}</p>
              <button className="btn" type="button" onClick={() => setSupportSource("settings")}>
                <HeartIcon className="sm" />{supporter?.tier ? t("Support again or edit your profile") : t("Support AliasMode")}
              </button>
            </div>
          </section>

          <section className="settings-card">
            <header><Icon name={isCloudMode ? "laptop" : "cloud"} className="sm" /><h2>{t("Switch mode")}</h2></header>
            <div className="card-body settings-mode">
              <p>{isCloudMode ? t("Local mode keeps this installation offline from AliasMode Cloud.") : t("Cloud mode requires an account and does not upload Local profiles automatically.")}</p>
              <button className="btn" type="button" disabled={modeBusy || desktopUpdateInstalling} onClick={() => requestModeSwitch(isCloudMode ? "local" : "cloud")}>
                <Icon name={isCloudMode ? "laptop" : "cloud"} className="sm" />
                {t("Switch to {target}", { target: isCloudMode ? t("Local") : t("Cloud") })}
              </button>
            </div>
          </section>
            </>
          )}
          {settingsTab === "team" && (
            <>
              <h2 className="sect-title">{isCloudMode ? t("Team and folder access") : t("Workspace")}</h2>
{isCloudMode && <TeamSettings team={team} setTeam={setTeam} reload={loadTeam} loading={teamBusy} loadError={teamErr} flash={flash}
            viewer={{ accountId: cloudAuth?.user?.id, role: cloudAuth?.workspace?.role ?? "member", workspaceName: cloudAuth?.workspace?.name ?? t("Cloud workspace") }} />}
<section className="settings-card">
            <header><Icon name="folders" className="sm" /><h2>{isCloudMode ? t("Join another workspace") : t("Workspace")}</h2></header>
            <div className="card-body">
            {isCloudMode ? (
              <>
                <form className="team-code" onSubmit={(event) => { event.preventDefault(); void acceptInvitation(); }}>
                  <input className="input" aria-label={t("Invitation code")} placeholder={t("Paste invitation code")} value={invitationCode} onChange={(event) => setInvitationCode(event.target.value)} />
                  <button className="btn primary" type="submit" disabled={authBusy || !invitationCode.trim()}>{t("Accept")}</button>
                </form>
                <p className="hint">{t("Paste the code from your invitation email. It works only for the email you signed in with.")}</p>
                {authNotice && <p className="hint" role="status">{t(authNotice)}</p>}
                {authErr && <p className="modal-err" role="alert">{t(authErr)}</p>}
              </>
            ) : <p>{t("Local mode has no Cloud workspace.")}</p>}
            </div>
          </section>
          
            </>
          )}
          {settingsTab === "developer" && (
            <>
          {isCloudMode && cloudAuth?.authenticated && (
            <section className="settings-card remote-mcp-settings">
              <header>
                <Icon name="cloud" className="sm" /><h2>{t("Remote MCP")}</h2>
                <span className={`remote-mcp-status ${remoteMcp.state}`}>
                  {remoteMcp.state === "active" ? t("Ready") : remoteMcp.state === "disabled" ? t("Disabled") : remoteMcp.state === "loading" ? t("Preparing") : remoteMcp.state === "error" ? t("Unavailable") : t("Not ready")}
                </span>
              </header>
              <div className="card-body">
                <p>{t("Connect an AI client on another computer. Browser windows open on this Windows PC, so keep AliasMode running.")}</p>
                {remoteMcp.state === "loading" && <p className="hint" role="status">{t("Preparing your secure connection…")}</p>}
                {remoteMcp.state === "active" && remoteMcp.url && remoteMcp.token && (
                  <>
                    <label className="fld remote-mcp-field">
                      <span>{t("MCP server URL")}</span>
                      <span className="remote-mcp-value">
                        <input className="mono" value={remoteMcp.url} readOnly />
                        <button className="btn" type="button" disabled={authBusy} onClick={() => void copyRemoteMcp("url", remoteMcp.url!)}>{remoteMcpCopied === "url" ? t("Copied") : t("Copy")}</button>
                      </span>
                    </label>
                    <label className="fld remote-mcp-field">
                      <span>{t("Access key")}</span>
                      <span className="remote-mcp-value">
                        <input className="mono" value={remoteMcpTokenVisible ? remoteMcp.token : "••••••••••••••••••••••••"} readOnly aria-label={t("Remote MCP access key")} />
                        <button className="btn" type="button" disabled={authBusy} onClick={() => setRemoteMcpTokenVisible((visible) => !visible)}>{remoteMcpTokenVisible ? t("Hide") : t("Reveal")}</button>
                        <button className="btn" type="button" disabled={authBusy} onClick={() => void copyRemoteMcp("token", remoteMcp.token!)}>{remoteMcpCopied === "token" ? t("Copied") : t("Copy")}</button>
                      </span>
                    </label>
                    <div className="hint remote-mcp-guide">
                      <strong>{t("Connect Claude.ai or ChatGPT")}</strong>
                      <ol>
                        <li>{t("Add a custom MCP connector or app.")}</li>
                        <li>{t("Paste the MCP server URL and select Connect.")}</li>
                        <li>{t("Sign into AliasMode and select Allow.")}</li>
                      </ol>
                      <details>
                        <summary>{t("Claude Code and other clients")}</summary>
                        <p>{t("Claude Code uses an HTTP entry in {file}. Keep the access key in an environment variable. Other bearer-capable MCP clients can use the same URL and secret header.", { file: ".mcp.json" })}</p>
                        <p>{t("Claude.ai and ChatGPT use OAuth and do not need the access key.")}</p>
                      </details>
                    </div>
                    <div className="update-actions">
                      <button className="btn" type="button" disabled={authBusy} onClick={() => void regenerateRemoteMcp()}>{t("Regenerate key")}</button>
                      <button className="btn danger" type="button" disabled={authBusy} onClick={() => void disableRemoteMcp()}>{t("Disable")}</button>
                    </div>
                  </>
                )}
                {remoteMcp.state === "disabled" && (
                  <>
                    <p>{t("Remote connections are disabled for this Windows device.")}</p>
                    <button className="btn" type="button" disabled={authBusy} onClick={() => void enableRemoteMcp()}>{t("Enable Remote MCP")}</button>
                  </>
                )}
                {remoteMcp.error && <div className="modal-err" role="alert">{t(remoteMcp.error)}</div>}
                {remoteMcp.state === "error" && <button className="btn" type="button" disabled={authBusy} onClick={() => void loadRemoteMcp()}>{t("Try again")}</button>}
              </div>
            </section>
          )}

{isCloudMode && (
            <section className="settings-card diagnostics-section">
              <header>
                <Icon name="activity" className="sm" /><h2>{t("Recent diagnostics")}</h2>
                <button className="btn xs" type="button" disabled={cloudEventsBusy} onClick={() => void loadCloudEvents()}>
                  {cloudEventsBusy ? t("Loading…") : t("Refresh")}
                </button>
              </header>
              <div className="card-body">
              {cloudEventsErr && <div className="diagnostics-error" role="alert">{t(cloudEventsErr)}</div>}
              {!cloudEventsErr && cloudEvents.length === 0 && (
                <p>{cloudEventsBusy ? t("Loading recent Cloud events…") : t("No Cloud lifecycle events in this run.")}</p>
              )}
              {cloudEvents.length > 0 && (
                <div className="diagnostics-list" role="log" aria-label={t("Recent Cloud diagnostics")}>
                  {cloudEvents.map((event, index) => (
                    <div className={`diagnostics-row${cloudDiagnosticFailed(event.type) ? " failed" : ""}`} key={`${event.timestamp}-${index}`}>
                      <time dateTime={new Date(event.timestamp).toISOString()}>{new Date(event.timestamp).toLocaleTimeString()}</time>
                      <span>{t(CLOUD_DIAGNOSTIC_LABELS[event.type])}</span>
                    </div>
                  ))}
                </div>
              )}
              <p>{t("Diagnostics contain fixed lifecycle labels only. They exclude profile data and credentials.")}</p>
              </div>
            </section>
          )}
          <section className="settings-card">
            <header><Icon name="activity" className="sm" /><h2>{t("Local API")}</h2></header>
            <div className="card-body">
              <p>{t("Automation tools on this computer control AliasMode through the Local API.")}</p>
              {localApi && <label className="extchk">
                <input type="checkbox" role="switch" checked={localApi.required} onChange={(event) => void updateLocalApi({ required: event.target.checked })} />
                <span>{t("Require a key")}</span>
              </label>}
              {localApi?.required && localApi.key && (
                <>
                  <label className="fld remote-mcp-field">
                    <span>{t("API key")}</span>
                    <span className="remote-mcp-value">
                      <input className="mono" value={localApiKeyVisible ? localApi.key : "••••••••••••••••••••••••"} readOnly aria-label={t("API key")} />
                      <button className="btn" type="button" onClick={() => setLocalApiKeyVisible((visible) => !visible)}>{localApiKeyVisible ? t("Hide") : t("Reveal")}</button>
                      <button className="btn" type="button" onClick={() => void copyLocalApiKey(localApi.key!)}>{localApiKeyCopied ? t("Copied") : t("Copy")}</button>
                      <button className="btn" type="button" onClick={() => void updateLocalApi({ newKey: true })}>{t("New key")}</button>
                    </span>
                  </label>
                  <p className="hint">{t("Send it with every request in the header {header}.", { header: "Authorization: Bearer <key>" })}</p>
                </>
              )}
              {localApiErr && <p className="modal-err" role="alert">{t(localApiErr)}</p>}
            </div>
          </section>
          {/* Logs are not a Cloud feature — a Local install needs them just as
              much, so this card is the one part of Advanced that always shows. */}
          <section className="settings-card">
            <header><Icon name="logs" className="sm" /><h2>{t("Logs")}</h2></header>
            <div className="card-body">
              <p>{t("The detailed log records launches, proxy setup and browser lifecycle for this installation.")}</p>
              <button type="button" className="btn" onClick={() => {
                setLogErr(null);
                fetchLogs().then(setLogView).catch((e) => setLogErr(e instanceof Error ? e.message : String(e)));
              }}><Icon name="logs" className="sm" />{t("View detailed logs")}</button>
              {logErr && <p className="cardnote">{t("Logs")}: {t(logErr)}</p>}
              {logDir && <p className="cardnote">{t("File")}: {logDir}</p>}
            </div>
          </section>
            </>
          )}
          {modeErr && <div className="modal-err" role="alert"><Icon name="alert" className="sm" />{t(modeErr)}</div>}
        </div>
      </div>
      ) : null}
      {/* Every page has a bottom bar: the Agent button gets a fixed slot there and never covers a page control. */}
      {(view === "proxies" || view === "scripts" || view === "extensions" || view === "services" || view === "trash" || view === "settings") && (
        <footer className="statusbar">
          <span className="stat"><b>{profiles.length}</b> {t("profiles")}</span>
          <span className="stat"><StatusDot running={runningCount > 0} /><b>{runningCount}</b> {t("running")}</span>
        </footer>
      )}
      </div>

      {(logView || logErr) && (
        <div className="modal-backdrop" onClick={() => { setLogView(null); setLogErr(null); }}>
          <div className="modal" role="dialog" aria-modal="true" onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">{t("Detailed logs")}<button type="button" className="modal-close" aria-label={t("Close")} onClick={() => { setLogView(null); setLogErr(null); }}><Icon name="close" className="sm" /></button></div>
            <div className="modal-body">
              {logErr && <p className="hint">{logErr}</p>}
              {logView && (
                <pre className="logpre">
                  {logView.file + "\n" + logView.content}
                </pre>
              )}
            </div>
            <div className="modal-foot"><button className="btn ghost" type="button" onClick={() => { setLogView(null); setLogErr(null); }}>{t("Close")}</button></div>
          </div>
        </div>
      )}

      {pendingMode && (
        <ModeSwitchConfirmation
          mode={pendingMode}
          busy={modeBusy}
          error={modeErr}
          onConfirm={() => void confirmModeSwitch()}
          onCancel={() => { if (!modeBusy) setPendingMode(null); }}
        />
      )}

      {pendingView && (
        <div className="modal-backdrop" onClick={() => { if (!pendingView.busy) setPendingView(null); }}>
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="pending-cookie-title" onClick={(event) => event.stopPropagation()}>
            <div className="modal-head" id="pending-cookie-title">
              <Icon name="cookie" />{t("Cookies at next start")}<span className="mono muted">{pendingView.profile.name}</span>
              <button type="button" className="modal-close" aria-label={t("Close")} disabled={pendingView.busy} onClick={() => setPendingView(null)}><Icon name="close" className="sm" /></button>
            </div>
            <div className="modal-body">
              {pendingView.error && <div className="modal-err"><Icon name="alert" className="sm" />{pendingView.error}</div>}
              <p className="hint">{t("The browser sets these cookies the next time it starts, before the first page opens.")}</p>
              {pendingView.cookies === null
                ? <p className="muted">{t("Loading…")}</p>
                : <ul className="pending-cookies">{pendingView.cookies.map((cookie, index) => (
                  <li key={index}><span className="mono">{cookie.domain}</span><span className="mono muted">{cookie.name}</span></li>
                ))}</ul>}
            </div>
            <div className="modal-foot">
              <button className="btn ghost" type="button" disabled={pendingView.busy} onClick={() => setPendingView(null)}>{t("Close")}</button>
              <button className="btn danger" type="button" disabled={pendingView.busy || !pendingView.cookies?.length} onClick={() => void removePendingCookies()}>
                <Icon name="trash" className="sm" />{t("Remove pending cookies")}
              </button>
            </div>
          </div>
        </div>
      )}

      {cookieTargets && (
        <div className="modal-backdrop">
          <form
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="add-cookie-title"
            onSubmit={(event) => { event.preventDefault(); void submitCookie(); }}
          >
            <div className="modal-head" id="add-cookie-title">
              <Icon name="cookie" />{t("Add cookies")}
              <span className="mono muted">{cookieTargets.length === 1 ? cookieTargets[0]!.name : t("{count} profiles", { count: String(cookieTargets.length) })}</span>
              <button type="button" className="modal-close" aria-label={t("Close")} disabled={cookieSaving} onClick={closeCookie}><Icon name="close" className="sm" /></button>
            </div>
            <div className="modal-body">
              {cookieErr && <div className="modal-err" style={{ whiteSpace: "pre-line" }}><Icon name="alert" className="sm" />{cookieErr}</div>}
              <p className="hint">{cookieTargets.length > 1
                ? t("Open browsers get the cookies now. Closed profiles get them the next time they start, before the first page opens.")
                : cookieTargets[0]!.running
                  ? t("The open browser gets the cookies now.")
                  : t("The browser sets these cookies the next time it starts, before the first page opens.")}</p>
              <label className="fld">
                <span>{t("Paste cookies (JSON export or cookies.txt)")}</span>
                <textarea rows={5} spellCheck={false} autoComplete="off" value={cookieText} placeholder={'[{"name":"auth_token","value":"…","domain":".x.com","path":"/"}]'} onChange={(event) => setCookieText(event.target.value)} />
              </label>
              {!cookieText.trim() && <>
                <p className="hint">{t("Or add one cookie:")}</p>
                <div className="fld-row">
                  <label className="fld grow">
                    <span>{t("Name")}</span>
                    <input value={cookieForm.name} onChange={(event) => setCookieField("name", event.target.value)} />
                  </label>
                  <label className="fld grow">
                    <span>{t("Value")}</span>
                    <input type="password" autoComplete="off" value={cookieForm.value} onChange={(event) => setCookieField("value", event.target.value)} />
                  </label>
                </div>
                <div className="fld-row">
                  <label className="fld grow">
                    <span>{t("Domain")}</span>
                    <input value={cookieForm.domain} placeholder="example.com" onChange={(event) => setCookieField("domain", event.target.value)} />
                  </label>
                  <label className="fld port">
                    <span>{t("Path")}</span>
                    <input value={cookieForm.path} onChange={(event) => setCookieField("path", event.target.value)} />
                  </label>
                </div>
              </>}
            </div>
            <div className="modal-foot">
              <button className="btn ghost" type="button" disabled={cookieSaving} onClick={closeCookie}>{t("Cancel")}</button>
              <button className="btn primary" type="submit" disabled={cookieSaving || (!cookieText.trim() && (!cookieForm.name || !cookieForm.domain.trim() || !cookieForm.path.startsWith("/")))}>
                {cookieSaving ? t("Adding…") : t("Add cookies")}
              </button>
            </div>
          </form>
        </div>
      )}

      {movingFolder && <div className="modal-backdrop" onClick={() => { if (!folderMoveBusy) setMovingFolder(null); }}>
        <div className="modal mode-confirm" role="dialog" aria-modal="true" aria-labelledby="folder-move-title" onClick={(event) => event.stopPropagation()}>
          <div className="modal-head" id="folder-move-title">{t("Move {folder}", { folder: movingFolder })}</div>
          <div className="modal-body">
            <label className="fld"><span>{t("Parent folder")}</span><select value={folderParent} disabled={folderMoveBusy} onChange={(event) => setFolderParent(event.target.value)}>
              <option value="">{t("Top level")}</option>
              {tree.filter((folder) => folder.name !== movingFolder && !folder.ancestors.includes(movingFolder)).map((folder) => <option key={folder.name} value={folder.name}>{folder.name}</option>)}
            </select></label>
            {isCloudMode && <p className="hint">{t("Inherited access follows the new parent folder.")}</p>}
            {folderMoveErr && <div className="modal-err" role="alert">{folderMoveErr}</div>}
          </div>
          <div className="modal-foot"><button className="btn ghost" disabled={folderMoveBusy} onClick={() => setMovingFolder(null)}>{t("Cancel")}</button><button className="btn primary" disabled={folderMoveBusy} onClick={() => void commitFolderMove()}>{t("Move")}</button></div>
        </div>
      </div>}

      {accessTarget && isCloudMode && canManageCloudFolders && <AccessDialog target={accessTarget} team={team} setTeam={setTeam} reload={loadTeam} flash={flash} onClose={() => setAccessTarget(null)} />}

      {showCreate && (
        /* Form dialog: a stray backdrop click must not discard typed input —
           close via Cancel, the X, or Escape (the backdrop has no onClick). */
        <div className="modal-backdrop">
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="create-profile-title" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head" id="create-profile-title">
              <Icon name="plus" />{t("New profile")}
              <button type="button" className="modal-close" aria-label={t("Close")} onClick={closeCreate}><Icon name="close" className="sm" /></button>
            </div>
            <div className="modal-body">
              {createErr && <div className="modal-err"><Icon name="alert" className="sm" />{createErr}</div>}
              <div className="fld-row">
                <label className="fld grow">
                  <span>{t("Name")}</span>
                  <input value={form.name} placeholder={t("auto if blank")} onChange={(e) => setF("name", e.target.value)} />
                </label>
                {!isCloudMode && (
                  <label className="fld no">
                    <span>{t("Custom NO.")}</span>
                    <input
                      value={form.customNo}
                      inputMode="numeric"
                      maxLength={MAX_CUSTOM_NO}
                      placeholder="auto"
                      onChange={(e) => setF("customNo", e.target.value.replace(/\D/g, "").slice(0, MAX_CUSTOM_NO))}
                    />
                  </label>
                )}
              </div>
              <div className="fld-row">
                <label className="fld grow">
                  <span>{t("Folder")}</span>
                  <GroupPicker value={form.group} onChange={(v) => setF("group", v)} groups={editableGroups} allowCreate={!isCloudMode} />
                </label>
                <label className="fld grow">
                  <span>{t("Platform")}</span>
                  <PlatformPicker value={form.platform} onChange={(v) => setF("platform", v)} />
                </label>
              </div>
              <div className="browser-options" role="radiogroup" aria-label={t("Browser")}>
                {([
                  {
                    engine: "chromium", label: "Chrome",
                    path: ENGINE_MARKS.chromium,
                  },
                  {
                    engine: "firefox", label: "Firefox",
                    path: ENGINE_MARKS.firefox,
                  },
                ] as const).map(({ engine, label, path }) => {
                  // The help text names the engine that this computer and this form create.
                  const runtime = browserLabel(engine, appMode?.legacyRemote ? "" : appMode?.chromiumRuntime ?? form.chromiumRuntime);
                  return (
                  <div className="browser-option" key={engine}>
                    <label className="browser-card">
                      <input type="radio" name="browser-engine" value={engine} checked={form.engine === engine} onChange={() => setF("engine", engine)} />
                      <svg className="browser-logo" viewBox="0 0 24 24" aria-hidden="true"><path d={path} /></svg>
                      <span>{label}</span>
                    </label>
                    <button type="button" className="browser-info tip" data-tip={runtime} aria-label={`${label}: ${runtime}`}><Icon name="help" className="sm" /></button>
                  </div>
                  );
                })}
              </div>
              {form.engine === "chromium" && !appMode?.legacyRemote && !appMode?.chromiumRuntime && (
                <label className="fld">
                  <span>{t("Chrome version")}</span>
                  <select value={form.chromiumRuntime} onChange={(e) => setF("chromiumRuntime", e.target.value as "" | "aliasmode")}>
                    {/* CloakBrowser publishes no Mac build after 145. */}
                    {appMode?.defaultChromiumRuntime
                      ? <><option value="aliasmode">{t("AliasMode Chromium 160 (default)")}</option><option value="">{appMode.hostOs === "macos" ? t("CloakBrowser 145") : t("CloakBrowser 146")}</option></>
                      : <><option value="">{appMode?.hostOs === "macos" ? t("CloakBrowser 145 (default)") : t("CloakBrowser 146 (default)")}</option><option value="aliasmode">{t("AliasMode Chromium 160")}</option></>}
                  </select>
                  <small>{!form.chromiumRuntime
                    ? t(CLOAKBROWSER_NOTE)
                    : t("Downloads once (about 215 MB) on each computer that opens it.")}</small>
                </label>
              )}
              <details className="fingerprint-settings" open={createProxyOpen} onToggle={(event) => setCreateProxyOpen(event.currentTarget.open)}>
                <summary>
                  <span>{t("Proxy")}</span>
                  <span className="automatic-badge">{createHasProxy ? `${form.host}${form.port ? `:${form.port}` : ""}` : t("Optional")}</span>
                </summary>
                <div className="proxy-settings">
                  {savedProxies.length > 0 && <label className="fld">
                    <span>{t("Saved proxy")} <span className="muted">{t("({count} not in use)", { count: savedProxies.length.toLocaleString() })}</span></span>
                    <select value={pickedSavedProxy} onChange={(e) => void pickSavedProxy(e.target.value)}>
                      <option value="">{t("Choose a saved proxy…")}</option>
                      {savedProxies.map((item) => <option key={item.key} value={item.key}>
                        {item.proxy.replace("://", " · ")}{item.country ? ` · ${item.country}` : ""}{item.status === "working" ? ` · ${t("Alive")}` : ""}
                      </option>)}
                    </select>
                  </label>}
                  <div className="proxy-paste-row">
                    <label className="fld grow">
                      <span>{t("Paste proxy to autofill")} <span className="muted">{t("(auto-detects HTTP/HTTPS/SOCKS5 · host:port:user:pass or URL)")}</span></span>
                      <input
                        type="password"
                        autoComplete="off"
                        value={proxyPaste}
                        placeholder={t("Paste here — credentials stay hidden")}
                        onChange={(e) => { setProxyPaste(e.target.value); setProxyPasteOk(null); setProxyPasteErr(null); }}
                        onPaste={(e) => {
                          const pasted = e.clipboardData.getData("text");
                          if (pasted) { e.preventDefault(); applyProxyPaste(pasted); }
                        }}
                        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); applyProxyPaste(proxyPaste); } }}
                      />
                    </label>
                    <button type="button" className="btn" onClick={() => void pasteProxyFromClipboard()} title={t("Read proxy from clipboard and split protocol, host, port, username, and password")}>
                      <Icon name="copy" className="sm" />{t("Paste from clipboard")}
                    </button>
                    <button type="button" className="btn accent" disabled={!proxyPaste.trim()} onClick={() => applyProxyPaste(proxyPaste)}>{t("Autofill")}</button>
                  </div>
                  {proxyPasteOk && <div className="proxy-paste-ok"><Icon name="check" className="sm" />{proxyPasteOk}</div>}
                  {proxyPasteErr && <div className="modal-err" role="alert"><Icon name="alert" className="sm" />{proxyPasteErr}</div>}
                  <div className="fld-row">
                    <label className="fld type">
                      <span>{t("Proxy type")}</span>
                      <select value={form.proxyType} onChange={(e) => setF("proxyType", e.target.value)}>
                        <option value="http">http</option>
                        <option value="https">https</option>
                        <option value="socks5">socks5</option>
                      </select>
                    </label>
                    <label className="fld grow">
                      <span>{t("Host")}</span>
                      <input value={form.host} placeholder={t("blank = no proxy")} onPaste={onProxyFieldPaste} onChange={(e) => setF("host", e.target.value)} />
                    </label>
                    <label className="fld port">
                      <span>{t("Port")}</span>
                      <input value={form.port} inputMode="numeric" placeholder="8080" onPaste={onProxyFieldPaste} onChange={(e) => setF("port", e.target.value)} />
                    </label>
                  </div>
                  <div className="fld-row">
                    <label className="fld grow"><span>{t("Proxy user")}</span><input value={form.user} onPaste={onProxyFieldPaste} onChange={(e) => setF("user", e.target.value)} /></label>
                    <label className="fld grow"><span>{t("Proxy pass")}</span><input type="password" value={form.pass} onChange={(e) => setF("pass", e.target.value)} /></label>
                  </div>
                  <div className="proxy-check-actions">
                    <button
                      type="button"
                      className="btn proxy-check-btn"
                      disabled={createProxyCheck.checking || !createHasProxy}
                      aria-busy={createProxyCheck.checking}
                      onClick={checkCreateProxy}
                    >
                      <Icon name="activity" className="sm" />
                      {createProxyCheck.checking ? t("Checking…") : t("Check proxy")}
                    </button>
                  </div>
                </div>
              </details>
              {createProxyHint && (
                <ProxyTypeHint hint={createProxyHint} busy={creating}
                  onUseType={(type, result) => { setF("proxyType", type); setCreateProxyCheck({ checking: false, result, error: null }); }}
                  onSaveAnyway={() => void submitCreate(true)} />
              )}
              <ProxyCheckFeedback hasProxy={createHasProxy} state={createProxyCheck} hinted={!!createProxyHint} />
              {!appMode?.legacyRemote && (
                <FingerprintPresetPicker
                  presets={presets}
                  initialSelected={presets.find((preset) => preset.isDefault)?.name ?? ""}
                  currentSettings={() => ({ screen: form.screen, platformOs: form.platformOs, timezone: form.timezone, locale: form.locale, cores: form.cores, ...(form.blockMedia === "1" ? { blockMedia: true as const } : {}) })}
                  onApply={(preset) => setForm((current) => ({ ...current, ...presetCreateFields(preset.settings) }))}
                  onPresetsChange={setPresets}
                  disabled={creating}
                />
              )}
              <FingerprintSettings
                engine={form.engine} chromiumRuntime={appMode?.legacyRemote ? "" : appMode?.chromiumRuntime ?? form.chromiumRuntime}
                screen={form.screen} onScreenChange={(value) => setF("screen", value)}
                {...(appMode?.legacyRemote ? {} : {
                  timezone: form.timezone, onTimezoneChange: (value: string) => setF("timezone", value),
                  locale: form.locale, onLocaleChange: (value: string) => setF("locale", value),
                  cores: form.cores, onCoresChange: (value: string) => setF("cores", value),
                })}
                platformOs={form.platformOs} onPlatformOsChange={(value) => setF("platformOs", value)} hostOs={appMode?.hostOs} />
              {!appMode?.legacyRemote && (
                <label className="extchk">
                  <input type="checkbox" checked={form.blockMedia === "1"} disabled={creating} onChange={(e) => setF("blockMedia", e.target.checked ? "1" : "")} />
                  <span>{t("Save proxy traffic: block images")}</span>
                </label>
              )}
              <label className="fld">
                <span>{t("Notes")}</span>
                <textarea className="notes" rows={2} value={form.notes} disabled={creating} onChange={(e) => setF("notes", e.target.value)} />
              </label>
            </div>
            <div className="modal-foot">
              <button type="button" className="tlink" onClick={() => { closeCreate(); openBatchProxies(); }}>
                <Icon name="activity" className="sm" />{t("Batch from proxy list…")}
              </button>
              <span className="spacer" />
              <button className="btn ghost" onClick={closeCreate}>{t("Cancel")}</button>
              <button className="btn primary" disabled={creating} onClick={() => void submitCreate()}>{creating ? (createProxyCheck.checking ? t("Checking proxy…") : t("Creating…")) : t("Create profile")}</button>
            </div>
          </div>
        </div>
      )}

      {editId && (
        /* Form dialog: a stray backdrop click must not discard typed input —
           close via Cancel, the X, or Escape (the backdrop has no onClick). */
        <div className="modal-backdrop">
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="edit-profile-title" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head" id="edit-profile-title">
              <Icon name="edit" />{t("Edit profile")}<span className="mono muted">{editId}</span>
              <button type="button" className="modal-close" aria-label={t("Close")} onClick={closeEdit}><Icon name="close" className="sm" /></button>
            </div>
            <div className="modal-body">
              {editErr && <div className="modal-err"><Icon name="alert" className="sm" />{editErr}</div>}
              {editLoading ? (
                <p className="hint" role="status">{t("Loading profile…")}</p>
              ) : (
                <>
                  {editForm.proxyError && <div className="modal-err"><Icon name="alert" className="sm" />{t("Stored proxy quarantined: {error}. Replace it below or clear the field.", { error: editForm.proxyError })}</div>}
                  {(editLive || (!isCloudMode && editRunning)) && (
                    <p className="hint" role="status">
                      {editLive
                        ? t("This browser is open. Changes save to this device now and sync to Cloud when it closes. Proxy and fingerprint changes apply at the next start.")
                        : t("This browser is open. Changes save now. Proxy and fingerprint changes apply at the next start.")}
                    </p>
                  )}
                  {!isCloudMode && editMobile && (
                    <div className="persona-warning">
                      <strong><Icon name="warning" className="sm" />{t("Imported mobile persona cannot open safely")}</strong>
                      <span>
                        {t("Older AliasMode opened it as a desktop browser anyway: Android became Windows; iPhone/iPad became macOS. That looked usable, but it was not coherent mobile emulation.")}
                      </span>
                      <span>
                        {t("Convert it once to {system} desktop. Cookies, login/session, proxy, timezone, credentials and fingerprint seed stay intact", { system: editMobile.platform === "macos" ? "macOS" : "Windows" })}
                        {editMobile.screenChanged ? t("; the mobile-sized screen becomes {screen}", { screen: editMobile.resolution }) : t("; the existing desktop-sized screen stays intact")}.
                      </span>
                      <button className="btn persona-convert" disabled={editSaving} onClick={convertEditedMobile}>
                        {editSaving ? t("Converting…") : t("Convert to {system} desktop", { system: editMobile.platform === "macos" ? "macOS" : "Windows" })}
                      </button>
                    </div>
                  )}
                  <div className="fld-row">
                    <label className="fld grow">
                      <span>{t("Name")}</span>
                      <input value={editForm.name ?? ""} onChange={(e) => setEF("name", e.target.value)} />
                    </label>
                    {!isCloudMode && (
                      <label className="fld no">
                        <span>{t("Custom NO.")}</span>
                        <input
                          value={editForm.customNo ?? ""}
                          inputMode="numeric"
                          maxLength={MAX_CUSTOM_NO}
                          placeholder={editSerial != null ? String(editSerial) : "auto"}
                          onChange={(e) => setEF("customNo", e.target.value.replace(/\D/g, "").slice(0, MAX_CUSTOM_NO))}
                        />
                        <small>{t("Digits only · blank uses the serial")}</small>
                      </label>
                    )}
                  </div>
                  <div className="fld-row">
                    <label className="fld grow">
                      <span>{t("Folder")}</span>
                      {canEditGroup(profiles.find((profile) => profile.id === editId)?.group ?? "")
                        ? <GroupPicker value={editForm.group ?? ""} onChange={(v) => setEF("group", v)} groups={editableGroups} allowCreate={!isCloudMode} />
                        : <input value={editForm.group ?? ""} readOnly />}
                    </label>
                    <label className="fld grow">
                      <span>{t("Platform")}</span>
                      <PlatformPicker value={editForm.platform ?? ""} onChange={(v) => setEF("platform", v)} />
                    </label>
                  </div>
                  {!outreachOfferDismissed && ["x.com", "linkedin.com", "telegram.org"].includes(editForm.platform ?? "") && (
                    <div className="outreach-offer hint">
                      <span>{t("Need outreach campaigns?")}</span>
                      <a href="https://xreacher.com/?utm_source=aliasmode&utm_medium=app&utm_campaign=outreach&utm_content=profile-editor" target="_blank" rel="noreferrer">{t("Run outreach with Xreacher ↗")}</a>
                      <button type="button" className="btn xs ghost" aria-label={t("Dismiss Xreacher offer")} onClick={() => {
                        setOutreachOfferDismissed(true);
                        writeSetting("aliasmode.offers.xreacherDismissed", "1");
                      }}><Icon name="close" className="sm" /></button>
                    </div>
                  )}
                  <label className="fld">
                    <span>{t("Browser")}</span>
                    <input value={editEngine ? browserLabel(editEngine, editChromiumRuntime) : ""} readOnly className="ro" />
                    {editEngine && <small>{editEngine === "firefox"
                      ? t("Native Firefox profile · Playwright, MCP, and Firefox add-ons.")
                      : t("CDP, PDF, and Chrome extensions are available.")}</small>}
                    {editEngine === "chromium" && !editChromiumRuntime && <small>{t(CLOAKBROWSER_NOTE)}</small>}
                  </label>
                  <label className="fld">
                    <span>{t("Tags")} <span className="muted">{t("(comma-separated)")}</span></span>
                    <input value={editForm.tags ?? ""} placeholder="warmup, us, priority" onChange={(e) => setEF("tags", e.target.value)} />
                  </label>
                  <label className="fld">
                    <span>{t("Notes")}</span>
                    <textarea className="notes" rows={2} value={editForm.notes ?? ""} onChange={(e) => setEF("notes", e.target.value)} />
                  </label>
                  <RunOnOpenField profileId={editId} />
                  <div className="proxy-paste-row">
                    <label className="fld grow">
                      <span>{t("Paste proxy to autofill")} <span className="muted">{t("(auto-detects HTTP/HTTPS/SOCKS5 · host:port:user:pass or URL)")}</span></span>
                      <input
                        type="password"
                        autoComplete="off"
                        value={editProxyPaste}
                        placeholder={t("Paste here — credentials stay hidden")}
                        onChange={(e) => { setEditProxyPaste(e.target.value); setEditProxyPasteOk(null); setEditProxyPasteErr(null); }}
                        onPaste={(e) => {
                          const pasted = e.clipboardData.getData("text");
                          if (pasted) { e.preventDefault(); applyEditProxyPaste(pasted); }
                        }}
                        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); applyEditProxyPaste(editProxyPaste); } }}
                      />
                    </label>
                    <button type="button" className="btn" onClick={() => void pasteEditProxyFromClipboard()} title={t("Read proxy from clipboard and split protocol, host, port, username, and password")}>
                      <Icon name="copy" className="sm" />{t("Paste from clipboard")}
                    </button>
                    <button type="button" className="btn accent" disabled={!editProxyPaste.trim()} onClick={() => applyEditProxyPaste(editProxyPaste)}>{t("Autofill")}</button>
                  </div>
                  {editProxyPasteOk && <div className="proxy-paste-ok"><Icon name="check" className="sm" />{editProxyPasteOk}</div>}
                  {editProxyPasteErr && <div className="modal-err" role="alert"><Icon name="alert" className="sm" />{editProxyPasteErr}</div>}
                  <div className="fld-row">
                    <label className="fld type">
                      <span>{t("Proxy type")}</span>
                      <select value={editForm.proxyType ?? "http"} onChange={(e) => setEF("proxyType", e.target.value)}>
                        <option value="http">http</option>
                        <option value="https">https</option>
                        <option value="socks5">socks5</option>
                      </select>
                    </label>
                    <label className="fld grow">
                      <span>{t("Host")}</span>
                      <input value={editProxyFields.host} placeholder={t("blank = no proxy")} onPaste={onEditProxyFieldPaste} onChange={(e) => setEditProxyField("host", e.target.value)} />
                    </label>
                    <label className="fld port">
                      <span>{t("Port")}</span>
                      <input value={editProxyFields.port} inputMode="numeric" placeholder="8080" onPaste={onEditProxyFieldPaste} onChange={(e) => setEditProxyField("port", e.target.value)} />
                    </label>
                  </div>
                  <div className="fld-row">
                    <label className="fld grow">
                      <span>{t("Proxy user")}</span>
                      <input value={editProxyFields.user} onPaste={onEditProxyFieldPaste} onChange={(e) => setEditProxyField("user", e.target.value)} />
                    </label>
                    <label className="fld grow">
                      <span>{t("Proxy pass")}</span>
                      <input type="password" value={editProxyFields.pass} onChange={(e) => setEditProxyField("pass", e.target.value)} />
                    </label>
                  </div>
                  <small className="muted">{t("Leave blank to launch on a direct connection.")}</small>
                  <div className="proxy-check-actions">
                    <button
                      type="button"
                      className="btn proxy-check-btn"
                      disabled={editProxyCheck.checking || timezoneBusy || !editHasProxy}
                      aria-busy={editProxyCheck.checking}
                      onClick={checkEditedProxy}
                    >
                      <Icon name="activity" className="sm" />
                      {editProxyCheck.checking ? t("Checking…") : t("Check proxy")}
                    </button>
                    {editHasProxy && (
                      <button type="button" className="btn ghost" disabled={editSaving || timezoneBusy} onClick={clearEditProxy}>
                        {t("Clear proxy")}
                      </button>
                    )}
                  </div>
                  {editProxyHint && (
                    <ProxyTypeHint hint={editProxyHint} busy={editSaving}
                      onUseType={(type, result) => {
                        setEF("proxy", withProxyType(editForm.proxy ?? "", type));
                        setEF("proxyType", type);
                        setEditProxyCheck({ checking: false, result, error: null });
                      }}
                      onSaveAnyway={() => void saveEdit(true)} />
                  )}
                  <ProxyCheckFeedback hasProxy={editHasProxy} state={editProxyCheck} hinted={!!editProxyHint} />
                  {!isCloudMode && !appMode?.legacyRemote && (
                    <>
                      <div className="proxy-check-actions">
                        <button
                          type="button"
                          className="btn proxy-check-btn"
                          disabled={timezoneBusy || editSaving || editProxyChanged || !!editForm.proxyError || editLive}
                          onClick={refreshEditedTimezone}
                        >
                          <Icon name="activity" className="sm" />
                          {timezoneBusy ? t("Looking up timezone and language…") : editHasProxy ? t("Set timezone and language from proxy") : t("Use current connection timezone and language")}
                        </button>
                      </div>
                      <p className="hint">{editProxyChanged
                        ? t("Save proxy changes before setting the timezone.")
                        : t("This action saves the timezone immediately. It applies the next time this profile opens.")}</p>
                    </>
                  )}
                  {editForm.locale && localeTimezoneMismatch(editForm.locale, editForm.timezone ?? "") && (
                    <p className="hint">{t("This language does not match the timezone's country. Use “Set timezone and language from proxy” to match them.")}</p>
                  )}
                  <details className="fingerprint-settings" open={editCredsOpen} onToggle={(event) => setEditCredsOpen(event.currentTarget.open)}>
                    <summary>
                      <span>{t("Account credentials")}</span>
                      <span className="automatic-badge">{t("Optional")}</span>
                    </summary>
                    <div className="proxy-settings">
                    <div className="fld-row">
                      <CopyField label={t("Username")} value={editForm.username ?? ""} onChange={(value) => setEF("username", value)} />
                      <CopyField label={t("Password")} value={editForm.password ?? ""} onChange={(value) => setEF("password", value)} />
                    </div>
                    <div className="fld-row">
                      <CopyField label={t("Email")} value={editForm.email ?? ""} onChange={(value) => setEF("email", value)} />
                      <CopyField label={t("Email password")} value={editForm.emailPassword ?? ""} onChange={(value) => setEF("emailPassword", value)} />
                    </div>
                    <CopyField label={t("2FA secret")} value={editForm.twofa ?? ""} onChange={(value) => setEF("twofa", value)} />
                    {!isCloudMode && editTotp && (
                      <div className="authrow">
                        <span className="authlabel">{t("Authenticator")}</span>
                        <span className="authcode">{editTotp.code.slice(0, 3)} {editTotp.code.slice(3)}</span>
                        <span className="authsecs" title={t("seconds until it refreshes")}>{editTotp.secs}s</span>
                        <button className="btn xs" onClick={() => navigator.clipboard?.writeText(editTotp.code)}>
                          <Icon name="copy" className="sm" />{t("Copy")}
                        </button>
                      </div>
                    )}
                    </div>
                  </details>
                  {editEngine && !appMode?.legacyRemote && (
                    <FingerprintPresetPicker
                      key={editId}
                      presets={presets}
                      currentSettings={() => ({
                        screen: editForm.resolution ?? "", platformOs: editForm.platformOs ?? "", timezone: editForm.timezone ?? "",
                        locale: editForm.locale ?? "", cores: editForm.cores ?? "", ...(editForm.blockMedia === "1" ? { blockMedia: true as const } : {}),
                      })}
                      onApply={(preset) => {
                        const set = presetEditFields(preset.settings, editEngine);
                        setEditForm((current) => ({
                          ...current,
                          ...Object.fromEntries(Object.entries(set).map(([key, value]) => [key, value === true ? "1" : String(value)])),
                        }));
                      }}
                      onPresetsChange={setPresets}
                      disabled={editSaving || timezoneBusy || editLoading}
                    />
                  )}
                  {editEngine && <FingerprintSettings
                    engine={editEngine} chromiumRuntime={editChromiumRuntime} screen={editForm.resolution ?? ""} onScreenChange={(value) => setEF("resolution", value)}
                    platformOs={editForm.platformOs ?? ""} onPlatformOsChange={editEngine === "chromium" ? (value) => setEF("platformOs", value) : undefined}
                    timezone={editForm.timezone ?? ""} onTimezoneChange={(value) => setEF("timezone", value)}
                    locale={editForm.locale ?? ""} onLocaleChange={(value) => setEF("locale", value)}
                    cores={editForm.cores ?? ""} onCoresChange={(value) => setEF("cores", value)}
                    seed={editForm.fingerprintSeed ?? ""} onSeedChange={(value) => setEF("fingerprintSeed", value)}
                    disabled={editSaving || timezoneBusy}
                    onUndo={() => setEditForm((form) => ({ ...form, ...editInitialFingerprint }))}
                    hardware={editHardware}
                    hostOs={appMode?.hostOs}
                  />}
                  <label className="extchk">
                    <input type="checkbox" checked={editForm.blockMedia === "1"} disabled={editSaving} onChange={(e) => setEF("blockMedia", e.target.checked ? "1" : "")} />
                    <span>{t("Save proxy traffic: block images")}</span>
                  </label>
                  {editForm.blockMedia === "1" && <p className="formnote">{t("Firefox profiles also stop videos from playing by themselves. Captchas and some sites may break.")}</p>}
                  {editExtensionChoices.length > 0 && (
                    <div className="fld">
                      <span>{t("Extensions")}</span>
                      <div className="extassign">
                        {editExtensionChoices.map((x) => (
                          <KeyedFragment key={x.id}>
                            <label className="extchk">
                              <input type="checkbox" checked={editExts.includes(x.id)} onChange={() => toggleEditExt(x.id)} />
                              <span>{x.name}{x.missing && <span className="muted">{t(" · Not installed on this device")}</span>}</span>
                            </label>
                            {editHasProxy && editExts.includes(x.id) && x.controlsProxy && <ExtensionProxyWarning />}
                          </KeyedFragment>
                        ))}
                      </div>
                    </div>
                  )}
                  <p className="formnote">
                    {t("Cookies and locked fingerprint values are preserved. Only editable fields change.")}
                    {t(" Extensions load when the browser opens.")}
                  </p>
                </>
              )}
            </div>
            <div className="modal-foot">
              <button className="btn ghost" onClick={closeEdit}>{t("Cancel")}</button>
              <button className="btn primary" disabled={editSaving || editLoading || timezoneBusy} onClick={() => void saveEdit()}>{editSaving ? (editProxyCheck.checking ? t("Checking proxy…") : t("Saving…")) : t("Save changes")}</button>
            </div>
          </div>
        </div>
      )}

      {showBulk && (
        /* Form dialog: a stray backdrop click must not discard typed input —
           close via Cancel, the X, or Escape (the backdrop has no onClick). */
        <div className="modal-backdrop">
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <Icon name="fileImport" />{t("Import profiles")}
              <button type="button" className="modal-close" aria-label={t("Close")} onClick={closeBulk}><Icon name="close" className="sm" /></button>
            </div>
            <div className="modal-body">
              {bulkErr && <div className="modal-err"><Icon name="alert" className="sm" />{bulkErr}</div>}
              <ol className="steps">
                <li>{t("Export profiles from your previous browser as TXT, CSV, JSON, or XLSX.")}</li>
                <li>{t("Add the files below and choose a destination group.")}</li>
                <li>{t("Click Import profiles. Only data included in the export can transfer.")}</li>
              </ol>
              <p className="hint">{t("Encrypted or proprietary profile archives cannot be imported. Use a readable export instead.")}</p>

              <div className="segmented" role="tablist" aria-label={t("Import source")}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={bulkSource === "file"}
                  className={bulkSource === "file" ? "active" : ""}
                  onClick={() => { setBulkSource("file"); setBulkText(""); }}
                >
                  <Icon name="fileImport" className="sm" />{t("From file")}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={bulkSource === "paste"}
                  className={bulkSource === "paste" ? "active" : ""}
                  onClick={() => { setBulkSource("paste"); setBulkFiles([]); }}
                >
                  <Icon name="copy" className="sm" />{t("Paste text")}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={false}
                  onClick={() => { closeBulk(); openBatchProxies(); }}
                >
                  <Icon name="activity" className="sm" />{t("Proxy list")}
                </button>
              </div>

              {bulkSource === "file" ? (
                <>
                  <div
                    className={`bulkdrop${bulkOver ? " over" : ""}`}
                    onClick={() => bulkFileRef.current?.click()}
                    onDragOver={(e) => { e.preventDefault(); if (!bulkOver) setBulkOver(true); }}
                    onDragLeave={(e) => { e.preventDefault(); setBulkOver(false); }}
                    onDrop={(e) => { e.preventDefault(); setBulkOver(false); if (e.dataTransfer.files?.length) setBulkFiles(Array.from(e.dataTransfer.files)); }}
                  >
                    <Icon name="fileImport" />
                    <b>{t("Drag & drop files, or click to choose")}</b>
                    <div className="sub">{t("Readable TXT, CSV, JSON, or XLSX exports from AdsPower, GoLogin, Multilogin, Dolphin Anty, HideMyAcc, Incogniton, Donut, and similar browsers")}</div>
                  </div>
                  {bulkFiles.length > 0 && (
                    <div className="filelist">
                      {bulkFiles.map((file) => (
                        <span className="filechip" key={file.name}>
                          <Icon name="file" className="sm" />
                          <span className="fname">{file.name}</span>
                          <button
                            type="button"
                            aria-label={t("Remove {name}", { name: file.name })}
                            onClick={() => setBulkFiles((files) => files.filter((candidate) => candidate !== file))}
                          ><Icon name="close" className="sm" /></button>
                        </span>
                      ))}
                      <button type="button" className="btn xs ghost" onClick={() => setBulkFiles([])}>{t("Clear all")}</button>
                    </div>
                  )}
                </>
              ) : (
                <label className="fld">
                  <span>{t("AdsPower TXT records")}</span>
                  <textarea
                    rows={9}
                    value={bulkText}
                    placeholder={"id=k1example01\ngroup=Warmup\nname=alice\n…"}
                    onChange={(event) => setBulkText(event.target.value)}
                  />
                  <small>{pastedRecordCount === null
                    ? t("Paste one or more key=value records, separated by a line of asterisks.")
                    : pastedRecordCount === 1
                      ? t("1 record detected — each one starts with its own id= line.")
                      : t("{count} records detected — each one starts with its own id= line.", { count: pastedRecordCount })}</small>
                </label>
              )}

              <input
                ref={bulkFileRef}
                type="file"
                multiple
                accept=".csv,.txt,.json,.xlsx,text/plain,text/csv,application/json,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                style={{ display: "none" }}
                onChange={(e) => { if (e.target.files) setBulkFiles(Array.from(e.target.files)); e.target.value = ""; }}
              />

              <div className="fld-row">
                <label className="fld grow">
                  <span>{isCloudMode ? t("Destination folder") : t("Assign to group")}</span>
                  <GroupPicker value={bulkGroup} onChange={setBulkGroup} groups={isCloudMode ? editableGroups : existingGroups} allowCreate={!isCloudMode} />
                </label>
                <label className="fld grow">
                  <span>{t("Platform")}</span>
                  <select value={bulkPlatform} onChange={(e) => setBulkPlatform(e.target.value)}>
                    {KNOWN_PLATFORMS.map((platform) => <option key={platform.value} value={platform.value}>{platform.label}</option>)}
                  </select>
                </label>
              </div>
              <p className="formnote">
                {t("Anything chosen above overrides that field on every imported record, including provider exports that already carry a group.")}
              </p>
              <p className="formnote">
                {t("An AliasMode export also carries")} <code>seed</code> {t("(seed)")}, <code>timezone</code>{t("(timezone)")}{t(" and ")}{" "}
                <code>platform_os</code>{t("(operating system)")}{t(", which recreate the exact browser fingerprint. Its")}{" "}
                <code>fp_*</code> {t("columns are a")} <b>{t("record")}</b>{" "}
                {t("of the fingerprint that was measured, not settings — they are checked after the browser opens, never applied to it.")}
              </p>
            </div>
            <div className="modal-foot">
              <button className="tlink" onClick={() => downloadText("aliasmode-template.csv", CSV_TEMPLATE, "text/csv")}>
                <Icon name="export" className="sm" />{t("CSV template")}
              </button>
              <button className="tlink" onClick={() => downloadText("aliasmode-example.txt", TXT_EXAMPLE, "text/plain")}>
                <Icon name="export" className="sm" />{t(".txt example")}
              </button>
              <span className="spacer" />
              <button className="btn ghost" onClick={closeBulk}>{t("Cancel")}</button>
              <button className="btn primary" disabled={bulkBusy || (!bulkFiles.length && !bulkText.trim()) || (isCloudMode && !bulkGroup)} onClick={submitBulk}>
                <Icon name="fileImport" className="sm" />{bulkBusy ? t("Importing…") : t("Import profiles")}
              </button>
            </div>
          </div>
        </div>
      )}

      {showBatchProxies && (
        <div className="modal-backdrop">
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="batch-proxies-title" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head" id="batch-proxies-title">
              <Icon name="activity" />{t("Create profiles from proxy list")}
              <button type="button" className="modal-close" aria-label={t("Close")} disabled={batchProxyBusy} onClick={closeBatchProxies}><Icon name="close" className="sm" /></button>
            </div>
            <div className="modal-body">
              <div className="segmented" role="tablist" aria-label={t("Import source")}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={false}
                  disabled={batchProxyBusy}
                  onClick={() => { closeBatchProxies(); openBulk(); }}
                >
                  <Icon name="fileImport" className="sm" />{t("From file")}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={false}
                  disabled={batchProxyBusy}
                  onClick={() => { closeBatchProxies(); openBulk(); setBulkSource("paste"); }}
                >
                  <Icon name="copy" className="sm" />{t("Paste text")}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={true}
                  className="active"
                >
                  <Icon name="activity" className="sm" />{t("Proxy list")}
                </button>
              </div>
              <p className="hint">{t("Paste one proxy per line to create one profile per proxy. Protocols (http://, https://, socks5://) are detected automatically; lines without a scheme use the default proxy type below.")}</p>
              {batchProxyNotice && <div className="modal-ok" role="status"><Icon name="check" className="sm" />{batchProxyNotice}</div>}
              {batchProxyErr && <div className="modal-err" role="alert"><Icon name="alert" className="sm" />{batchProxyErr}</div>}

              <div className="fld">
                <div className="fld-row" style={{ alignItems: "center", justifyContent: "space-between" }}>
                  <span>{t("Proxy list")} <span className="muted">{t("(one per line · # comments and blank lines skipped)")}</span></span>
                  <span style={{ display: "inline-flex", gap: 6 }}>
                    <button type="button" className="btn xs" disabled={batchProxyBusy} onClick={() => void pasteBatchProxiesFromClipboard()}>
                      <Icon name="copy" className="sm" />{t("Paste from clipboard")}
                    </button>
                    {batchProxyText && (
                      <button type="button" className="btn xs ghost" disabled={batchProxyBusy} onClick={() => { setBatchProxyText(""); setBatchProxyErr(null); setBatchProxyNotice(null); }}>
                        {t("Clear")}
                      </button>
                    )}
                  </span>
                </div>
                <textarea
                  rows={7}
                  spellCheck={false}
                  autoComplete="off"
                  disabled={batchProxyBusy}
                  value={batchProxyText}
                  placeholder={"socks5://user:pass@1.2.3.4:1080\nhttp://user:pass@proxy.example.com:8080\n1.2.3.5:8080:user:pass\nuser:pass@1.2.3.6:8080"}
                  onChange={(event) => { setBatchProxyText(event.target.value); setBatchProxyErr(null); }}
                />
                <small>
                  {batchProxyParsed.totalLines === 0
                    ? t("Accepts URLs, host:port:user:pass, user:pass@host:port, IPv6, and space/tab-separated lines.")
                    : (() => {
                        const counts = { http: 0, https: 0, socks5: 0 };
                        for (const entry of batchProxyParsed.valid) counts[entry.proxy.type]++;
                        const breakdown = ([
                          counts.http ? `${counts.http} HTTP` : "",
                          counts.https ? `${counts.https} HTTPS` : "",
                          counts.socks5 ? `${counts.socks5} SOCKS5` : "",
                        ]).filter(Boolean).join(" · ");
                        const parts = [
                          t("{count} valid proxy(ies)", { count: batchProxyParsed.valid.length }) + (breakdown ? ` (${breakdown})` : ""),
                          ...(batchProxyParsed.errors.length ? [t("{count} invalid line(s)", { count: batchProxyParsed.errors.length })] : []),
                          ...(batchProxyParsed.duplicates ? [t("{count} duplicate(s) skipped", { count: batchProxyParsed.duplicates })] : []),
                        ];
                        return parts.join(" · ");
                      })()}
                </small>
              </div>

              {batchProxyParsed.valid.length > 0 && (
                <div className="fld">
                  <span>{t("Parsed preview")}</span>
                  <div style={{ maxHeight: 132, overflowY: "auto", border: "1px solid var(--line)", borderRadius: "var(--r-md)", padding: "6px 10px", background: "var(--surface-sunken)", fontSize: 12 }}>
                    {batchProxyParsed.valid.slice(0, 8).map((entry, idx) => (
                      <div key={`${entry.line}-${idx}`} style={{ display: "flex", alignItems: "center", gap: 8, padding: "2px 0" }}>
                        <span className="muted mono" style={{ minWidth: 32 }}>#{entry.line}</span>
                        <span className="filechip" style={{ height: 20, padding: "0 6px" }}>{proxyTypeLabel(entry.proxy.type)}</span>
                        <span className="mono">{formatProxyDisplay(entry.proxy)}</span>
                        {entry.proxy.user && <span className="muted mono">({entry.proxy.user})</span>}
                      </div>
                    ))}
                    {batchProxyParsed.valid.length > 8 && (
                      <div className="muted" style={{ paddingTop: 4 }}>
                        {t("… and {count} more", { count: batchProxyParsed.valid.length - 8 })}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {batchProxyParsed.errors.length > 0 && (
                <div className="modal-err" role="alert" style={{ flexDirection: "column", alignItems: "flex-start", gap: 4 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <Icon name="alert" className="sm" />
                    <strong>{t("{count} line(s) could not be parsed (skipped on create):", { count: batchProxyParsed.errors.length })}</strong>
                  </div>
                  {batchProxyParsed.errors.slice(0, 6).map((item) => (
                    <div key={item.line} className="mono" style={{ fontSize: 11.5 }}>
                      {t("Line {line}: {error}", { line: item.line, error: item.error })}
                    </div>
                  ))}
                  {batchProxyParsed.errors.length > 6 && (
                    <div style={{ fontSize: 11.5 }}>{t("… and {count} more", { count: batchProxyParsed.errors.length - 6 })}</div>
                  )}
                </div>
              )}

              <div className="fld-row">
                <label className="fld grow">
                  <span>{t("Name prefix")}</span>
                  <input
                    value={batchProxyPrefix}
                    disabled={batchProxyBusy}
                    placeholder="Profile"
                    onChange={(event) => setBatchProxyPrefix(event.target.value)}
                  />
                  <small>{batchProxyPrefix.trim()
                    ? t("Profiles will be named “{prefix} 1”, “{prefix} 2”, …", { prefix: batchProxyPrefix.trim() })
                    : t("Blank uses auto-generated names.")}</small>
                </label>
                <label className="fld grow">
                  <span>{isCloudMode ? t("Destination folder") : t("Assign to group")}</span>
                  <GroupPicker value={batchProxyGroup} onChange={setBatchProxyGroup} groups={editableGroups} allowCreate={!isCloudMode} />
                </label>
              </div>

              <div className="fld-row">
                <label className="fld grow">
                  <span>{t("Browser")}</span>
                  <select value={batchProxyEngine} disabled={batchProxyBusy} onChange={(event) => setBatchProxyEngine(event.target.value as "chromium" | "firefox")}>
                    <option value="chromium">{t("Chrome")}</option>
                    <option value="firefox">{t("Firefox")}</option>
                  </select>
                </label>
                <label className="fld grow">
                  <span>{t("Default proxy type")} <span className="muted">{t("(when omitted)")}</span></span>
                  <select value={batchProxyDefaultType} disabled={batchProxyBusy} onChange={(event) => setBatchProxyDefaultType(event.target.value as ProxyKind)}>
                    <option value="http">HTTP</option>
                    <option value="socks5">SOCKS5</option>
                  </select>
                </label>
              </div>

              <label className="extchk">
                <input type="checkbox" checked={batchProxyDeduplicate} disabled={batchProxyBusy} onChange={(event) => setBatchProxyDeduplicate(event.target.checked)} />
                <span>{t("Skip duplicate proxies")}</span>
              </label>
            </div>
            <div className="modal-foot">
              {batchProxyProgress && (
                <span className="hint" role="status">
                  {t("Creating {completed} / {total}…", { completed: batchProxyProgress.completed, total: batchProxyProgress.total })}
                </span>
              )}
              <span className="spacer" />
              <button type="button" className="btn ghost" disabled={batchProxyBusy} onClick={closeBatchProxies}>{t("Cancel")}</button>
              <button
                type="button"
                className="btn primary"
                disabled={batchProxyBusy || batchProxyParsed.valid.length === 0}
                onClick={() => void submitBatchProxies()}
              >
                <Icon name="plus" className="sm" />
                {batchProxyBusy
                  ? t("Creating…")
                  : batchProxyParsed.valid.length === 1
                    ? t("Create 1 profile")
                    : t("Create {count} profiles", { count: batchProxyParsed.valid.length })}
              </button>
            </div>
          </div>
        </div>
      )}

      {showUpdate && (
        /* Form dialog: a stray backdrop click must not discard typed input —
           close via Cancel, the X, or Escape (the backdrop has no onClick). */
        <div className="modal-backdrop">
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">{t("Update profiles from file")}<button type="button" className="modal-close" aria-label={t("Close")} onClick={() => setShowUpdate(false)}><Icon name="close" className="sm" /></button></div>
            <div className="modal-body">
              {updateErr && <div className="modal-err"><Icon name="alert" className="sm" />{updateErr}</div>}
              {updateResult && <div className="modal-ok"><Icon name="check" className="sm" />{updateResult}</div>}
              <ol className="steps">
                <li><b>{t("Export")}</b> {t("the profiles you want to change — that gives you a file with each profile's")} <code>id</code> {t("(how rows are matched).")}</li>
                <li><b>{t("Edit")}</b> {t("the columns you want (name, username, password, 2FA, proxy…). Keep the")} <code>id</code> {t("column; delete any column you don't want to touch.")}</li>
                {!isCloudMode && <li>{t("Add a")} <code>custom_no</code> {t("column to renumber profiles in bulk — that number shows in the roster and in the launched browser's window title.")}</li>}
                <li><b>{t("Re-upload")}</b> {t("the edited file below. IDs in the file determine which profiles change, not the current selection. Cookies & fingerprints are preserved — editing a")} <code>cookie</code> or <code>ua</code> {t("column has no effect.")}</li>
                {isCloudMode && <li>{t("Close profiles before updating. Each Cloud profile saves separately; successful updates remain saved if other profiles fail.")}</li>}
              </ol>
              <div className="updexport">
                {selected.size > 0 ? (
                  <span>
                    {t("Export {count} selected:", { count: selected.size })}&nbsp;
                    <button className="tlink" onClick={() => exportSelected("csv")}><Icon name="export" className="sm" />{t("CSV")}</button>
                    &nbsp;·&nbsp;
                    <button className="tlink" onClick={() => exportSelected("txt")}><Icon name="export" className="sm" />{t(".txt")}</button>
                    &nbsp;·&nbsp;
                    <button className="tlink" onClick={() => exportSelected("xlsx")}><Icon name="export" className="sm" />{t("Excel")}</button>
                  </span>
                ) : (
                  <span className="hint">{t("Tip: select profiles first, then export here to get an editable file.")}</span>
                )}
                <span className="grow" />
                <button className="tlink" onClick={() => downloadText("aliasmode-update-template.csv", UPDATE_TEMPLATE_CSV, "text/csv")}><Icon name="export" className="sm" />{t("example sheet")}</button>
              </div>
              <div
                className={`bulkdrop${updateOver ? " over" : ""}`}
                onClick={() => updateFileRef.current?.click()}
                onDragOver={(e) => { e.preventDefault(); if (!updateOver) setUpdateOver(true); }}
                onDragLeave={(e) => { e.preventDefault(); setUpdateOver(false); }}
                onDrop={(e) => { e.preventDefault(); setUpdateOver(false); if (e.dataTransfer.files?.[0]) setUpdateFile(e.dataTransfer.files[0]); }}
              >
                <Icon name="export" />
                <b>{t("Drag & drop the edited file, or click to choose")}</b>
                <div className="sub">{t("CSV, .txt or Excel .xlsx with an id column")}</div>
              </div>
              <input
                ref={updateFileRef}
                type="file"
                accept=".csv,.txt,.xlsx,text/plain,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                style={{ display: "none" }}
                onChange={(e) => { if (e.target.files?.[0]) setUpdateFile(e.target.files[0]); e.target.value = ""; }}
              />
              {updateFile && <div className="bulkfiles"><Icon name="file" className="sm" />{t("Selected:")} <b>{updateFile.name}</b></div>}
            </div>
            <div className="modal-foot">
              <button className="btn ghost" onClick={() => setShowUpdate(false)}>{t("Close")}</button>
              <button className="btn primary" disabled={updateBusy || !updateFile} onClick={submitUpdate}>{updateBusy ? t("Updating…") : t("Update profiles")}</button>
            </div>
          </div>
        </div>
      )}
      <ScriptRunPanel
        open={scriptRunOpen}
        selectedProfiles={scriptRunProfiles}
        onClose={() => setScriptRunOpen(false)}
        onAskAgent={sendToAgent}
      />
    </div>
    </ProxyStoreContext.Provider>
  );
}

const rootElement = document.getElementById("root")!;
// The desktop shell opens outside links itself, from its allowlist. Its shell plugin also listens on
// <body>: it cancels the click and asks for a command that AliasMode does not grant, so the link does
// nothing. Stop the click here, so every outside link takes the allowlist path.
rootElement.addEventListener("click", (event) => {
  if (event.target instanceof Element && event.target.closest('a[target="_blank"]')) event.stopPropagation();
});
const root = createRoot(rootElement);
root.render(
  <I18nProvider>
    <ConfirmProvider>
      <App />
    </ConfirmProvider>
  </I18nProvider>
);
