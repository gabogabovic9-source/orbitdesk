"""Word-level timestamps with faster-whisper (free, local, CPU is fine). Usage:
python py/transcribe.py --audio in.wav --out captions.json [--model base.en] [--prompt "script text"]"""
import argparse, json


def main() -> None:
    a = argparse.ArgumentParser()
    a.add_argument("--audio", required=True)
    a.add_argument("--out", required=True)
    a.add_argument("--model", default="base.en")
    a.add_argument("--prompt", default=None, help="the script text, to help spelling of names")
    args = a.parse_args()
    from faster_whisper import WhisperModel
    model = WhisperModel(args.model, device="cpu", compute_type="int8")
    segments, info = model.transcribe(args.audio, word_timestamps=True, language="en",
                                      initial_prompt=args.prompt, vad_filter=False)
    words = []
    for seg in segments:
        for w in seg.words or []:
            words.append({"word": w.word.strip(), "start": round(w.start, 3), "end": round(w.end, 3),
                          "probability": round(w.probability, 3)})
    json.dump({"duration": round(info.duration, 3), "words": words}, open(args.out, "w", encoding="utf-8"), indent=1)
    print(len(words))


if __name__ == "__main__":
    main()
