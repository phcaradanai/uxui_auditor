# Brief สำหรับ Sol — Milestone 1: ตรวจ Input หน้าเดียว

Nov 14, 2026 · @phcaradanai

## Goal

M1 ต้องพิสูจน์ว่าเส้นทางตรวจหน้าเดียวทำงานครบและเชื่อถือได้ บนหน้าทดสอบที่มี Input ขนาด regular สองตัว ตัวตรวจต้องรายงานตัวที่สูง 38px เป็นข้อค้นพบ 1 รายการ และต้องไม่รายงานตัวที่สูง 40px

ผลลัพธ์ที่ต้องได้เมื่อจบ M1:

- ข้อค้นพบ 1 รายการ มี URL, selector ที่ชี้ได้หนึ่งองค์ประกอบ, viewport, actual = 38px, expected = 40px และภาพที่มีกรอบไฮไลต์รอบ input นั้น
- Input ที่สูง 40px ถูกตรวจจริงและบันทึกเป็น pass ไม่ใช่แค่ไม่ถูกพบ
- `report.json` และ `report.html` แสดงข้อมูลชุดเดียวกันทุกฟิลด์
- รันซ้ำบนเครื่องเดิมด้วย config เดิม ได้ข้อค้นพบเดิม ทั้ง id ค่าที่วัด selector และภาพ

ความคืบหน้าวัดจาก Checkpoint CP0–CP7 เท่านั้น ไม่ใช่ปริมาณโค้ดหรือฟีเจอร์ที่เพิ่ม

## Scope

M1 ครอบคลุมหน้าเดียว viewport เดียว component เดียว (Input regular) และกฎเดียว (height = 40px) สิ่งที่ไม่ได้อยู่ในรายการ In ถือว่าอยู่นอกขอบเขต

**In scope**

- หน้าทดสอบ static หนึ่งหน้า เสิร์ฟบน `127.0.0.1` พอร์ตคงที่ มี Input regular 2 ตัว (38px และ 40px) พร้อม fixture ย่อยสำหรับ mutation test
- กฎที่ผู้ใช้ยืนยันแล้ว ประกาศใน config พร้อม matcher ที่บอกตรง ๆ ว่าองค์ประกอบใดคือ Input regular
- วัดความสูงที่ render จริงด้วย Playwright Chromium headless ที่ viewport คงที่ 1280×800 @1x
- สร้าง selector ที่ตรงกับองค์ประกอบเดียว และตรวจความไม่ซ้ำตอนรัน
- ภาพ PNG ต่อข้อค้นพบ พร้อมกรอบไฮไลต์
- `report.json` (ต้นฉบับ) และ `report.html` ที่ render จากข้อมูลชุดเดียวกัน
- CLI หนึ่งคำสั่ง และสคริปต์พิสูจน์การรันซ้ำ

**Out of scope (milestone ถัดไป)**

- ตรวจหลายหน้า, crawl เว็บจริง, หน้าที่ต้อง login หรือมี content เปลี่ยนตามเวลา
- อนุมาน variant/size เอง และข้อสังเกตจากค่าที่พบบ่อย
- ชี้ต้นเหตุ CSS และสร้าง patch
- Button ทุก variant, Input compact เป็นกฎ, property อื่นนอกจาก height
- หลาย viewport, dark mode, การเทียบกับ baseline รอบก่อน

**หลักที่ใช้ตลอด M1**

- กฎที่ผู้ใช้ยืนยันคือค่ามาตรฐานเดียวที่ออก finding ได้ ตัวตรวจไม่เดาค่า expected เอง
- ไม่แน่ใจว่าผิด = ไม่รายงานเป็น finding ให้บันทึกเป็น skipped พร้อมเหตุผล
- อ่านเอกสารสาธารณะ (เช่น Playwright docs, MDN, CSS spec) เพื่อเข้าใจพฤติกรรม แต่เขียนโค้ดเอง ไม่คัดลอกจากเครื่องมือ audit อื่น และจดแหล่งที่อ่านไว้ใน `docs/references.md`

## นิยามและสัญญาข้อมูล

นิยามเหล่านี้เป็นสัญญาที่ Reviewer ใช้ตัดสิน ถ้า Sol จะเปลี่ยนข้อใด ให้เสนอใน comment ก่อนเขียนโค้ด

**กฎและ matcher (config ตัวอย่าง)**

```json
{
  "schemaVersion": "1",
  "target": { "url": "http://127.0.0.1:4173/input-height.html" },
  "viewport": { "width": 1280, "height": 800, "deviceScaleFactor": 1 },
  "components": [
    {
      "id": "input.regular",
      "component": "Input",
      "size": "regular",
      "match": "input.text-input",
      "rules": [
        {
          "id": "input.regular.height",
          "property": "height",
          "expected": 40,
          "unit": "px",
          "tolerance": 0,
          "source": "user-confirmed"
        }
      ]
    }
  ]
}
```

- **การวัด height** = `getBoundingClientRect().height` ขององค์ประกอบที่ match (ความสูง border-box ที่ render) วัดหลัง `load` และ `document.fonts.ready` ปัดเศษที่ 2 ตำแหน่ง
- **ตัดสิน** fail เมื่อ |actual − expected| > tolerance นอกนั้น pass
- **skipped** เมื่อองค์ประกอบไม่ render (display none, visibility hidden, กว้างหรือสูง 0) บันทึกเหตุผลเสมอ ไม่ออก finding
- **config ผิด schema** ต้องหยุดก่อนเปิด browser พร้อม path ของฟิลด์ที่ผิด

**Selector**

- ลำดับการเลือก: `#id` ที่ไม่ซ้ำ → `[data-testid]` → `tag[name]` → path ด้วย `:nth-of-type` จาก ancestor ที่ระบุได้ใกล้ที่สุด
- ต้องตรวจตอนรันว่า `querySelectorAll(selector).length === 1` และชี้ไปที่องค์ประกอบที่วัดจริง ไม่ผ่าน = ไม่ออก finding และรายงาน error
- ห้ามอ้างอิง class หรือองค์ประกอบที่ตัวตรวจใส่เข้าไปเอง เช่น overlay ไฮไลต์

**Finding (ตัวอย่างหนึ่งรายการใน `report.json`)**

```json
{
  "id": "f_3a9c1e5b7d4e",
  "ruleId": "input.regular.height",
  "component": "Input",
  "size": "regular",
  "url": "http://127.0.0.1:4173/input-height.html",
  "selector": "form#signup > div:nth-of-type(2) > input.text-input",
  "selectorMatchCount": 1,
  "viewport": { "width": 1280, "height": 800, "deviceScaleFactor": 1 },
  "property": "height",
  "actual": { "value": 38, "unit": "px" },
  "expected": { "value": 40, "unit": "px", "tolerance": 0, "source": "user-confirmed" },
  "delta": -2,
  "elementRect": { "x": 120, "y": 212, "width": 320, "height": 38 },
  "screenshot": {
    "path": "screenshots/f_3a9c1e5b7d4e.png",
    "highlightRect": { "x": 24, "y": 24, "width": 320, "height": 38 },
    "sha256": "…"
  }
}
```

- **Finding id** = 12 หลักแรกของ sha256 จาก ruleId + URL ที่ normalize + selector + viewport ไม่รวมเวลาหรือลำดับการรัน
- `report.json` มี `run` (id, เวลา, เวอร์ชันเครื่องมือ, Playwright, Chromium, hash ของ config), `summary` (checked/passed/failed/skipped), `checks` ทุกองค์ประกอบที่ตรวจ และ `findings` = checks ที่ fail
- ลำดับ findings และ checks เรียงตามลำดับ DOM เสมอ

**Output และ exit code**

- `out/report.json`, `out/report.html`, `out/screenshots/<findingId>.png` ใช้ path สัมพัทธ์ เปิด HTML แบบ offline ได้
- exit 0 = ไม่มี finding, 1 = มี finding, 2 = error (config ผิด, โหลดหน้าไม่ได้, selector ไม่ unique)
- ฟิลด์ที่ตัดออกตอนเทียบผลรันซ้ำ: `run.id`, `run.startedAt`, `run.durationMs` เท่านั้น

## Tasks

ทำตามลำดับ แต่ละงานผูกกับ Checkpoint ที่ปิดมัน ห้ามเริ่มงานของ CP ถัดไปจน CP ก่อนหน้าผ่าน

1. **ตั้งโปรเจกต์** (CP0) — TypeScript `strict`, Node.js LTS pin ใน `engines` และ `.nvmrc`, Playwright pin เวอร์ชันแบบ exact, ติดตั้ง Chromium ผ่าน `npx playwright install chromium`, script `build`, `test`, `audit`
2. **หน้าทดสอบและ server** (CP1) — `fixtures/input-height.html` มี `input.text-input` 2 ตัว ตั้ง `box-sizing: border-box` และ height ตรง ๆ (38px, 40px) ตัวหนึ่งมี `id` อีกตัวไม่มี เพื่อใช้เส้นทาง fallback ของ selector ไม่มี web font ไม่มี animation พร้อม probe script แยกจากตัวตรวจที่พิมพ์ความสูงจริงของ input ทุกตัว เสิร์ฟบน `127.0.0.1` พอร์ตคงที่
3. **Fixture ย่อยสำหรับ mutation** (CP1) — 38→40 (ต้อง 0 finding), 38→39 และ 38→41 (ต้อง 1 finding ค่า actual ตรง), เพิ่ม input ที่ `display:none` (ต้อง skipped), เพิ่ม input compact 32px ที่ไม่ match (ต้องไม่ถูกตรวจ)
4. **Config loader** (CP1) — อ่านและ validate ตาม schema ในส่วนนิยาม เลือกไลบรารี validate เองได้ แต่ error ต้องบอก path ของฟิลด์
5. **Browser runner** (CP2) — Chromium headless, context กำหนด viewport, `deviceScaleFactor`, `locale: "en-US"`, `timezoneId: "UTC"`, `colorScheme: "light"`, `reducedMotion: "reduce"` รอ `load` และ `document.fonts.ready`
6. **วัดและตัดสิน** (CP2) — หาองค์ประกอบด้วย `match` วัด ตัดสิน pass/fail/skipped ตามนิยาม เก็บทุกผลใน `checks`
7. **Selector** (CP3) — สร้างตามลำดับที่กำหนด ตรวจความไม่ซ้ำและตรวจว่าชี้องค์ประกอบเดิม บันทึก `selectorMatchCount`
8. **ภาพหลักฐาน** (CP4) — ใส่ overlay หลังวัดเสร็จเท่านั้น (`position: absolute`, `pointer-events: none`, ไม่กระทบ layout) จับภาพด้วย `animations: "disabled"` และ `caret: "hide"` clip รอบองค์ประกอบเผื่อ 24px (ตัดที่ขอบหน้า) บันทึก `highlightRect` และ sha256 แล้วถอด overlay
9. **รายงาน** (CP5) — เขียน JSON Schema ของ `report.json` สร้าง HTML จาก object เดียวกับที่เขียน JSON escape ทุกค่า ใส่ `data-finding-id` และ `data-field` ใน HTML ให้ test ดึงค่ามาเทียบได้
10. **พิสูจน์การรันซ้ำ** (CP6) — สคริปต์ `npm run repeat -- --runs 3` รัน 3 รอบแยก out dir ตัดฟิลด์ที่กำหนดออก แล้ว diff JSON และ pixel diff ภาพ
11. **ส่งมอบ** (CP7) — README วิธีรันจากเครื่องเปล่า ข้อจำกัดที่รู้ `docs/references.md` และชุดหลักฐานใน `evidence/m1/`

## Checkpoints

ความคืบหน้าของ M1 = จำนวน CP ที่สถานะ “ผ่าน” CP ผ่านเมื่อเกณฑ์ทุกข้อเป็นจริง และ Reviewer เห็นหลักฐานในส่วนถัดไปแล้ว ไม่มีผ่านบางส่วน

| CP | ต้องพิสูจน์ | เกณฑ์ผ่าน | สถานะ |
| --- | --- | --- | --- |
| CP0 | สภาพแวดล้อมคงที่ | บนเครื่องที่ clone ใหม่ `npm ci && npm run build && npm test` ผ่าน เวอร์ชัน Node, Playwright, Chromium ถูก pin และพิมพ์ออกมาได้ | ยังไม่เริ่ม |
| CP1 | หน้าทดสอบและ config เชื่อถือได้ | probe แยกจากตัวตรวจวัดได้ 38.00 และ 40.00px ทุก fixture ย่อยโหลดได้ config ผิด schema ออก exit 2 พร้อม path ฟิลด์ | ยังไม่เริ่ม |
| CP2 | วัดและตัดสินถูก | fixture หลัก: checked 2, failed 1 (38px), passed 1 (40px) mutation ทุกกรณีให้ผลตาม Tasks ข้อ 3 ไม่มี false positive | ยังไม่เริ่ม |
| CP3 | selector ชี้องค์ประกอบเดียว | ทุก check มี `selectorMatchCount` = 1 วัดซ้ำผ่าน selector ได้ค่าเท่าเดิม input ที่ไม่มี `id` ใช้เส้นทาง fallback และยัง unique | ยังไม่เริ่ม |
| CP4 | ภาพชี้จุดผิดถูกตัว | PNG 1 ไฟล์ต่อ finding กรอบคลุม `elementRect` คลาดไม่เกิน 1px ค่าที่วัดหลังใส่ overlay เท่าก่อนใส่ ไม่มี caret หรือ animation ในภาพ | ยังไม่เริ่ม |
| CP5 | HTML และ JSON ตรงกัน | `report.json` ผ่าน schema test ดึงค่าจาก HTML DOM แล้วตรงกับ JSON ทุกฟิลด์ของทุก finding และ summary ภาพใน HTML คือไฟล์เดียวกับ `screenshot.path` เปิด offline ได้ | ยังไม่เริ่ม |
| CP6 | รันซ้ำได้ผลเดิม | รัน 3 รอบ JSON หลังตัดฟิลด์เวลาเหมือนกันทุกไบต์ finding id และลำดับเดิม pixel diff ของภาพ = 0 | ยังไม่เริ่ม |
| CP7 | คนอื่นรันตามได้ | Reviewer ทำตาม README บนเครื่องตัวเองได้ผลตรง CP2–CP6 `evidence/m1/` ครบตามรายการหลักฐาน | ยังไม่เริ่ม |

เมื่อแก้โค้ดหลัง CP ใดผ่านแล้ว ต้องรัน test ของ CP ที่ผ่านแล้วซ้ำ ถ้าไม่ผ่าน CP นั้นกลับเป็น “ไม่ผ่าน”

## หลักฐานที่ Reviewer ต้องขอดู

Reviewer ไม่รับคำบอกว่า “ทำแล้ว” แทนหลักฐาน ทุกชิ้นอยู่ใน `evidence/m1/<CP>/` สร้างจากคำสั่งที่บันทึกไว้ และต้องสร้างซ้ำได้บนเครื่อง Reviewer

| CP | หลักฐานที่ขอ | Reviewer ตรวจอะไร |
| --- | --- | --- |
| CP0 | log ของ `npm ci`, `build`, `test` จาก clone ใหม่, `package.json` และ lockfile, ผล `npx playwright --version` และเวอร์ชัน Chromium | ไม่มี `^` หรือ `~` ที่ Playwright, `tsconfig` เปิด `strict`, test ผ่านจริงไม่ใช่ 0 test |
| CP1 | ไฟล์ fixture ทุกตัว, ผล probe script, ตัวอย่าง config ผิด 3 แบบพร้อม output และ exit code | ความสูงมาจาก CSS ตรง ๆ ไม่พึ่ง font, error บอกฟิลด์ที่ผิดได้จริง |
| CP2 | `report.json` ของ fixture หลัก, ตารางผล mutation (fixture · ผลที่คาด · ผลจริง), output test | input 40px อยู่ใน `checks` เป็น pass, ค่า actual ไม่ถูก hardcode (39 และ 41 ออกมาตรง), compact ไม่ถูกตรวจ |
| CP3 | รายการ selector ทุก check พร้อม match count, test ที่ทำให้ selector ซ้ำโดยตั้งใจ | นำ selector ไปวางใน DevTools ของ fixture เองได้ 1 องค์ประกอบ, กรณีซ้ำได้ exit 2 ไม่ใช่ finding |
| CP4 | PNG ของ finding, `highlightRect` และ `elementRect` จาก JSON, ผลวัดก่อน/หลัง overlay | เปิดภาพดูด้วยตา กรอบอยู่ที่ input 38px ไม่ใช่ 40px, ไม่มี caret |
| CP5 | `report.html` + screenshot ของหน้า HTML, output ของ consistency test, output schema validation | HTML แสดง URL, selector, viewport, actual, expected, ภาพ ครบและตรง JSON, ลองแก้ค่าใน JSON แล้ว test ต้อง fail |
| CP6 | out dir ทั้ง 3 รอบ, ผล diff ของ JSON ที่ normalize แล้ว, ผล pixel diff, sha256 ของภาพ | diff ว่าง, ฟิลด์ที่ตัดออกมีแค่ 3 ฟิลด์ตามสัญญา ไม่มีการซ่อนความต่าง |
| CP7 | README, `docs/references.md`, รายการข้อจำกัดที่รู้, บันทึกการรันของ Reviewer เอง | Reviewer รันเองได้ finding id เดียวกับของ Sol, แหล่งอ้างอิงเป็นสาธารณะและไม่มีโค้ดคัดลอก |

## ความเสี่ยง คำถามเปิด และ Definition of Done

M1 จบเมื่อ CP0–CP7 สถานะ “ผ่าน” ครบทั้ง 8 ข้อ และ Reviewer เซ็นรับใน doc นี้

**ความเสี่ยงและทางกัน**

- **ค่า sub-pixel หรือ font ต่างเครื่อง** — fixture ตั้ง height ตรง ๆ และไม่ใช้ web font บันทึกค่าจริงทศนิยม 2 ตำแหน่งเสมอ
- **ภาพไม่คงที่** (caret, animation, anti-aliasing) — ปิด caret และ animation ตอนจับภาพ ไม่ focus input ถ้า pixel diff ไม่เป็น 0 ให้รายงานสาเหตุก่อนขอผ่อนเกณฑ์
- **Overlay เปลี่ยน layout** — วัดก่อนใส่ overlay เสมอ และวัดซ้ำหลังใส่เพื่อยืนยัน (CP4)
- **ทำเกินขอบเขต** — งานที่อยู่ใน Out of scope ให้จดไว้ใน `docs/backlog.md` ไม่เขียนโค้ดใน M1

**คำถามเปิด (ตอบก่อนเริ่ม CP2)**

- [ ] tolerance ของกฎ height เป็น 0px หรือ 0.5px
- [ ] ภาพหลักฐานเป็น clip รอบองค์ประกอบ (ค่าตั้งต้นใน brief) หรือเต็ม viewport
- [ ] ต้องมีระดับ severity ใน finding ตั้งแต่ M1 หรือไม่
