"""Compose the contact sheet from the seven actual beat screenshots and validate every
artifact by decoding it. Writes evidence/phase4.1.3-hf01/09-contact-sheet.png and
artifact-validation.json.

Runs standalone: no server, no repository access, only the delivered PNGs.
"""
import json
import os
from PIL import Image, ImageDraw, ImageFont

OUT = os.path.join('evidence', 'phase4.1.3-hf01')
BEATS = [
    ('02-observe', '01 Observe — the recorded viewport'),
    ('03-acquire', '02 Acquire — camera reaches the card'),
    ('04-measure', '03 Measure — the measured radius'),
    ('05-compare', '04 Compare — expected vs measured'),
    ('06-diagnose', '05 Diagnose — the recorded declaration'),
    ('07-verify', '06 Verify — the recorded counterfactual'),
    ('08-continue', '07 Continue — recorded in history'),
]

report = {'sources': [], 'contactSheet': None, 'failures': []}

# The capture step records the actual evidence region for each beat, so this validator
# samples the inspected page and not an arbitrary slice of the screenshot.
REGIONS = {}
regions_path = os.path.join(OUT, 'beat-regions.json')
if os.path.exists(regions_path):
    with open(regions_path, encoding='utf-8') as handle:
        REGIONS = json.load(handle)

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
        # A beat screenshot must contain painted page pixels, not just chrome.
        rgb = image.convert('RGB')
        width, height = rgb.size
        region = REGIONS.get(name)
        if region:
            sample = rgb.crop((region['x'], region['y'],
                               region['x'] + region['width'], region['y'] + region['height']))
        else:
            sample = rgb.crop((int(width * 0.05), int(height * 0.15),
                               int(width * 0.55), int(height * 0.95)))
        pixels = list(sample.getdata())
        bright = sum(1 for r, g, b in pixels[::7] if (0.2126 * r + 0.7152 * g + 0.0722 * b) > 170)
        ratio = bright / max(1, len(pixels[::7]))
        info['brightPixelRatio'] = round(ratio, 3)
        if ratio < 0.25:
            report['failures'].append(f'{path} looks blank (bright ratio {ratio:.2f})')
        cells.append((rgb.copy(), label))
    report['sources'].append(info)

if len(cells) != 7:
    report['failures'].append(f'expected 7 decodable beat screenshots, got {len(cells)}')

COLUMNS = 2
THUMB_WIDTH = 760
GAP = 14
PADDING = 24
HEADER = 54

thumbs = []
for image, label in cells:
    scale = THUMB_WIDTH / image.width
    thumbs.append((image.resize((THUMB_WIDTH, int(image.height * scale)), Image.LANCZOS), label))

rows = (len(thumbs) + COLUMNS - 1) // COLUMNS
row_heights = []
for row in range(rows):
    heights = [thumbs[index][0].height for index in range(row * COLUMNS, min(len(thumbs), (row + 1) * COLUMNS))]
    row_heights.append(max(heights) if heights else 0)

sheet_width = PADDING * 2 + COLUMNS * THUMB_WIDTH + GAP * (COLUMNS - 1)
sheet_height = HEADER + PADDING + sum(row_heights) + GAP * (rows - 1) + PADDING
sheet = Image.new('RGB', (sheet_width, sheet_height), (7, 10, 14))
draw = ImageDraw.Draw(sheet)
try:
    title_font = ImageFont.truetype('segoeui.ttf', 20)
    label_font = ImageFont.truetype('segoeui.ttf', 14)
except OSError:
    title_font = ImageFont.load_default()
    label_font = ImageFont.load_default()

draw.text((PADDING, 16), 'Golden inspection journey — card #card-basic · border-top-left-radius · runtime captures in order',
          fill=(231, 237, 246), font=title_font)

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
        draw.text((x + 8, y + 5), label, fill=(180, 196, 214), font=label_font)
        x += THUMB_WIDTH + GAP
    y += row_heights[row] + GAP

sheet_path = os.path.join(OUT, '09-contact-sheet.png')
sheet.save(sheet_path, 'PNG', optimize=True)

# Independent validation: reopen the exported sheet and confirm the seven cells are painted.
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
            crop = sheet_rgb.crop(box)
            pixels = list(crop.getdata())
            sampled = pixels[::11]
            # A real screenshot has thousands of distinct colours; a failed image placeholder is
            # near-uniform. Brightness alone would wrongly reject a legitimately dark frame.
            distinct = len({(r // 8, g // 8, b // 8) for r, g, b in sampled})
            cell_checks.append({
                'cell': index + 1,
                'distinctColors': distinct,
                'painted': distinct > 120,
            })
            x += THUMB_WIDTH + GAP
        y += row_heights[row] + GAP

report['contactSheet'] = {
    'file': sheet_path,
    'size': list(sheet_size),
    'bytes': os.path.getsize(sheet_path),
    'cells': cell_checks,
    'allCellsPainted': all(cell['painted'] for cell in cell_checks),
}

with open(os.path.join(OUT, 'artifact-validation.json'), 'w', encoding='utf-8') as handle:
    json.dump(report, handle, indent=2)
    handle.write('\n')

print(json.dumps({'cells': len(cell_checks), 'allPainted': report['contactSheet']['allCellsPainted'],
                  'failures': report['failures'], 'sheet': sheet_size}, indent=1))
