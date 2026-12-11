# Brief สำหรับ Sol — Milestone 2: ตรวจ Input บนหน้าจริงหนึ่งหน้า

Nov 14, 2026 · @phcaradanai

## Goal

M2 ต้องพิสูจน์ว่าเส้นทางตรวจจาก M1 ยังแม่นบนหน้าจริงหนึ่งหน้าที่ทีมควบคุม ที่ viewport เดียว ด้วยกฎ Input regular = 40 CSS px จาก M1 ความแม่นวัดจาก answer key ที่ทีมเจ้าของหน้าตรวจด้วยมือและลงนามไว้ก่อน

ผลลัพธ์ที่ต้องได้เมื่อจบ M2:

- **ไม่มี false positive:** ทุก finding ตรงกับจุดผิดใน answer key
- **ไม่พลาดจุดผิด:** ทุกจุดผิดใน answer key ถูกรายงาน พร้อม URL, selector ที่ชี้องค์ประกอบเดียว, viewport, actual, expected และภาพไฮไลต์
- **บอกความครอบคลุมตรง ๆ:** ทุกองค์ประกอบที่ดูเหมือนช่องกรอกอยู่ในกลุ่มใดกลุ่มหนึ่งของ coverage พร้อมเหตุผล ส่วนที่ไม่แน่ใจไม่กลายเป็น finding
- **รันซ้ำได้ผลเดิม:** บน page version เดียวกัน finding id, selector, ค่าที่วัด และภาพเหมือนเดิม
- **M1 ไม่ถดถอย:** test ของ fixture M1 ยังผ่านครบ

ความคืบหน้าวัดจาก Checkpoint CP0–CP9 เท่านั้น

## Scope

M2 เปลี่ยนแค่เป้าหมายจาก fixture เป็นหน้าจริงหนึ่งหน้า กฎ component และ viewport ยังเหมือน M1 สิ่งที่ไม่อยู่ใน In ถือว่าอยู่นอกขอบเขต

**In scope**

- หน้าจริง 1 หน้าที่ทีมเป็นเจ้าของ ไม่ต้อง login เปิดจาก local dev server หรือ staging ที่ทีมกำหนด ใช้ข้อมูลทดสอบเท่านั้น
- viewport เดียว 1280×800 @1x เหมือน M1 แสงสว่าง (light) Chromium headless
- กฎเดิมจาก M1: Input regular height = 40 CSS px, tolerance 0
- matcher ที่ทีมยืนยันว่าองค์ประกอบใดคือ Input regular และ exclude ที่ระบุเหตุผล
- answer key ที่เจ้าของหน้าลงนาม มีจุดผิดอย่างน้อย 1 จุด
- การรอหน้าพร้อม (readiness) และการตั้งสถานะหน้า เช่น consent ผ่าน config
- รายงาน coverage ขององค์ประกอบที่ดูเหมือนช่องกรอกทุกตัว
- selector ที่คงที่ข้ามการ reload บน DOM จริง
- งานค้างจาก M1: ส่วน “ข้อจำกัดที่รู้” ใน README

**Out of scope (milestone ถัดไป)**

- หลายหน้า, crawl, หน้าที่ต้อง login, หลาย viewport, dark mode
- อนุมาน variant เอง และข้อสังเกตจากค่าที่พบบ่อย
- Button, Input compact เป็นกฎ, property อื่นนอกจาก height
- ชี้ต้นเหตุ CSS และสร้าง patch
- องค์ประกอบใน iframe ข้าม origin และ shadow root ทุกแบบ (open และ closed) ให้รายงานเป็น not scanned เท่านั้น
- สถานะ hover, focus, error, disabled ของ input

## สิ่งที่ต่างจาก M1 และสัญญาที่เพิ่ม

สัญญาของ M1 (การวัด height, การตัดสิน, finding id, exit code, ฟิลด์ที่ตัดออกตอนเทียบผล) ใช้ต่อทั้งหมด ส่วนนี้กำหนดเฉพาะสิ่งที่หน้าจริงต้องมีเพิ่ม ถ้า Sol จะเปลี่ยนข้อใด ให้เสนอใน comment ก่อนเขียนโค้ด

**1. Answer key คือเกณฑ์ความแม่น**

เจ้าของหน้าสร้าง answer key ด้วยมือใน DevTools ก่อนที่ตัวตรวจจะรันกับหน้านั้น ห้ามใช้ผลของตัวตรวจช่วยสร้าง เพราะจะกลายเป็นการตรวจตัวเอง ทุกองค์ประกอบที่ดูเหมือนช่องกรอกต้องอยู่ใน key

```json
{
  "pageVersion": "<deploy id หรือ commit ของหน้า>",
  "viewport": { "width": 1280, "height": 800, "deviceScaleFactor": 1 },
  "labeledBy": "<เจ้าของหน้า>",
  "elements": [
    { "key": "email", "locator": "[data-testid=signup-email]", "bucket": "matched", "heightPx": 38, "expectFinding": true },
    { "key": "name", "locator": "[data-testid=signup-name]", "bucket": "matched", "heightPx": 40, "expectFinding": false },
    { "key": "remember", "locator": "#remember", "bucket": "excluded", "reason": "checkbox", "expectFinding": false }
  ]
}
```

**2. Config ที่เพิ่มจาก M1**

```json
{
  "schemaVersion": "2",
  "target": {
    "url": "https://staging.example.test/signup",
    "pageVersion": { "expected": "<deploy id>", "source": "meta[name=app-version]" }
  },
  "setup": { "storageState": "config/m2-storage.json" },
  "ready": { "waitForSelector": "[data-testid=signup-form]", "stableForMs": 500 },
  "components": [
    {
      "id": "input.regular",
      "match": "[data-ds=input][data-size=regular]",
      "exclude": [
        { "selector": "input[type=checkbox], input[type=radio]", "reason": "ไม่ใช่ช่องกรอกข้อความ" },
        { "selector": "[data-size=compact]", "reason": "compact ไม่มีกฎใน M2" }
      ],
      "rules": [ "เหมือน M1: height 40px, tolerance 0, user-confirmed" ]
    }
  ]
}
```

- **pageVersion** ตัวตรวจอ่านค่าจากหน้าตอนรัน ไม่ตรงกับ `expected` = exit 2 บันทึกค่าที่อ่านได้ในรายงานเสมอ
- **setup** ตั้งสถานะหน้าด้วย cookie หรือ localStorage ที่ประกาศไว้เท่านั้น ไม่มีสคริปต์คลิก ไม่เก็บ credential จริง
- **ready** รอ `load` → `document.fonts.ready` → `waitForSelector` → วัด rect ของ candidate สองครั้งห่างกัน `stableForMs` ต้องเท่ากัน ไม่เท่าภายใน 10 วินาที = exit 2

**3. Coverage: ทุก candidate อยู่ในกลุ่มเดียว**

Candidate = `input` (ยกเว้น `type=hidden`), `textarea`, `select`, `[contenteditable]`, `[role=textbox]`, `[role=combobox]`, `[role=searchbox]`

| กลุ่ม | เงื่อนไข | ออก finding ได้ |
| --- | --- | --- |
| matched | ตรง `match` และไม่ตรง `exclude` ตัดสิน pass, fail หรือ skipped แบบ M1 | ได้ เมื่อ fail |
| excluded | ตรง `exclude` ข้อใดข้อหนึ่ง บันทึก reason จาก config | ไม่ได้ |
| unclassified | เป็น candidate แต่ไม่ตรงทั้ง `match` และ `exclude` ให้ทีมจัดกลุ่ม | ไม่ได้ |
| not scanned | อยู่ใน iframe ข้าม origin หรือ shadow root บันทึกจำนวนและตำแหน่งที่พบ | ไม่ได้ |

**4. Selector บน DOM จริง**

- ลำดับเดิมจาก M1 แต่ต้องข้าม token ที่ไม่คงที่: id แบบ `:r1a:` หรือมีเลขยาว, class ที่เป็น hash เช่น `css-1x2y3z` หรือ `_a1b2c3` รายการ pattern อยู่ใน config แก้ได้
- เพิ่ม `[aria-label]` และ `[placeholder]` เป็นทางเลือกก่อน path ด้วย `:nth-of-type`
- ต้อง unique และชี้องค์ประกอบเดิมหลัง reload 3 ครั้ง (เทียบกับ locator ใน answer key)

**5. ภาพหลักฐาน**

- องค์ประกอบนอก viewport ให้ scroll เข้ามาก่อนจับภาพ และวัดซ้ำหลัง scroll ต้องได้ค่าเดิม
- ตรวจการบังด้วย `elementFromPoint` ที่กึ่งกลางองค์ประกอบ ถูกบัง (เช่น sticky header) ให้บันทึก `screenshot.occluded: true` finding ยังคงออก
- ภาพครอปเผื่อ 24px เหมือน M1 หน้าต้องใช้ข้อมูลทดสอบ ไม่มีข้อมูลส่วนบุคคลจริง

**6. รายงาน**

- `schemaVersion` เป็น `"2"` เพิ่ม `target.pageVersion` (expected และ observed) และ `coverage` ที่มีจำนวนและรายการของทุกกลุ่ม
- HTML มีส่วน coverage ที่ตรงกับ JSON ตรวจด้วย verifier ตัวเดิมจาก M1 ที่ขยายแล้ว
- ฟิลด์ที่ตัดออกตอนเทียบผลรันซ้ำยังเป็น 3 ฟิลด์เดิม

## Tasks

ทำตามลำดับ แต่ละงานผูกกับ CP ที่ปิดมัน งานที่ 2 เป็นของทีมเจ้าของหน้า Sol เตรียมเครื่องมือให้แต่ไม่กรอก answer key เอง

1. **ฐานจาก M1** (CP0) — แตก branch `m2` จาก commit `b6471865` เพิ่มส่วน “ข้อจำกัดที่รู้” ใน README (ปัญหา loopback ใน Windows sandbox, การติดตั้งที่ยืนยันแล้วจาก cache) คง pin เวอร์ชันเดิม ถ้าต้องเปลี่ยนให้เสนอก่อน
2. **เลือกหน้าและทำ answer key** (CP1, ทีมเจ้าของหน้า) — ระบุ URL, เจ้าของ, ที่มาของ pageVersion แล้วตรสอบด้วยมือใน DevTools ที่ 1280×800 ต้องมีจุดผิดอย่างน้อย 1 จุด ถ้าไม่มีตามธรรมชาติ ให้ใส่จุดผิดที่ตั้งใจบน staging พร้อมบันทึกว่าเป็น seeded เจ้าของหน้าลงนามก่อนตัวตรวจรันกับหน้านั้น
3. **Schema และ validator ของ answer key** (CP1) — Sol เขียน schema ตามส่วนนิยามข้อ 1 ตรวจว่า locator ทุกตัว unique บนหน้าและ pageVersion ตรง
4. **Config M2** (CP1) — matcher และ exclude ตาม attribute ของ design system ที่ทีมยืนยัน ไม่เดาจาก class ที่เห็นบนหน้า
5. **โหลดหน้าให้นิ่ง** (CP2) — ตรวจ pageVersion, ใช้ `storageState`, ลำดับ ready ตามสัญญา บันทึกเวลาแต่ละขั้นและ console error ลงรายงาน
6. **Candidate และ coverage** (CP3) — หา candidate ตามนิยาม จัดกลุ่ม 4 กลุ่ม เขียน `scripts/compare-answer-key.mjs` ที่พิมพ์กลุ่มที่ไม่ตรง และ TP / FP / FN ของ finding
7. **วัดและออก finding** (CP4) — ใช้การวัดของ M1 เทียบกับ answer key ด้วยสคริปต์ข้อ 6
8. **Selector ที่คงที่** (CP5) — กรอง token ไม่คงที่ เพิ่ม `aria-label` และ `placeholder` ตรวจ unique และตัวเดิมหลัง reload 3 ครั้ง
9. **ภาพหลักฐานบนหน้าจริง** (CP6) — scroll เข้ามา วัดซ้ำ ตรวจการบัง แล้วจับภาพแบบ M1
10. **รายงาน v2** (CP7) — schema `"2"` เพิ่ม pageVersion และ coverage ให้ HTML แสดง coverage ขยาย `scripts/verify-report.mjs` ให้ตรวจส่วนใหม่ด้วย
11. **รันซ้ำ** (CP8) — ใช้ `scripts/repeat.mjs` กับหน้าจริง 3 รอบบน pageVersion เดียว และรันหนึ่งรอบด้วย `expected` ผิดเพื่อพิสูจน์ exit 2
12. **ส่งมอบ** (CP9) — README ส่วน M2, หลักฐานใน `evidence/m2/`, commit ที่ระบุชัดให้ Reviewer clone

## Checkpoints

ความคืบหน้าของ M2 = จำนวน CP ที่สถานะ “ผ่าน” CP ผ่านเมื่อเกณฑ์ทุกข้อเป็นจริง และ Reviewer เห็นหลักฐานในส่วนถัดไปแล้ว ไม่มีผ่านบางส่วน เกณฑ์เทียบกับ answer key ที่ลงนามใน CP1 เท่านั้น

| CP | ต้องพิสูจน์ | เกณฑ์ผ่าน | สถานะ |
| --- | --- | --- | --- |
| CP0 | ฐานจาก M1 ไม่ถดถอย | test ของ M1 ผ่าน 11/11 บน branch `m2` README มีส่วน “ข้อจำกัดที่รู้” เวอร์ชัน Node, Playwright, Chromium เท่า M1 หรือมีเหตุผลที่อนุมัติแล้ว | ยังไม่เริ่ม |
| CP1 | หน้าและ answer key ถูกตรึงไว้ | answer key ผ่าน validator ลงนามโดยเจ้าของหน้าก่อนรันตัวตรวจ มีจุดผิด ≥ 1 และ matched ที่ถูก ≥ 1 config M2 ผ่าน schema | ยังไม่เริ่ม |
| CP2 | โหลดหน้าจริงได้นิ่ง | โหลด 5 ครั้งติด ได้จำนวน candidate และค่าที่วัดเท่ากันทุกครั้ง pageVersion ผิดออก exit 2 หน้าไม่นิ่งใน 10 วินาทีออก exit 2 | ยังไม่เริ่ม |
| CP3 | coverage ครบและตรง key | ทุก candidate อยู่ในกลุ่มเดียว กลุ่มตรง answer key 100% ไม่มี unclassified หรือ not scanned ที่กลายเป็น finding | ยังไม่เริ่ม |
| CP4 | finding แม่นตาม key | FP = 0, FN = 0 ต่อ answer key ค่า actual ต่างจาก `heightPx` ใน key ไม่เกิน 0.01px | ยังไม่เริ่ม |
| CP5 | selector ใช้ได้บน DOM จริง | ทุก check unique และชี้องค์ประกอบเดิมหลัง reload 3 ครั้ง ไม่มี selector ที่มี token ตาม pattern ไม่คงที่ | ยังไม่เริ่ม |
| CP6 | ภาพชี้จุดผิดถูกตัวบนหน้าจริง | PNG 1 ไฟล์ต่อ finding กรอบคลาดจาก `elementRect` ≤ 1px ค่าหลัง scroll และหลัง overlay เท่าเดิม ทุกภาพมีค่า `occluded` และตรงกับที่ตาเห็น ไม่มีข้อมูลส่วนบุคคลจริง | ยังไม่เริ่ม |
| CP7 | HTML และ JSON ตรงกัน | `report.json` ผ่าน schema v2 verifier ยืนยันทุกฟิลด์รวม coverage แก้ค่าใน JSON แล้ว verifier ต้อง fail | ยังไม่เริ่ม |
| CP8 | รันซ้ำได้ผลเดิม | 3 รอบบน pageVersion เดียว: JSON ที่ normalize แล้วเหมือนกันทุกไบต์ pixel diff ของภาพครอป = 0 | ยังไม่เริ่ม |
| CP9 | คนอื่นรันตามได้ | Reviewer clone commit ที่ระบุแล้วรันกับหน้าเดียวกัน ได้ finding id และ coverage เดียวกับของ Sol `evidence/m2/` ครบ | ยังไม่เริ่ม |

เมื่อแก้โค้ดหลัง CP ใดผ่านแล้ว ต้องรัน test ของ CP ที่ผ่านแล้วซ้ำ รวม test ของ M1 ถ้าหน้าเปลี่ยน pageVersion ระหว่าง M2 ต้องทำ answer key ใหม่และตรวจ CP1–CP8 ซ้ำ

## หลักฐานที่ Reviewer ต้องขอดู

ทุกชิ้นอยู่ใน `evidence/m2/<CP>/` สร้างจากคำสั่งที่บันทึกไว้ และต้องสร้างซ้ำได้บนเครื่อง Reviewer Reviewer ต้องเปิดไฟล์หลักฐานเอง ไม่ตัดสินจากคำสรุปของคนอื่น

| CP | หลักฐานที่ขอ | Reviewer ตรวจอะไร |
| --- | --- | --- |
| CP0 | log ของ `npm test` บน branch `m2`, diff ของ README, ผล `npm run versions` | M1 ยัง 11/11, ส่วนข้อจำกัดบอกอาการและทางแก้ |
| CP1 | answer key ที่ลงนาม, ภาพ DevTools ที่เจ้าของหน้าใช้วัด, ผล validator, config M2, บันทึกว่าจุดผิดเป็นธรรมชาติหรือ seeded | เวลาลงนามของ key อยู่ก่อน log การรันตัวตรวจครั้งแรกกับหน้านั้น, matcher อ้าง attribute ที่ทีมยืนยัน |
| CP2 | log การโหลด 5 ครั้งพร้อมเวลาแต่ละขั้น, output กรณี pageVersion ผิด และหน้าไม่นิ่ง | จำนวน candidate และค่าเท่ากันทุกครั้ง, กรณีผิดได้ exit 2 ไม่ใช่ผลบางส่วน |
| CP3 | ส่วน `coverage` ของ `report.json`, output ของ `compare-answer-key.mjs` | ทุก key อยู่ในกลุ่มเดียวกับที่ตัวตรวจให้, เหตุผล exclude มาจาก config |
| CP4 | `report.json`, ตาราง TP / FP / FN จากสคริปต์, ค่า actual เทียบกับ key | เปิดหน้าใน DevTools เองแล้วสุ่มวัดอย่างน้อย 1 จุดผิดและ 1 จุดที่ถูก |
| CP5 | รายการ selector พร้อม match count หลัง reload ทั้ง 3 ครั้ง, test ที่มี id และ class แบบ hash | วาง selector ลง DevTools ได้ 1 องค์ประกอบตรงกับ key, ไม่มี token ที่เปลี่ยนตาม build |
| CP6 | PNG ทุก finding, `highlightRect`, `elementRect`, `occluded`, ค่าก่อน/หลัง scroll และ overlay | ดูด้วยตาทุกภาพ: กรอบอยู่ที่ช่องที่ผิด, ผล occluded ตรงกับที่เห็น, ไม่มีข้อมูลส่วนบุคคล |
| CP7 | `report.html` + ภาพหน้า HTML, output verifier, ผลการแก้ค่าใน JSON | ส่วน coverage ใน HTML ตรง JSON, verifier จับค่าที่ถูกแก้ใน coverage ได้ด้วย |
| CP8 | out dir 3 รอบ, diff ของ JSON ที่ normalize, pixel diff, sha256 ของภาพ, pageVersion ที่อ่านได้ทุกรอบ | diff ว่าง, ตัดออกแค่ 3 ฟิลด์ตามสัญญา, pageVersion เดียวกันทุกรอบ |
| CP9 | commit สำหรับ clone, log การรันของ Reviewer เอง, README ส่วน M2 | Reviewer ได้ finding id และ coverage เดียวกับ Sol บน pageVersion เดียวกัน |

## ความเสี่ยง คำถามเปิด และ Definition of Done

M2 จบเมื่อ CP0–CP9 สถานะ “ผ่าน” ครบ 10 ข้อ Reviewer ลงนามจากการเปิดหลักฐานเอง และบันทึก commit กับ pageVersion ที่ใช้ตัดสินไว้ใน doc นี้

**ความเสี่ยงและทางกัน**

- **หน้าเปลี่ยนระหว่างทำงาน** — ตรึง pageVersion ไว้ตลอด M2 ตัวตรวจหยุดด้วย exit 2 เมื่อไม่ตรง ขอให้ทีมงด deploy หน้านี้หรือแยก environment ให้
- **เนื้อหาเปลี่ยนทุกครั้งที่โหลด** (เวลา, carousel, A/B, สคริปต์บุคคลที่สาม) — เลือกหน้าที่มีส่วนนี้น้อย ปิด A/B ผ่าน `storageState` ถ้าภาพครอปยังเปลี่ยน ให้หยุดและเสนอ mask ใน comment ก่อนเปลี่ยนเกณฑ์ CP8
- **Web font ทำให้ความสูงเปลี่ยน** — รอ `document.fonts.ready` และ stability check บันทึก font ที่โหลดได้จริงลงรายงาน
- **Answer key ผิดเอง** — เมื่อตัวตรวจไม่ตรง key ห้ามแก้ key ให้ตรงตัวตรวจ ให้เจ้าของหน้าวัดใหม่และบันทึกการแก้พร้อมเหตุผล
- **ข้อมูลส่วนบุคคลในภาพ** — ใช้ staging ที่มีแต่ข้อมูลทดสอบ ไม่ commit ภาพที่มีข้อมูลจริงลง repo
- **สภาพแวดล้อมเครือข่าย** — ถ้า staging อยู่นอก loopback ต้องตรวจว่า sandbox ของ Sol และ Reviewer เข้าถึงได้ ก่อนเริ่ม CP2

**คำถามเปิด (ตอบก่อนเริ่ม CP1)**

- [ ] หน้าไหน URL อะไร ใครเป็นเจ้าของที่ลงนาม answer key
- [ ] pageVersion อ่านจากอะไร (meta tag, header, หรือ endpoint)
- [ ] design system มี attribute ที่บอก component และ size ไหม ถ้าไม่มี matcher จะอ้างอะไรที่ทีมยืนยันได้
- [ ] จุดผิดใน answer key เป็นของจริงบนหน้า หรือต้อง seed บน staging
- [ ] tolerance 0px จาก M1 ยังไม่ได้ยืนยันเป็นกฎ หน้าจริงมีโอกาสเจอค่าเช่น 39.5px จะคง 0px หรือใช้ 0.5px
