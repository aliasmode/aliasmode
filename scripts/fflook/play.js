(async () => {
  const T = {};
  const v = ["avc1.42E01E", "avc1.4D401F", "avc1.640028", "avc1.640033", "avc3.42E01E", "hvc1.1.6.L93.B0", "hev1.1.6.L93.B0", "hvc1.2.4.L120.B0", "av01.0.04M.08", "av01.0.13M.10", "vp9", "vp09.00.10.08", "vp09.02.10.10", "vp8", "dvh1.05.06", "mp4v.20.8"];
  const a = ["mp4a.40.2", "mp4a.40.5", "mp4a.40.29", "mp4a.40.42", "mp4a.67", "mp4a.6B", "mp3", "opus", "Opus", "flac", "fLaC", "alac", "vorbis", "ac-3", "ec-3", "ac-4.02.01.00", "dtsc"];
  const types = ["video/mp4", "video/webm", "video/ogg", "video/quicktime", "video/x-matroska", "video/3gpp", "video/mp2t", "video/x-m4v", "audio/mp4", "audio/x-m4a", "audio/aac", "audio/aacp", "audio/mpeg", "audio/mp3", "audio/ogg", "audio/webm", "audio/wav", "audio/x-wav", "audio/flac", "audio/x-flac", "audio/3gpp", "audio/amr", "application/ogg", "application/x-mpegURL", "application/vnd.apple.mpegurl", "audio/mpegurl", "application/dash+xml"];
  for (const c of v) types.push(`video/mp4; codecs="${c}"`);
  for (const c of a) types.push(`audio/mp4; codecs="${c}"`);
  for (const c of ["vp8", "vp9", "av1", "av01.0.04M.08", "vp09.00.10.08", "opus", "vorbis", "vp8, vorbis", "vp9, opus", "avc1.42E01E", "hvc1.1.6.L93.B0"]) types.push(`video/webm; codecs="${c}"`, `video/x-matroska; codecs="${c}"`);
  for (const c of ["theora", "vorbis", "opus", "flac"]) types.push(`video/ogg; codecs="${c}"`, `audio/ogg; codecs="${c}"`);
  for (const c of ["1", "3", "6", "7"]) types.push(`audio/wav; codecs="${c}"`);
  const e = document.createElement("video"), s = document.createElement("audio");
  for (const t of types) T[t] = [e.canPlayType(t), s.canPlayType(t) === e.canPlayType(t) ? "" : s.canPlayType(t), +MediaSource.isTypeSupported(t), window.MediaRecorder ? +MediaRecorder.isTypeSupported(t) : "", window.ManagedMediaSource ? +ManagedMediaSource.isTypeSupported(t) : ""].join("|");
  return { play: T };
})()
