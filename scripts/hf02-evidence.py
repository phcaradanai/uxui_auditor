"""HF02 evidence: compose the contact sheet and validate every delivered artifact.

Standalone: needs only the delivered files in evidence/phase4.1.3-hf02/ plus ffmpeg/ffprobe on
PATH. It decodes every PNG, decodes representative frames out of the recorded video, and
records the result in artifact-validation.json. Nothing is inferred from file names.
"""
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile

from PIL import Image, ImageDraw, ImageFont

OUT = os.path.join('evidence', 'phase4.1.3-hf02')
BEATS = [
    ('01-observe', '01 Observe — the recorded viewport'),
    ('02-acquire', '02 Acquire — the camera reaches the card'),
    ('03-measure', '03 Measure — measured value and Lens'),
    ('04-compare', '04 Compare — expected vs measured, one scale'),
    ('05-diagnose', '05 Diagnose — the recorded declaration'),
    ('06-verify', '06 Verify — the recorded counterfactual'),
    ('07-continue', '07 Continue — completed summary'),
]
EXTRA = [
    ('compare-both-panels', 'Acceptance frame — both panels open at compare'),
    ('11-manual-inspect', 'Manual inspection after the journey'),
    ('12-finding-switch', 'A different recorded finding, no stale surface'),
    ('reduced-motion', 'The same beat under prefers-reduced-motion'),
]

report = {'sources': [], 'contactSheet': None, 'recording': None, 'failures': []}


def sha256(path):
    digest = hashlib.sha256()
    with open(path, 'rb') as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b''):
            digest.update(chunk)
    return digest.hexdigest()


regions = {}
regions_path = os.path.join(OUT, 'beat-regions.json')
if os.path.exists(regions_path):
    with open(regions_path, encoding='utf-8') as handle:
        regions = json.load(handle)


def painted_ratio(image, region, threshold=170):
    """Fraction of bright pixels inside the recorded evidence region of a capture."""
    rgb = image.convert('RGB')
    if region and region['width'] > 8 and region['height'] > 8:
        sample = rgb.crop((region['x'], region['y'],
                           region['x'] + region['width'], region['y'] + region['height']))
    else:
        width, height = rgb.size
        sample = rgb.crop((int(width * 0.30), int(height * 0.20),
                           int(width * 0.70), int(height * 0.85)))
    raw = sample.tobytes()
    bright = 0
    total = 0
    for index in range(0, len(raw) - 2, 3 * 7):
        r = raw[index]
        g = raw[index + 1]
        b = raw[index + 2]
        total += 1
        if (0.2126 * r + 0.7152 * g + 0.0722 * b) > threshold:
            bright += 1
    return round(bright / max(1, total), 3)


def distinct_colours(image, samples=11):
    rgb = image.convert('RGB')
    raw = rgb.tobytes()
    stride = 3 * samples
    return len({
        (raw[index] // 8, raw[index + 1] // 8, raw[index + 2] // 8)
        for index in range(0, len(raw) - 2, stride)
    })


cells = []
for name, label in BEATS:
    path = os.path.join(OUT, f'{name}.png')
    info = {'file': path, 'exists': os.path.exists(path)}
    if not info['exists']:
        report['failures'].append(f'missing {path}')
        report['sources'].append(info)
        continue
    with Image.open(path) as image:
        image.load()
        info['decoded'] = True
        info['size'] = list(image.size)
        info['sha256'] = sha256(path)
        ratio = painted_ratio(image, regions.get(name.replace('0', '', 1) if False else name))
        info['brightPixelRatio'] = ratio
        if ratio < 0.25:
            report['failures'].append(f'{path} looks blank (bright ratio {ratio:.2f})')
        cells.append((image.convert('RGB').copy(), label))
    report['sources'].append(info)

for name, label in EXTRA:
    path = os.path.join(OUT, f'{name}.png')
    if not os.path.exists(path):
        report['failures'].append(f'missing {path}')
        continue
    with Image.open(path) as image:
        image.load()
        report['sources'].append({
            'file': path, 'exists': True, 'decoded': True, 'size': list(image.size),
            'sha256': sha256(path), 'brightPixelRatio': painted_ratio(image, None),
        })

# ---------------------------------------------------------------- contact sheet
COLUMNS = 2
THUMB_WIDTH = 760
GAP = 14
PADDING = 24
HEADER = 58

thumbs = []
for image, label in cells:
    scale = THUMB_WIDTH / image.width
    thumbs.append((image.resize((THUMB_WIDTH, int(image.height * scale)), Image.LANCZOS), label))

rows = (len(thumbs) + COLUMNS - 1) // COLUMNS
row_heights = []
for row in range(rows):
    heights = [thumbs[i][0].height for i in range(row * COLUMNS, min(len(thumbs), (row + 1) * COLUMNS))]
    row_heights.append(max(heights) if heights else 0)

sheet_width = PADDING * 2 + COLUMNS * THUMB_WIDTH + GAP * (COLUMNS - 1)
sheet_height = HEADER + PADDING + sum(row_heights) + GAP * max(0, rows - 1) + PADDING
sheet = Image.new('RGB', (sheet_width, sheet_height), (7, 10, 14))
draw = ImageDraw.Draw(sheet)
try:
    title_font = ImageFont.truetype('segoeui.ttf', 20)
    label_font = ImageFont.truetype('segoeui.ttf', 14)
except OSError:
    title_font = ImageFont.load_default()
    label_font = ImageFont.load_default()

draw.text((PADDING, 15),
          'Golden inspection journey — card #card-basic · border-top-left-radius\n'
          'Seven runtime captures from the real Studio, in beat order (1600×1000)',
          fill=(231, 237, 246), font=title_font, spacing=4)

y = HEADER + PADDING
for row in range(rows):
    x = PADDING
    for column in range(COLUMNS):
        index = row * COLUMNS + column
        if index >= len(thumbs):
            break
        image, label = thumbs[index]
        draw.rectangle([x - 1, y - 1, x + image.width, y + image.height], outline=(36, 46, 59))
        sheet.paste(image, (x, y))
        draw.rectangle([x, y, x + image.width, y + 26], fill=(10, 14, 20))
        draw.text((x + 8, y + 6), label, fill=(180, 196, 214), font=label_font)
        x += THUMB_WIDTH + GAP
    y += row_heights[row] + GAP

sheet_path = os.path.join(OUT, 'contact-sheet.png')
sheet.save(sheet_path, 'PNG', optimize=True)

with Image.open(sheet_path) as sheet_check:
    sheet_check.load()
    sheet_rgb = sheet_check.convert('RGB')
    sheet_size = sheet_check.size
    cell_checks = []
    y = HEADER + PADDING
    for row in range(rows):
        x = PADDING
        for column in range(COLUMNS):
            index = row * COLUMNS + column
            if index >= len(thumbs):
                break
            box = (x, y, x + THUMB_WIDTH, y + row_heights[row])
            colours = distinct_colours(sheet_rgb.crop(box))
            cell_checks.append({'cell': index + 1, 'distinctColors': colours, 'painted': colours > 120})
            x += THUMB_WIDTH + GAP
        y += row_heights[row] + GAP

report['contactSheet'] = {
    'file': sheet_path,
    'size': list(sheet_size),
    'bytes': os.path.getsize(sheet_path),
    'sha256': sha256(sheet_path),
    'cells': cell_checks,
    'allCellsPainted': all(cell['painted'] for cell in cell_checks),
}
if len(cell_checks) != 7:
    report['failures'].append(f'expected 7 contact-sheet cells, got {len(cell_checks)}')
if not report['contactSheet']['allCellsPainted']:
    report['failures'].append('a contact-sheet cell is not painted')

# ---------------------------------------------------------------- recording
video_path = os.path.join(OUT, 'golden-journey.webm')
recording = {'file': video_path, 'exists': os.path.exists(video_path)}
ffprobe = shutil.which('ffprobe')
ffmpeg = shutil.which('ffmpeg')
recording['decoders'] = {'ffprobe': bool(ffprobe), 'ffmpeg': bool(ffmpeg)}

if not recording['exists']:
    report['failures'].append('missing golden-journey.webm')
elif not (ffprobe and ffmpeg):
    report['failures'].append('no video decoder available: recording could not be verified')
else:
    recording['bytes'] = os.path.getsize(video_path)
    recording['sha256'] = sha256(video_path)
    probe = subprocess.run(
        [ffprobe, '-v', 'error', '-select_streams', 'v:0', '-count_frames',
         '-show_entries', 'stream=codec_name,width,height,nb_read_frames,r_frame_rate:format=duration',
         '-of', 'json', video_path],
        capture_output=True, text=True, check=True,
    )
    meta = json.loads(probe.stdout)
    stream = (meta.get('streams') or [{}])[0]
    recording['stream'] = {
        'codec': stream.get('codec_name'),
        'width': stream.get('width'),
        'height': stream.get('height'),
        'frames': int(stream.get('nb_read_frames') or 0),
        'fps': stream.get('r_frame_rate'),
        'durationSeconds': round(float(meta.get('format', {}).get('duration') or 0), 3),
    }
    if recording['stream']['frames'] < 30:
        report['failures'].append(f"recording has only {recording['stream']['frames']} frames")
    # Decode representative frames and prove they are painted screenshots, not black video.
    frames = []
    with tempfile.TemporaryDirectory() as scratch:
        at = [0.5, 3.0, 6.0, 9.0, 12.0, 14.0]
        for index, second in enumerate(at):
            target = os.path.join(scratch, f'frame-{index}.png')
            result = subprocess.run(
                [ffmpeg, '-v', 'error', '-ss', str(second), '-i', video_path,
                 '-frames:v', '1', '-y', target],
                capture_output=True, text=True,
            )
            if result.returncode != 0 or not os.path.exists(target):
                frames.append({'atSeconds': second, 'decoded': False, 'error': result.stderr.strip()[:200]})
                continue
            with Image.open(target) as frame:
                frame.load()
                colours = distinct_colours(frame, samples=17)
                frame = frame.convert('RGB')
                frames.append({
                    'atSeconds': second,
                    'decoded': True,
                    'size': list(frame.size),
                    'distinctColors': colours,
                    'brightPixelRatio': painted_ratio(frame, None, threshold=140),
                    'painted': colours > 200,
                    '_raw': frame.tobytes(),
                })
    recording['frames'] = frames
    decoded = [frame for frame in frames if frame.get('decoded')]
    recording['decodedFrames'] = len(decoded)
    recording['allFramesPainted'] = bool(decoded) and all(frame['painted'] for frame in decoded)
    # A recording that never changed would be a still image played back. Prove the journey is
    # in there: compare every decoded frame with the first and count materially changed pixels.
    if decoded:
        base = decoded[0]['_raw']
        for frame in decoded:
            raw = frame['_raw']
            changed = 0
            total = 0
            for index in range(0, len(raw) - 2, 3 * 5):
                total += 1
                if (abs(raw[index] - base[index]) + abs(raw[index + 1] - base[index + 1])
                        + abs(raw[index + 2] - base[index + 2])) > 24:
                    changed += 1
            frame['changedFromFirstFrame'] = round(changed / max(1, total), 3)
    moving = [frame for frame in decoded if frame['changedFromFirstFrame'] > 0.02]
    recording['framesThatDifferFromTheFirstFrame'] = len(moving)
    recording['framesDiffer'] = len(moving) >= max(2, len(decoded) - 1)
    if not recording['framesDiffer']:
        report['failures'].append('the recording does not visibly change: the journey is not in it')
    for frame in recording['frames']:
        frame.pop('_raw', None)
    if len(decoded) < len(at):
        report['failures'].append(f'only {len(decoded)} of {len(at)} representative frames decoded')
    if not recording['allFramesPainted']:
        report['failures'].append('a decoded video frame is not a painted screenshot')

report['recording'] = recording
report['ok'] = not report['failures']

with open(os.path.join(OUT, 'artifact-validation.json'), 'w', encoding='utf-8') as handle:
    json.dump(report, handle, indent=2)
    handle.write('\n')

print(json.dumps({
    'cells': len(cell_checks),
    'allCellsPainted': report['contactSheet']['allCellsPainted'],
    'sheet': sheet_size,
    'frames': recording.get('decodedFrames'),
    'framesPainted': recording.get('allFramesPainted'),
    'failures': report['failures'],
}, indent=1))
sys.exit(0 if report['ok'] else 1)
