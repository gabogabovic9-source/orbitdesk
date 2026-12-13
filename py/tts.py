"""Free local text-to-speech with Kokoro (ONNX). Usage:
python py/tts.py --text-file in.txt --out out.wav [--voice am_michael] [--speed 1.0]
Model files (~330 MB) are downloaded once into ./models from the kokoro-onnx GitHub releases."""
import argparse, os, sys, urllib.request
import soundfile as sf

BASE = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/"
FILES = ["kokoro-v1.0.onnx", "voices-v1.0.bin"]


def ensure_models(d: str) -> list[str]:
    os.makedirs(d, exist_ok=True)
    paths = []
    for f in FILES:
        p = os.path.join(d, f)
        if not os.path.exists(p):
            print(f"Downloading {f} (one time)...", file=sys.stderr)
            urllib.request.urlretrieve(BASE + f, p + ".part")
            os.replace(p + ".part", p)
        paths.append(p)
    return paths


def main() -> None:
    a = argparse.ArgumentParser()
    a.add_argument("--text-file", required=True)
    a.add_argument("--out", required=True)
    a.add_argument("--voice", default="am_michael")
    a.add_argument("--speed", type=float, default=1.0)
    a.add_argument("--models", default="models")
    args = a.parse_args()
    from kokoro_onnx import Kokoro
    model, voices = ensure_models(args.models)
    text = open(args.text_file, encoding="utf-8").read().strip()
    samples, sr = Kokoro(model, voices).create(text, voice=args.voice, speed=args.speed, lang="en-us")
    sf.write(args.out, samples, sr)
    print(f"{len(samples) / sr:.2f}")


if __name__ == "__main__":
    main()
