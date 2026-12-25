import AVFoundation
let d = AVSpeechSynthesisVoice(language: nil)
print(AVSpeechSynthesisVoice.currentLanguageCode(), d?.name ?? "-", d?.language ?? "-", d?.identifier ?? "-")
for v in AVSpeechSynthesisVoice.speechVoices() { print(v.name, v.language, v.identifier, v.quality.rawValue, separator: "|") }
