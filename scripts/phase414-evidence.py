"""
Phase 4.1.4 evidence validation.

There is no vision model in this environment, so every visual claim here is arithmetic:

* The recorded video is decoded once into frames at a fixed rate.
* Each beat's own screenshot is matched against the frames around its recorded timestamp, and the
  match must be a near-identical picture (>= 95% of pixels within 12/255).
* The best-matching frame must sit close to the timestamp the capture wrote, so the timeline is
  proved to describe the recording and not merely some other moment of it.
* The disclosure rule is checked from the text the capture recorded on screen: a measure beat may
  not name the expected value; a compare beat must.

Writes evidence/phase4.1.4/artifact-validation.json and two contact sheets.
"""
import json
import shutil
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFont

OUT = Path("evidence/phase4.1.4")
TIMELINE = OUT / "timeline.json"
VIDEO = OUT / "video" / "continuous-run.webm"
FRAMES = OUT / "frames"
SAMPLE_FPS = 2
MATCH_TOLERANCE_SECONDS = 3.0
AGREEMENT_THRESHOLD = 0.95


def decode_all(video: Path) -> int:
    """One pass over the recording, at a fixed frame rate. Returns the frame count."""
    if FRAMES.exists():
        shutil.rmtree(FRAMES)
    FRAMES.mkdir(parents=True)
    command = [
        "ffmpeg", "-y", "-loglevel", "error",
        "-i", str(video),
        "-vf", f"fps={SAMPLE_FPS}",
        str(FRAMES / "f%04d.png"),
    ]
    result = subprocess.run(command, capture_output=True, text=True)
    if result.returncode != 0:
        raise RuntimeError(f"ffmpeg failed: {result.stderr[-400:]}")
    return len(list(FRAMES.glob("*.png")))


def agreement(a: Path, b: Path) -> float:
    left = Image.open(a).convert("RGB")
    right = Image.open(b).convert("RGB")
    if left.size != right.size:
        right = right.resize(left.size)
    histogram = ImageChops.difference(left, right).convert("L").histogram()
    total = sum(histogram) or 1
    return sum(count for value, count in enumerate(histogram) if value <= 12) / total


def frame_time(index: int) -> float:
    """Frame n is sampled at n / fps; ffmpeg puts the first frame at 0."""
    return index / SAMPLE_FPS


def label(image: Image.Image, text: str, height: int = 24) -> Image.Image:
    sheet = Image.new("RGB", (image.width, image.height + height), (14, 18, 22))
    sheet.paste(image, (0, height))
    draw = ImageDraw.Draw(sheet)
    try:
        font = ImageFont.truetype("consola.ttf", 12)
    except OSError:
        font = ImageFont.load_default()
    draw.text((6, 5), text[:150], fill=(214, 226, 238), font=font)
    return sheet


def contact_sheet(entries: list, name: str, columns: int, scale: float) -> Path | None:
    if not entries:
        return None
    first = Image.open(OUT / entries[0]["file"]).convert("RGB")
    tile_w = int(first.width * scale)
    tile_h = int(first.height * scale)
    rows = (len(entries) + columns - 1) // columns
    sheet = Image.new("RGB", (columns * tile_w, rows * (tile_h + 24)), (14, 18, 22))
    for index, entry in enumerate(entries):
        image = Image.open(OUT / entry["file"]).convert("RGB").resize((tile_w, tile_h))
        text = f"{entry['journey']} · {entry['kind']} · {entry.get('surface', '')} · {entry.get('progress', '')}"
        sheet.paste(label(image, text), ((index % columns) * tile_w, (index // columns) * (tile_h + 24)))
    target = OUT / name
    sheet.save(target)
    return target


def main() -> int:
    if not TIMELINE.exists():
        print("timeline.json is missing: run scripts/capture-phase414.mjs first", file=sys.stderr)
        return 1
    data = json.loads(TIMELINE.read_text(encoding="utf-8"))
    entries = data.get("beats", [])
    report = {
        "generatedAt": data.get("generatedAt"),
        "runId": data.get("runId"),
        "viewport": data.get("viewport"),
        "timelineEntries": len(entries),
        "video": str(VIDEO).replace("\\", "/"),
        "decode": {"fps": SAMPLE_FPS, "frameCount": 0, "durationSeconds": None},
        "beats": [],
        "disclosure": {"evaluated": 0, "passed": 0, "failed": 0, "failures": []},
        "totals": {"checked": 0, "passed": 0, "failed": 0},
        "sheets": [],
        "limitations": [
            "No vision model is available; every visual claim here is pixel arithmetic or recorded text.",
            "A decoded frame proves the composition that was painted, not that a reader understood it.",
            "Frame matching proves the timeline describes this recording; it does not judge taste.",
        ],
    }

    frame_paths = []
    if VIDEO.exists():
        count = decode_all(VIDEO)
        frame_paths = sorted(FRAMES.glob("*.png"))
        report["decode"]["frameCount"] = count
        report["decode"]["durationSeconds"] = round(count / SAMPLE_FPS, 2)

    # Global alignment: the recording may start well before the first driven beat, so the offset
    # between the capture's clock and the video's clock is measured once, from a real frame match.
    video_offset = None
    first = next((entry for entry in entries
                  if frame_paths and entry["journey"] in {"continuous-run", "cross-viewport"}
                  and (OUT / entry["file"]).exists()), None)
    if first is not None:
        first_source = OUT / first["file"]
        best = (0.0, None)
        for index, path in enumerate(frame_paths):
            score = agreement(path, first_source)
            if score > best[0]:
                best = (score, frame_time(index + 1))
        if best[1] is not None and best[0] >= AGREEMENT_THRESHOLD:
            video_offset = best[1] - float(first["atSeconds"])
            report["decode"]["videoOffsetSeconds"] = round(video_offset, 2)
            report["decode"]["alignment"] = {
                "fromFile": first["file"],
                "fromSeconds": first["atSeconds"],
                "matchedFrameSeconds": round(best[1], 2),
                "pixelsAgreeing": round(best[0], 4),
            }

    for entry in entries:
        source = OUT / entry["file"]
        record = {
            "file": entry["file"],
            "journey": entry["journey"],
            "kind": entry["kind"],
            "surface": entry.get("surface"),
            "atSeconds": entry.get("atSeconds"),
            "checks": {"screenshotExists": source.exists()},
        }
        if frame_paths and source.exists() and entry["journey"] in {"continuous-run", "cross-viewport"}:
            wanted = float(entry["atSeconds"]) + (video_offset or 0.0)
            # Search the neighbourhood: the recording starts before the first driven beat, so the
            # capture's clock and the video's clock differ by a constant we would rather measure.
            candidates = [
                (frame_time(index + 1), path)
                for index, path in enumerate(frame_paths)
                if abs(frame_time(index + 1) - wanted) <= 4.0
            ]
            best = (0.0, None)
            for time_value, path in candidates:
                score = agreement(path, source)
                if score > best[0]:
                    best = (score, time_value)
            if best[1] is not None:
                record["matchedFrameSeconds"] = round(best[1], 2)
                record["offsetSeconds"] = round(best[1] - wanted, 2)
                record["pixelsAgreeing"] = round(best[0], 4)
                record["checks"]["frameMatchesBeat"] = best[0] >= AGREEMENT_THRESHOLD
                record["checks"]["timelineAligned"] = abs(best[1] - wanted) <= MATCH_TOLERANCE_SECONDS
        report["beats"].append(record)
        report["totals"]["checked"] += len(record["checks"])
        report["totals"]["passed"] += sum(1 for value in record["checks"].values() if value)
        report["totals"]["failed"] += sum(1 for value in record["checks"].values() if not value)

    # Disclosure, from the text that was on screen.
    for entry in entries:
        if entry["kind"] not in {"measure", "compare"}:
            continue
        region = (entry.get("region") or "").lower()
        report["disclosure"]["evaluated"] += 1
        has_expectation = (entry.get("descriptor") or {}).get("expected") is not None
        status = (entry.get("descriptor") or {}).get("status")
        if entry["kind"] == "measure":
            ok = "expected" not in region
            reason = "the measure beat named the expected value" if not ok else None
        elif not has_expectation:
            # unsupported / ambiguous: there is no rule to disclose. Claiming one would be the bug.
            ok = "expected" not in region and ("not measured" in region or "no outcome" in region)
            reason = None if ok else f"a {status} compare beat claimed or omitted the honest state"
        else:
            ok = "expected" in region
            reason = "the compare beat did not disclose the expected value" if not ok else None
        if ok:
            report["disclosure"]["passed"] += 1
        else:
            report["disclosure"]["failed"] += 1
            report["disclosure"]["failures"].append({"file": entry["file"], "reason": reason, "text": entry.get("region", "")[:240]})

    families = [
        entry for entry in entries
        if entry["journey"].startswith("family-") or entry["journey"] in {"passing-text", "unsupported-text"}
    ]
    for name, chosen, columns, scale in (
        ("contact-sheet-families.png", [entry for entry in families if entry["kind"] in {"measure", "compare"}], 4, 0.32),
        ("contact-sheet-run.png", [entry for entry in entries if entry["journey"] == "continuous-run"], 4, 0.26),
    ):
        sheet = contact_sheet(chosen, name, columns, scale)
        if sheet:
            report["sheets"].append(str(sheet).replace("\\", "/"))

    by_journey = {}
    for entry in entries:
        by_journey.setdefault(entry["journey"], []).append(entry)
    report["families"] = {
        journey: {
            "beats": len(rows),
            "scope": rows[0].get("scope"),
            "status": rows[0]["descriptor"]["status"] if rows[0].get("descriptor") else None,
            "lensFamilies": sorted({row["lensFamily"] for row in rows if row.get("lensFamily")}),
            "lensDrawn": any(row.get("lensVisible") for row in rows),
            "viewports": sorted({row["viewportId"] for row in rows}),
            "kinds": [row["kind"] for row in rows],
        }
        for journey, rows in by_journey.items()
    }

    target = OUT / "artifact-validation.json"
    target.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({
        "beats": len(report["beats"]),
        "decode": report["decode"],
        "totals": report["totals"],
        "disclosure": {key: report["disclosure"][key] for key in ("evaluated", "passed", "failed")},
        "sheets": report["sheets"],
        "families": {name: value["lensFamilies"] for name, value in report["families"].items()},
    }, indent=1))
    return 1 if (report["totals"]["failed"] or report["disclosure"]["failed"]) else 0


if __name__ == "__main__":
    sys.exit(main())
