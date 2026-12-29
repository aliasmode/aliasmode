/**
 * Speech voices and media devices for an AliasMode Firefox profile. Without a list of its own a profile
 * would show the voices installed on this computer (a Russian Windows has Russian ones), the same in all
 * its profiles, and a desktop with no media devices is a headless tell.
 * The model of the media devices comes from the Camoufox launcher (firefox-data/, MIT, see LICENSE
 * there): the sound cards, headsets, displays and cameras common on each system. The voices are
 * those that stock Windows, macOS and Ubuntu register themselves.
 */
import windowsVoices from "./firefox-data/windows-voices.json";
import macVoiceLists from "./firefox-data/mac-voices.json";
import speechdLists from "./firefox-data/speechd-voices.json";
import mediaCatalogue from "./firefox-data/media-devices.json";
import { seedFraction } from "./fingerprint.ts";
import type { JsonValue } from "./types.ts";

export type PersonaOs = "windows" | "macos" | "linux";
type OsKey = "win" | "mac" | "lin";
const OS_KEYS: Record<PersonaOs, OsKey> = { windows: "win", macos: "mac", linux: "lin" };

interface MediaItem { w?: number; mics?: string[]; outs?: string[]; cam?: string; mic?: string | null }
interface MediaSystem {
  cards: MediaItem[]; headsets: MediaItem[]; displays: MediaItem[]; cameras: MediaItem[];
  p_headset?: number; p_display?: number; p_extra_camera?: number; monitor_sources?: boolean;
}

/** A Mulberry32 stream: the same seed always gives the same draws. */
function draws(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    const value = seedFraction(state);
    state = (state + 0x6d2b79f5) >>> 0;
    return value;
  };
}

function pick<T>(random: () => number, items: readonly T[], weight: (item: T) => number): T {
  let remaining = random() * items.reduce((sum, item) => sum + weight(item), 0);
  for (const item of items) {
    remaining -= weight(item);
    if (remaining < 0) return item;
  }
  return items.at(-1)!;
}

function sample<T>(random: () => number, items: readonly T[], count: number, weight: (item: T) => number): T[] {
  const pool = [...items];
  const chosen: T[] = [];
  while (pool.length && chosen.length < count) {
    const item = pick(random, pool, weight);
    pool.splice(pool.indexOf(item), 1);
    chosen.push(item);
  }
  return chosen;
}

/**
 * The voices that each speech pack of Windows installs, as its registry has them ("oneCore", and the
 * older "Desktop" voices that some packs bring too), in the order of their registry keys. Captured on
 * Windows 11 by installing `Language.TextToSpeech` of every language.
 */
const WINDOWS_VOICES = windowsVoices as Record<string, { oneCore: string[]; desktop?: string[] }>;
/** The pack of a language that has several, or of a locale that has none of its own. */
const WINDOWS_MAIN_PACK: Record<string, string> = {
  ar: "ar-SA", de: "de-DE", en: "en-US", es: "es-MX", fr: "fr-FR", nl: "nl-NL", pt: "pt-BR", zh: "zh-CN", "zh-MO": "zh-HK",
};
/** Speech packs of a second language, by how common they are. */
const SECOND_LANGUAGES: Array<[pack: string, weight: number]> = [
  ["en-GB", 10], ["en-AU", 2], ["en-CA", 2], ["en-IE", 1], ["en-IN", 4], ["de-DE", 10], ["fr-FR", 10], ["es-ES", 10], ["es-MX", 5], ["it-IT", 6],
  ["pt-BR", 5], ["pt-PT", 2], ["nl-NL", 4], ["pl-PL", 4], ["cs-CZ", 2], ["el-GR", 1.5], ["he-IL", 1.5], ["ar-SA", 3], ["tr-TR", 3],
];

interface Voice { name: string; lang: string; voiceUri: string; isDefault: boolean; isLocalService: boolean }

/**
 * The voices of a Windows in this display language: its own speech pack, sometimes that of English,
 * and in 62% those of other languages, as in AliasMode Chromium. Windows gives the voices in the
 * order of their registry keys (deDE_Hedda), with the default voice and the first one swapped.
 * Stock Firefox marks no default there.
 */
function windowsVoiceList(locale: string, random: () => number): Voice[] {
  const language = locale.split("-")[0]!.toLowerCase();
  const own = WINDOWS_VOICES[locale] ? locale : WINDOWS_MAIN_PACK[locale] ?? WINDOWS_MAIN_PACK[language]
    ?? Object.keys(WINDOWS_VOICES).find((pack) => pack.startsWith(`${language}-`)) ?? "en-US";
  const chosen = new Set([own]);
  random(); // Unused: this way the profiles made before keep their second languages.
  if (random() < 0.35) chosen.add("en-US");
  if (random() < 0.62) {
    const count = pick(random, [1, 2, 3], (n) => [72, 22, 6][n - 1]!);
    const others = SECOND_LANGUAGES.filter(([pack]) => !chosen.has(pack));
    for (const [pack] of sample(random, others, count, ([, weight]) => weight)) chosen.add(pack);
  }
  return (["oneCore", "desktop"] as const).flatMap((kind) => {
    const voices = [...chosen].sort().flatMap((lang) => (WINDOWS_VOICES[lang]![kind] ?? []).map((name) => ({
      name, lang, voiceUri: `urn:moz-tts:sapi:${name}?${lang}`, isDefault: false, isLocalService: true,
    })));
    const first = voices.findIndex((voice) => voice.lang === own);
    if (first > 0) [voices[0], voices[first]] = [voices[first]!, voices[0]!];
    return voices;
  });
}

/**
 * The voices stock Firefox lists on a stock install of each macOS version, captured on GitHub
 * runners: [name, lang, identifier] in AVSpeechSynthesisVoice.speechVoices order, without the
 * Eloquence and novelty voices OSXSpeechSynthesizerService.mm leaves out. Newer versions weigh
 * more. Before macOS 26 the system language changes only the default. macOS 26 ("localeFirst")
 * lists the default first, then the other voices of its locale, then those of its language, each in
 * the stored order. Checked against stock Firefox 159 in 25 system languages of macOS 15 and 26.
 */
const MAC_VOICE_LISTS = macVoiceLists as Array<{ macos: string; weight: number; localeFirst?: boolean; voices: Array<[string, string, string]> }>;

/** The language's main region where macOS has voices for several (otherwise its only one). */
const MAC_MAIN_REGION: Record<string, string> = { en: "US", fr: "FR", nl: "NL", pt: "BR", zh: "CN" };

/**
 * The voice stock Firefox marks as the default on macOS: the one macOS gives for the display
 * language (OSXSpeechSynthesizerService.mm, voiceWithLanguage:currentLanguageCode), the system
 * voice of that locale or else of its language. A language macOS has no voice for has Samantha.
 * Latin America has Paulina (es-MX) before macOS 26 and Mónica (es-ES) since.
 */
function macDefaultVoice(voices: Array<{ lang: string; voiceUri: string }>, locale: string, spanish: string): number {
  const tag = new Intl.Locale(locale === "zh-MO" ? "zh-HK" : locale);
  const spoken = (voice: { lang: string }) => new Intl.Locale(voice.lang.replace("yue", "zh")); // the voice of Hong Kong since macOS 26
  const system = voices.flatMap((voice, index) => /^urn:moz-tts:osx:com\.apple\.voice\.(super-)?compact\./.test(voice.voiceUri)
    && spoken(voice).language === tag.language ? [index] : []);
  const region = (index: number) => spoken(voices[index]!).region;
  return system.find((index) => region(index) === tag.region)
    ?? system.find((index) => region(index) === (tag.language === "es" ? spanish : MAC_MAIN_REGION[tag.language]))
    ?? system[0]
    ?? voices.findIndex((voice) => voice.voiceUri.endsWith(".en-US.Samantha"));
}

/**
 * A Linux desktop's voices are speech-dispatcher's: every espeak-ng language, alone and with each
 * variant, as the languages x variants grid the engine expands (`voices:speechd`). The grids were
 * measured on stock Ubuntu 24.04 and 26.04 installs; a profile gets one release by its seed. Only a
 * Linux persona on another OS needs it: every Linux computer has the same grid, and there its voices speak.
 */
export function firefoxSpeechdGrid(seed: number): JsonValue {
  const releases = Object.values(speechdLists as Record<string, { speechd: JsonValue }>);
  return releases[Math.floor(draws(seed)() * releases.length)]!.speechd;
}

/** The voices of a Mac in this display language: the stock list of one macOS version, on a Mac that of its own (macOS 27 has the list of 26). */
function macVoiceList(locale: string, random: () => number, macos?: number): Voice[] {
  const own = MAC_VOICE_LISTS.filter((list) => Number.parseInt(list.macos) === Math.min(macos ?? 0, 26));
  const stock = pick(random, own.length ? own : MAC_VOICE_LISTS, (list) => list.weight);
  const voices = stock.voices.map(([name, lang, id]) => ({ name, lang, voiceUri: `urn:moz-tts:osx:${id}`, isDefault: false, isLocalService: true }));
  const first = voices[macDefaultVoice(voices, locale, stock.localeFirst ? "ES" : "MX")]!;
  first.isDefault = true;
  if (stock.localeFirst) {
    const language = new Intl.Locale(first.lang).language;
    const tier = (voice: Voice) => voice === first ? 0 : voice.lang === first.lang ? 1 : new Intl.Locale(voice.lang).language === language ? 2 : 3;
    voices.sort((a, b) => tier(a) - tier(b));
  }
  return voices;
}

/** The speech voices of a desktop with this system and display language. `macos` is the version of this Mac, for its own profiles. */
export function firefoxVoices(os: "windows" | "macos", locale: string, seed: number, macos?: number): JsonValue[] {
  return (os === "macos" ? macVoiceList(locale, draws(seed), macos) : windowsVoiceList(locale, draws(seed))) as unknown as JsonValue[];
}

// Share of machines with no microphone (a tower with a line-out only) and with a built-in camera.
const NO_MICROPHONE: Record<OsKey, number> = { win: 0.08, mac: 0, lin: 0.2 };
const BUILT_IN_CAMERA: Record<OsKey, number> = { win: 0.78, mac: 0, lin: 0.45 };

/**
 * One computer's microphones, cameras and speakers as mediaDevices:* keys. Devices of one piece
 * of hardware share a group, as their groupId does. The engine applies Firefox's own rules on
 * what a page sees before and after a permission grant.
 */
export function firefoxMediaDevices(os: PersonaOs, seed: number): Record<string, JsonValue> {
  const random = draws(seed);
  const key = OS_KEYS[os];
  const catalogue = (mediaCatalogue as unknown as Record<OsKey, MediaSystem>)[key];
  const weight = (item: MediaItem) => item.w ?? 1;
  const mics: Array<[string, string]> = [];
  const outs: Array<[string, string]> = [];
  const cams: Array<[string, string]> = [];
  let groups = 0;
  const group = () => `hw-${++groups}`;
  const add = (item: MediaItem, id: string) => {
    for (const mic of item.mics ?? []) mics.push([mic, id]);
    for (const out of item.outs ?? []) outs.push([out, id]);
    if (item.cam) cams.push([item.cam, group()]);
  };
  // The computer's own sound card, with a built-in camera on some macOS models.
  const card = pick(random, catalogue.cards, weight);
  const noMicrophone = random() < NO_MICROPHONE[key];
  add(noMicrophone ? { ...card, mics: [] } : card, group());
  // A built-in laptop camera, rare on a tower without a microphone.
  if (random() < (noMicrophone ? BUILT_IN_CAMERA[key] * 0.3 : BUILT_IN_CAMERA[key])) {
    const builtIn = catalogue.cameras.filter((camera) => !camera.mic);
    if (builtIn.length) cams.push([pick(random, builtIn, weight).cam!, group()]);
  }
  if (random() < (catalogue.p_headset ?? 0)) add(pick(random, catalogue.headsets, weight), group());
  if (random() < (catalogue.p_display ?? 0)) add(pick(random, catalogue.displays, weight), group());
  // An external webcam, usually with its own microphone.
  if (random() < (catalogue.p_extra_camera ?? 0)) {
    const withMic = catalogue.cameras.filter((camera) => camera.mic);
    const camera = pick(random, withMic.length ? withMic : catalogue.cameras, weight);
    const id = group();
    cams.push([camera.cam!, id]);
    if (camera.mic) mics.push([camera.mic, id]);
  }
  // PulseAudio lists a monitor source of every output as a microphone.
  if (catalogue.monitor_sources) for (const [label, id] of [...outs]) mics.push([`Monitor of ${label}`, id]);
  // The engine lists these only on a computer with more cameras or microphones than the counts, so
  // a user can pick a second or virtual camera and speak in a profile without a microphone.
  const spareCams = sample(random, catalogue.cameras.filter(({ cam }) => !cams.some(([label]) => label === cam)), 2, weight);
  const spareMics = mics.length ? [] : card.mics?.slice(0, 1) ?? [];
  return {
    "mediaDevices:enabled": true,
    "mediaDevices:micros": mics.length,
    "mediaDevices:webcams": cams.length,
    "mediaDevices:speakers": outs.length,
    "mediaDevices:microphoneLabels": mics.map(([label]) => label),
    "mediaDevices:microphoneGroups": mics.map(([, id]) => id),
    "mediaDevices:webcamLabels": cams.map(([label]) => label),
    "mediaDevices:webcamGroups": cams.map(([, id]) => id),
    "mediaDevices:spareWebcamLabels": spareCams.map(({ cam }) => cam!),
    "mediaDevices:spareWebcamGroups": spareCams.map(() => group()),
    "mediaDevices:spareMicrophoneLabels": spareMics,
    "mediaDevices:spareMicrophoneGroups": spareMics.map(() => group()),
    "mediaDevices:speakerLabels": outs.map(([label]) => label),
    "mediaDevices:speakerGroups": outs.map(([, id]) => id),
  };
}
