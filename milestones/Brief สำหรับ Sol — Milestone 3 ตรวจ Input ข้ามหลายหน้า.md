# Brief สำหรับ Sol — Milestone 3: ตรวจ Input ข้ามหลายหน้า

Nov 14, 2026 · @phcaradanai

## Goal

M3 ต้องพิสูจน์ว่าตัวตรวจจาก M2 ตรวจหน้าจริงอย่างน้อย 3 หน้าจาก deploy เดียวกันได้ในการรันครั้งเดียว แม่นเท่าตรวจทีละหน้า และรวมจุดผิดเดียวกันที่พบซ้ำหลายหน้าเป็นกลุ่มเดียวที่แก้ได้ทีเดียว กฎยังเป็น Input regular = 40 CSS px ที่ viewport เดียว 1280×800 @1x

ผลลัพธ์ที่ต้องได้เมื่อจบ M3:

- **แม่นทุกหน้า:** FP = 0 และ FN = 0 ต่อ answer key ของทุกหน้า coverage ตรง key ทุกหน้า
- **กลุ่มข้ามหน้าถูกต้อง:** จุดผิดที่เป็น element เดียวกันบนหลายหน้า (เช่นช่องค้นหาใน header) อยู่ในกลุ่มเดียวตามที่ key กำหนด ไม่มีกลุ่มที่รวม element ต่างกัน
- **หน้าไม่กระทบกัน:** หน้าหนึ่งล้มหรือ version ไม่ตรง ไม่ทำให้ผลของหน้าอื่นเปลี่ยน ลำดับหน้าใน manifest ไม่เปลี่ยน finding
- **รายงานเดียวอ่านได้ทั้งเว็บ:** HTML และ JSON ตรงกัน มีภาพรวมต่อหน้า กลุ่มข้ามหน้า และรายละเอียดต่อหน้า
- **รันซ้ำได้ผลเดิม:** บน site version เดียวกัน ผลทุกหน้าและทุกกลุ่มเหมือนเดิม
- **M1 และ M2 ไม่ถดถอย:** test เดิมผ่านครบ

ความคืบหน้าวัดจาก Checkpoint CP0–CP9 เท่านั้น

## Scope

M3 เปลี่ยนจากหน้าเดียวเป็นชุดหน้าที่ระบุชื่อไว้ กฎ component viewport และสัญญาต่อหน้าของ M2 ใช้ต่อทั้งหมด สิ่งที่ไม่อยู่ใน In ถือว่าอยู่นอกขอบเขต

**In scope**

- หน้าจริง 3–5 หน้าที่ทีมควบคุม อยู่ใน deploy เดียวกัน ไม่ต้อง login ระบุเป็นรายการใน manifest ไม่ค้นหาหน้าเอง
- answer key ต่อหน้าที่เจ้าของลงนาม พร้อมกลุ่มข้ามหน้าที่คาดหวัง
- แยก browser context ต่อหน้า และสถานะต่อหน้า (ok หรือ error) เมื่อบางหน้าล้ม
- การจัดกลุ่ม finding ข้ามหน้าตามกติกาที่กำหนดไว้ชัด
- สรุปค่าที่วัดได้ต่อกฎข้ามหน้า (ค่าไหนพบกี่ครั้ง) เป็นข้อมูล ไม่ใช่ finding
- รายงาน v3 แบบไฟล์เดียวครอบทุกหน้า
- งานค้างจาก M2: เก็บ log ดิบของ Reviewer ในหลักฐาน CP9 ทุกครั้ง

**Out of scope (milestone ถัดไป)**

- crawl หรือค้นหาลิงก์เอง, หน้าที่ต้อง login, หลาย viewport, dark mode
- อนุมาน variant เอง และเสนอค่ามาตรฐานจากค่าที่พบบ่อย
- ชี้ต้นเหตุ CSS และสร้าง patch แม้จุดผิดในกลุ่มเดียวกันน่าจะมาจาก CSS เดียวกัน
- Button, Input compact เป็นกฎ, property อื่นนอกจาก height
- รันหลายหน้าพร้อมกัน (parallel) ใน M3 รันทีละหน้าตามลำดับ
- iframe และ shadow root ยังเป็น not scanned ตาม M2

## สัญญาที่เพิ่มจาก M2

สัญญาต่อหน้าของ M2 (การวัด, coverage 4 กลุ่ม, selector, ภาพ, diagnostics) ใช้ต่อกับทุกหน้า ส่วนนี้กำหนดเฉพาะสิ่งที่เกิดจากการตรวจหลายหน้า ถ้า Sol จะเปลี่ยนข้อใด ให้เสนอใน comment ก่อนเขียนโค้ด

**1. Manifest ของหน้า**

```json
{
  "schemaVersion": "3",
  "site": {
    "baseUrl": "http://127.0.0.1:4176",
    "version": { "expected": "workshop-m3-local-v1", "source": "meta[name=app-version]" }
  },
  "viewport": { "width": 1280, "height": 800, "deviceScaleFactor": 1 },
  "pages": [
    { "id": "register", "path": "/index.html" },
    { "id": "schedule", "path": "/schedule.html" },
    { "id": "faq", "path": "/faq.html" },
    { "id": "contact", "path": "/contact.html" }
  ],
  "components": [ "เหมือน M2: match, exclude และกฎ height 40px ใช้ร่วมกันทุกหน้า" ]
}
```

- `pages[].id` ไม่ซ้ำและไม่เปลี่ยนตลอด M3 แต่ละหน้าตั้ง `ready` และ `setup` ทับค่ากลางได้ แต่ matcher และกฎใช้ร่วมกัน
- ทุกหน้าต้องอ่าน site version ได้ตรง `expected` หน้าไหนไม่ตรงเป็น error เฉพาะหน้านั้น
- ตัวตรวจห้ามอ่าน answer key ไฟล์ key ใช้กับสคริปต์เทียบผลเท่านั้น

**2. Answer key ต่อหน้า**

รูปแบบเดิมจาก M2 เก็บที่ `answer-keys/<pageId>.json` เพิ่ม `pageId` และ `sharedKey` บน element ที่เป็นตัวเดียวกันข้ามหน้า เช่น `"sharedKey": "header-search"` กลุ่มที่คาดหวัง = finding ที่มี `sharedKey` เดียวกัน ส่วน finding ที่ไม่มี `sharedKey` เป็นกลุ่มเดี่ยว

**3. การแยกหน้าและสถานะการรัน**

- หนึ่งหน้าต่อหนึ่ง browser context ใหม่ ปิดทิ้งหลังจบหน้า cookie และ storage ไม่ข้ามหน้า รันตามลำดับใน manifest ทีละหน้า
- ทุกหน้ามี `status` = `ok` หรือ `error` พร้อม `errorCode` (`version_mismatch`, `not_ready`, `load_failed`, `selector_ambiguous` และ `audit_failed` สำหรับข้อผิดพลาดอื่นที่ไม่เข้าสี่แบบแรก) หน้าที่ error ไม่มี checks หรือ findings
- ถ้ามีหน้า error ใด ๆ ยังเขียน `report.json` ของหน้าที่ ok พร้อม `run.complete: false` HTML แสดงแถบเตือนว่ารายงานไม่ครบ และออก exit 2 (กฎนี้แทนกฎของ M2 ที่ไม่สร้างรายงานเมื่อผิดพลาด)
- exit 0 = ครบทุกหน้าและไม่มี finding, 1 = ครบทุกหน้าและมี finding, 2 = config ผิดหรือมีหน้า error
- `diagnostics.json` แยกตาม `pageId` และไม่นำมาเทียบตอนรันซ้ำเหมือน M2

**4. การจัดกลุ่มข้ามหน้า**

- **ความหมายของกลุ่ม (ผู้ใช้ยืนยันแล้ว):** กลุ่มคือ element เดียวกันที่ใช้ร่วมกันหลายหน้า ไม่ใช่จุดผิดที่บังเอิญมี selector และค่าเหมือนกัน
- finding id ต่อหน้าคงเดิม (มี URL อยู่ใน hash) กลุ่มเป็นชั้นที่เพิ่มขึ้น ไม่แทน finding
- รวมกลุ่มเมื่อ `ruleId`, `selector`, `actual.value` และ `landmark` เท่ากัน **และ** selector มาจาก attribute เชิงความหมาย (`#id`, `data-testid`, `name`, `aria-label`, `placeholder`) group id = `g_` + 12 หลักแรกของ sha256 จากสี่ค่านั้น
- `landmark` = แท็กของ ancestor ที่ใกล้ที่สุดใน `header`, `nav`, `main`, `aside`, `footer` ต่อด้วย id ของ form ที่ใกล้ที่สุดถ้ามี เช่น `header` สำหรับช่องค้นหาใน header และ `main form#contact-form` สำหรับช่องในฟอร์มติดต่อ บันทึกค่านี้ใน check ทุกตัว
- selector แบบ path (`:nth-of-type`) อาจตรงกันโดยบังเอิญบนหน้าต่างกัน finding ที่ใช้ selector แบบนี้อยู่กลุ่มเดี่ยวเสมอ
- ไม่เดาว่าสองกลุ่มมีต้นเหตุ CSS เดียวกัน เพราะอยู่นอกขอบเขต

**5. สรุปค่าที่วัดได้ข้ามหน้า**

ต่อกฎ: รายการ `{ value, count, pageIds }` จาก check ที่ pass และ fail เรียงตาม value เป็นข้อมูลอย่างเดียว ไม่ออก finding ไม่เสนอค่ามาตรฐาน

**6. รายงาน v3**

- `report.json`: `run` (เพิ่ม `complete`), `site.version` (expected, observed ต่อหน้า), `pages[]` (id, url, status, errorCode, coverage, checks, findings), `groups[]` (id, ruleId, selector, actual, occurrences ที่มี pageId และ findingId), `summary` (จำนวนต่อหน้าและรวม, จำนวนกลุ่ม, สรุปค่าที่วัดได้)
- `report.html`: ภาพรวมต่อหน้า → กลุ่มข้ามหน้า → สรุปค่าที่วัดได้ → รายละเอียดต่อหน้า ภาพหลักฐานอยู่ที่ `screenshots/<pageId>/<findingId>.png`
- ลำดับ `pages` ตาม manifest ลำดับ `groups` ตาม group id ลำดับ occurrences ตาม pageId ฟิลด์ที่ตัดออกตอนเทียบผลรันซ้ำยังเป็น 3 ฟิลด์เดิม

## Tasks

ทำตามลำดับ แต่ละงานผูกกับ CP ที่ปิดมัน งานที่ 2 เป็นของเจ้าของหน้า Sol เตรียมเครื่องมือให้แต่ไม่กรอก answer key เอง

1. **ฐานจาก M2** (CP0) — เริ่มจาก branch `m3` ที่แตกจาก `21eee1e` และมี staging หลายหน้าอยู่แล้ว คง pin เวอร์ชันเดิม test ของ M1 และ M2 ต้องผ่านก่อนแก้โค้ดใด ๆ
2. **เลือกชุดหน้าและทำ answer key** (CP1, เจ้าของหน้า) — 3–5 หน้าจาก deploy เดียวกัน ต้องมี: หน้าที่มีจุดผิดอย่างน้อย 2 หน้า, หน้าที่ไม่มีจุดผิดอย่างน้อย 1 หน้า, element ที่ใช้ร่วมกันและผิดบนอย่างน้อย 2 หน้า และอย่างน้อย 1 คู่ที่ผิดด้วยค่าเดียวกันแต่เป็นคนละ element (ต้องไม่ถูกรวมกลุ่ม) จุดที่ seed ต้องทำก่อนตรึง site version และลงนามทุก key ก่อนรันตัวตรวจ
3. **Schema และ validator** (CP1) — schema ของ manifest และ answer key ต่อหน้า validator ตรวจว่า key ครบทุกหน้าใน manifest, `sharedKey` อยู่บน element ที่มี attribute เชิงความหมาย และทุก key ใช้ site version เดียวกัน
4. **ตัวรันหลายหน้า** (CP2) — context ใหม่ต่อหน้า สถานะและ errorCode ต่อหน้า `run.complete` และ exit code ตามสัญญา พร้อม fixture ทดสอบที่ทำให้หน้าหนึ่งล้มแต่ละแบบ
5. **ตรวจต่อหน้า** (CP3) — ใช้การตรวจของ M2 กับทุกหน้า ขยาย `compare-answer-key.mjs` ให้พิมพ์ TP / FP / FN และ coverage ต่อหน้าและรวม
6. **จัดกลุ่มข้ามหน้า** (CP4) — ตามกติกาในสัญญาข้อ 4 ให้สคริปต์เทียบผลพิมพ์กลุ่มที่ได้เทียบกับกลุ่มที่คาดจาก `sharedKey` พร้อมผลรวมผิด (รวม element ต่างกัน) และแยกผิด (ไม่รวม element เดียวกัน)
7. **พิสูจน์ว่าลำดับหน้าไม่มีผล** (CP5) — รัน manifest ตามลำดับปกติและกลับด้าน แล้วเทียบ findings, coverage และ groups หลังเรียงตาม id
8. **Selector และภาพต่อหน้า** (CP6) — ใช้เกณฑ์ CP5 และ CP6 ของ M2 กับทุกหน้า เก็บภาพที่ `screenshots/<pageId>/`
9. **รายงาน v3** (CP7) — schema `"3"`, HTML ตามลำดับในสัญญา แถบเตือนเมื่อ `run.complete: false` ขยาย `verify-report.mjs` ให้ตรวจ pages, groups และ summary
10. **รันซ้ำ** (CP8) — 3 รอบบน site version เดียวกัน เทียบเฉพาะรอบที่ `run.complete: true`
11. **ส่งมอบ** (CP9) — README ส่วน M3, หลักฐานใน `evidence/m3/`, commit ที่ระบุชัด และที่ว่างสำหรับ log ดิบของ Reviewer ที่ `evidence/m3/CP9/reviewer-clean-clone/`

**ชุดหน้าที่เตรียมไว้สำหรับ CP1 (รอเจ้าของวัดและลงนาม)**

staging M3 อยู่ที่ `staging/workshop-m3/` บน branch `m3` รันด้วย `node staging/serve-workshop-m3.mjs` (port 4176) ทุกหน้ามี `app-version` = `workshop-m3-local-v1` staging ของ M2 (port 4175) ไม่ถูกแก้ ค่าในตารางคือเจตนาของหน้าที่ PM วัดยืนยันแล้วด้วย Chromium เจ้าของหน้าต้องวัดเองใน DevTools ก่อนลงนาม key

| หน้า | Input regular (40px) | จุดผิดที่ seed (38px) | ตอบเงื่อนไข |
| --- | --- | --- | --- |
| `/index.html` (register) | `#fullName`, `#phone`, `#organization`, `#role`, `#dietary` | `#site-search`, `#email` | หน้าที่มีจุดผิด |
| `/schedule.html` | `#schedule-filter`, `#reminder-email` | `#site-search` | หน้าที่มีจุดผิด |
| `/faq.html` | `#faq-search`, `#newsletter-email` | ไม่มี (header แบบไม่มีช่องค้นหา) | หน้าสะอาด |
| `/contact.html` | `#contact-name`, `#contact-phone` | `#site-search`, `#contact-email` | หน้าที่มีจุดผิด |

- **element ที่ใช้ร่วมและผิดหลายหน้า:** `#site-search` ใน header ผิดบน 3 หน้า มาจากกฎ CSS เดียวกัน (`.site-header input[...]`) ควรได้ `sharedKey` เดียวกัน
- **คู่ค่าเท่ากันแต่คนละ element:** `#email` (register) กับ `#contact-email` (contact) สูง 38px ทั้งคู่ ต้องไม่ถูกรวมกลุ่ม
- **กลุ่มตามเจตนา:** finding 5 รายการใน 3 กลุ่ม: `#site-search` (3 หน้า), `#email` (1), `#contact-email` (1) ไม่มี iframe หรือ shadow host ไม่มี console error
- candidate ที่ไม่ใช่ Input regular (radio, checkbox, select, textarea) ตรง exclude เดิมของ M2 ทั้งหมด

## Checkpoints

ความคืบหน้าของ M3 = จำนวน CP ที่สถานะ “ผ่าน” CP ผ่านเมื่อเกณฑ์ทุกข้อเป็นจริง และ Reviewer เปิดหลักฐานเองแล้ว ไม่มีผ่านบางส่วน

| CP | ต้องพิสูจน์ | เกณฑ์ผ่าน | สถานะ |
| --- | --- | --- | --- |
| CP0 | ฐานจาก M1 และ M2 ไม่ถดถอย | test เดิมผ่านทั้งหมดบน branch `m3` เวอร์ชัน Node, Playwright, Chromium เท่าเดิมหรือมีเหตุผลที่อนุมัติแล้ว | ผ่าน |
| CP1 | ชุดหน้าและ key ถูกตรึงไว้ | manifest และ key ทุกหน้าผ่าน validator ลงนามก่อนรันตัวตรวจ เงื่อนไขชุดหน้าใน Tasks ข้อ 2 ครบ | ผ่าน |
| CP2 | หน้าไม่กระทบกัน | ทำให้หน้าหนึ่ง error ทีละแบบ (version, ready, load) หน้านั้นได้ errorCode ที่ถูก หน้าอื่นได้ผลเท่าตอนรันครบ `run.complete: false` exit 2 ไม่มี cookie หรือ storage ข้ามหน้า | ผ่าน |
| CP3 | แม่นทุกหน้า | ทุกหน้า FP = 0, FN = 0, coverage ตรง key 100% ค่า actual ต่างจาก key ≤ 0.01px | ผ่าน |
| CP4 | กลุ่มข้ามหน้าถูก | กลุ่มตรงกับที่คาดจาก `sharedKey` ทุกกลุ่ม รวมผิด = 0 แยกผิด = 0 คู่ที่ค่าเท่ากันแต่คนละ element อยู่คนละกลุ่ม finding id ต่อหน้าเท่าตอนไม่มีกลุ่ม | ผ่าน |
| CP5 | ลำดับหน้าไม่มีผล | รันลำดับปกติและกลับด้าน ได้ findings, coverage และ groups เหมือนกันหลังเรียงตาม id ต่างกันแค่ลำดับ `pages` | ผ่าน |
| CP6 | selector และภาพผ่านทุกหน้า | เกณฑ์ CP5 และ CP6 ของ M2 ผ่านบนทุกหน้า ภาพอยู่ในโฟลเดอร์ของหน้าที่ถูกต้อง | ผ่าน |
| CP7 | รายงาน v3 ตรงกัน | `report.json` ผ่าน schema v3 verifier ยืนยันทุกฟิลด์รวม pages, groups, summary แก้ค่าใน groups หรือ summary แล้ว verifier ต้อง fail รายงานที่ไม่ครบแสดงแถบเตือน | ผ่าน |
| CP8 | รันซ้ำได้ผลเดิม | 3 รอบที่ complete บน site version เดียว: JSON ที่ normalize แล้วเหมือนกันทุกไบต์ pixel diff = 0 ทุกภาพ | ผ่าน |
| CP9 | คนอื่นรันตามได้ | Reviewer clone commit ที่ระบุแล้วได้ finding id, groups และ coverage เดียวกับ Sol log ดิบของ Reviewer อยู่ใน `evidence/m3/CP9/reviewer-clean-clone/` | ปิดแบบมีข้อยกเว้น |

เมื่อแก้โค้ดหลัง CP ใดผ่านแล้ว ต้องรัน test ของ CP ที่ผ่านแล้วซ้ำ รวม test ของ M1 และ M2 ถ้า site version เปลี่ยนระหว่าง M3 ต้องทำ key ใหม่ทุกหน้าและตรวจ CP1–CP8 ซ้ำ

**ความคืบหน้า 14 พ.ย. 2026 (PM ทำแทน Sol):** CP0–CP8 รอ Reviewer ตรวจ บนหน้าจริง 4 หน้า: finding 5 รายการ, FP 0 / FN 0 ทุกหน้า, กลุ่ม 3 กลุ่มตรง key (`#site-search` ข้าม 3 หน้า), ลำดับหน้าไม่มีผล, selector คงที่ 4 รอบโหลด, รันซ้ำ 3 รอบ pixel diff 0 และ JSON เหมือนกันทุกไบต์ version mismatch รายหน้าและ storage ข้ามหน้าพิสูจน์บน fixture เท่านั้น CP9 ยังไม่เริ่ม สถานะต่อ CP อยู่ที่ `evidence/m3/README.md`

**CP9:** clean clone ที่ revision `b7e4adc` ทำซ้ำ CP0–CP8 ได้ผลเหมือนเดิมทุกไบต์ (หลังแก้ line ending ของ evidence JSON) รอ Reviewer ที่เป็นอิสระรันตาม `evidence/m3/CP9/README.md` เก็บ log ดิบ และวัดใน DevTools เองทุกหน้า

## หลักฐานที่ Reviewer ต้องขอดู

ทุกชิ้นอยู่ใน `evidence/m3/<CP>/` สร้างจากคำสั่งที่บันทึกไว้ และสร้างซ้ำได้บนเครื่อง Reviewer Reviewer เปิดไฟล์หลักฐานเอง ไม่ตัดสินจากคำสรุปของคนอื่น

| CP | หลักฐานที่ขอ | Reviewer ตรวจอะไร |
| --- | --- | --- |
| CP0 | log ของ `npm test` บน branch `m3` ก่อนแก้โค้ด, ผล `npm run versions` | test ของ M1 และ M2 ผ่านครบ เวอร์ชันไม่เปลี่ยนโดยไม่มีเหตุผล |
| CP1 | manifest, key ทุกหน้าที่ลงนาม, ภาพ DevTools ที่เจ้าของใช้วัด, ผล validator, ตารางเงื่อนไขชุดหน้า (หน้าไหนตอบเงื่อนไขไหน) | เวลาลงนามอยู่ก่อน log การรันครั้งแรก, ทุกเงื่อนไขใน Tasks ข้อ 2 มีหน้ารองรับ, ตัวตรวจไม่อ่านไฟล์ key |
| CP2 | `report.json` และ `diagnostics.json` ของแต่ละกรณี error, diff ของหน้า ok เทียบกับรอบปกติ, test เรื่อง storage ข้ามหน้า | errorCode ตรงกรณี, หน้า ok ไม่เปลี่ยน, exit 2 และแถบเตือนใน HTML |
| CP3 | output ของ `compare-answer-key.mjs` ต่อหน้าและรวม | เปิด DevTools สุ่มวัดอย่างน้อย 1 จุดผิดและ 1 จุดที่ถูกจากคนละหน้า |
| CP4 | `groups` จาก `report.json`, output สคริปต์เทียบกลุ่ม, test กรณี selector แบบ path ที่ตรงกันโดยบังเอิญ | กลุ่ม shared รวมทุกหน้าที่คาด คู่ค่าเท่ากันต่าง element ไม่ถูกรวม |
| CP5 | `report.json` ของทั้งสองลำดับ และ diff หลังเรียง | diff ว่างนอกจากลำดับ `pages` |
| CP6 | รายการ selector ต่อหน้าหลัง reload 3 ครั้ง, PNG ทุก finding ทุกหน้า | ดูด้วยตาทุกภาพ กรอบอยู่ที่ช่องที่ผิดบนหน้าที่ถูก |
| CP7 | `report.html` + ภาพหน้า HTML รอบ complete และรอบไม่ครบ, output verifier, ผลการแก้ค่า | ส่วนกลุ่มและสรุปใน HTML ตรง JSON, แก้ค่าแล้ว verifier จับได้ |
| CP8 | out dir 3 รอบ, diff JSON ที่ normalize, pixel diff และ sha256 ทุกภาพ, site version ทุกรอบ | diff ว่าง, ทุกรอบ complete, version เดียวกัน |
| CP9 | commit สำหรับ clone, log ดิบของ Reviewer เอง, README ส่วน M3 | Reviewer ได้ finding id, groups และ coverage เดียวกับ Sol, log ดิบอยู่ใน commit ไม่ใช่แค่ใบสรุป |

## ความเสี่ยง คำถามเปิด และ Definition of Done

M3 จบเมื่อ CP0–CP9 สถานะ “ผ่าน” ครบ 10 ข้อ Reviewer ลงนามจากการเปิดหลักฐานเองพร้อม log ดิบ และบันทึก commit, site version และรายชื่อหน้าที่ใช้ตัดสินไว้ใน doc นี้ tolerance ใช้ 0px ตามที่ปิด M2

**ปิดแล้ว 14 พ.ย. 2026 แบบมีข้อยกเว้น** — เจ้าของโปรเจกต์ตัดสินปิด M3 ที่ revision `b7e4adcd9ee8d062ca01b1e6b6e55c1df980fd5e` บน branch `m3` ครอบคลุมเฉพาะ staging 4 หน้าที่ `workshop-m3-local-v1` CP0–CP8 ผ่านตามเกณฑ์ ส่วน CP9 ไม่มี Reviewer อิสระ: การรัน clean clone ทั้งสองรอบทำโดย Claude และ key ก็ลงนามโดย Claude แทน admin หลักฐานทั้งสองรอบทำซ้ำผล CP0–CP8 ได้เหมือนเดิมทุกไบต์ รายละเอียดและสิ่งที่ยังไม่ได้ตรวจอยู่ที่ `evidence/m3/CP9/closure-exception.md` (commit `8f3f331`) ถ้ามีการ review อิสระภายหลังแล้วพบปัญหา ต้องเปิด M3 ใหม่

**ความเสี่ยงและทางกัน**

- **รวมกลุ่มผิด** — สองหน้าอาจมี `#email` คนละฟอร์มที่ผิดค่าเดียวกัน `landmark` ใน group key แยกกรณีนี้ได้เมื่อ form มี id ต่างกันหรืออยู่คนละ landmark ถ้ายังเจอ element คนละตัวที่ค่าทั้งสี่ตรงกัน ให้รายงานเป็น CP4 ไม่ผ่าน ห้ามแก้ key ให้ตรงกับผล
- **แยกกลุ่มผิด** — element ที่ใช้ร่วมแต่ได้ selector แบบ path จะไม่ถูกรวม validator จึงต้องบังคับให้ `sharedKey` อยู่บน element ที่มี attribute เชิงความหมายเท่านั้น
- **หน้าไม่ครบทำให้สรุปผิด** — รอบที่ `run.complete: false` ห้ามใช้ตัดสิน CP3–CP8 และ HTML ต้องเตือนทุกหน้ารายงาน
- **Site version เปลี่ยนกลางทาง** — ตรึง version ตลอด M3 หน้าที่ไม่ตรงเป็น `version_mismatch` ไม่ใช่ผลบางส่วนที่ดูเหมือนปกติ
- **เวลารันเพิ่มตามจำนวนหน้า** — บันทึกเวลาต่อหน้าใน `diagnostics.json` เพื่อใช้ตัดสินเรื่องรันพร้อมกันใน milestone ถัดไป ไม่ใช่เกณฑ์ผ่านของ M3
- **staging M3 ต้องเปิดอยู่** — staging M3 รันที่ port 4176 ต้องเปิดตลอดการตรวจ และยืนยันว่า Sol กับ Reviewer เข้าถึง loopback ได้ก่อนเริ่ม CP1

**คำถามเปิด (ตอบก่อนเริ่ม CP1)**

- [x] ใครเป็นเจ้าของที่วัดและลงนาม key ทั้ง 4 หน้า (ใน M2 คือ admin) ชุดหน้าเตรียมไว้แล้วในส่วน Tasks
- [x] “กลุ่มข้ามหน้า” หมายถึง element เดียวกันที่ใช้ร่วม (เช่นใน header) หรือจุดผิดที่ selector และค่าเหมือนกันไม่ว่าอยู่ที่ไหน brief นี้เขียนตามความหมายแรก
- [x] จะให้ staging โหลด web font จริงแบบ self-host แทน system font หรือไม่ (ค้างจาก M2)
- [x] ทุกหน้ามี `app-version` เดียวกัน

ตอบแล้ว: **admin** เป็นเจ้าของที่วัดและลงนาม answer key ทั้ง 4 หน้า (`labeledBy: "admin"`) ต้องลงนามก่อนตัวตรวจรันกับหน้าใด ๆ และทั้ง 4 หน้าใช้ `app-version` = `workshop-m3-local-v1`

เปลี่ยนแปลง 14 พ.ย. 2026: เจ้าของโปรเจกต์สั่งให้ Claude วัดและลงนาม key แทน admin (`labeledBy` บันทึกตามจริง, `signedAt` = `2026-11-14T18:22:27+07:00` ก่อนการรันตัวตรวจครั้งแรก) ความเป็นอิสระลดลง: ผู้วัดคือผู้ที่ seed จุดผิดและเขียนตัวตรวจเอง จึงวัดด้วย Chrome DevTools Protocol box model ซึ่งเป็นคนละทางกับที่ตัวตรวจใช้ Reviewer ควรสุ่มวัดใน DevTools เองอย่างน้อย 1 จุดผิดและ 1 จุดที่ถูกต่อหน้าตาม CP3

ตอบแล้ว: กลุ่มข้ามหน้าหมายถึง element เดียวกันที่ใช้ร่วมหลายหน้า สัญญาข้อ 4 เพิ่ม `landmark` เข้า group key ตามความหมายนี้แล้ว

ตอบแล้ว: M3 ใช้ system font เหมือน M2 ผลของ M3 จึงยังไม่ยืนยันหน้าที่โหลด web font จริง ให้บันทึกไว้เป็นข้อจำกัดที่รู้ใน README ส่วน M3
