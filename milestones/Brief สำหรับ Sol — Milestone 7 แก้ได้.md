# Brief สำหรับ Sol — Milestone 7: แก้ได้

21 พ.ย. 2026 · ร่างโดย Claude ตาม [แผน M6–M10](แผน%20—%20ตรวจและแก้ได้ทุกส่วนของเว็บ%20(M6–M10).md) และค่าเริ่มต้นของคำถามเปิด

## Goal

M7 ต้องพิสูจน์ว่าทุก cause ที่ M6 หาเจอมีวิธีแก้ที่ลองแล้วว่าใช้ได้จริง และเขียนลงไฟล์ต้นฉบับได้อย่างปลอดภัยเมื่อผู้ใช้สั่ง

ผลลัพธ์ที่ต้องได้เมื่อจบ M7:

- **วิธีแก้ทุก cause:**
  - cause ทุกตัวในรายงาน v6 มีวิธีแก้อย่างน้อย 1 ทาง
  - แต่ละทางระบุไฟล์ บรรทัด ข้อความเดิม ข้อความใหม่ และ unified diff
  - cause ที่แก้แบบปลอดภัยไม่ได้ ต้องบอกเหตุผล
- **ลองในเบราว์เซอร์ก่อนเสนอ:**
  - ทุกทางต้องถูกลองทุกหน้า × ทุก viewport ที่โหลดไฟล์นั้น
  - ทางที่แนะนำต้องให้ finding ของ cause หายครบ ไม่มี finding ใหม่ และ check อื่นทุกตัวได้ค่าเท่าเดิม
  - ทางที่มีผลข้างเคียงต้องรายงานว่ากระทบอะไร
- **แก้ครบแล้วตรวจใหม่สะอาด:** นำทางที่แนะนำทุกทางไปใช้กับสำเนา staging แล้วตรวจด้วย M6 ซ้ำ finding ต้องเหลือเฉพาะของ cause ที่ไม่มีทางปลอดภัย (บน staging M7 คือ toolbar-padding 2 จุดต่อ viewport) และ check ที่เคยผ่านต้องได้ค่าเดิม
- **เขียนไฟล์อย่างปลอดภัย:** `--apply` เขียนได้เฉพาะในขอบเขตต่อไปนี้
  - เฉพาะไฟล์ภายใน `site.sourceRoot`
  - เฉพาะเมื่อ sha256 ของไฟล์ในเครื่องเท่ากับไฟล์ที่ลองแก้
  - เฉพาะเมื่อผู้ใช้สั่งชัดเจน
  - ไม่ commit แทนผู้ใช้
- **CSS ที่ผ่าน build:** ถ้า stylesheet มี source map ตำแหน่งที่ต้องแก้ชี้ไปที่ไฟล์ต้นฉบับ (เช่น .scss) ไม่ใช่ CSS ที่ build แล้ว
- **หน้า Run:**
  - แสดงวิธีแก้ ผลการลอง และ diff ของแต่ละ finding
  - ปุ่ม "เขียนลงไฟล์" ต้องให้ผู้ใช้ยืนยันก่อน
- **M1–M6 ไม่ถดถอย:** รายงาน v3–v6 เหมือนเดิมทุกไบต์ `fixes.json` เป็นไฟล์แยก ไม่แก้ report.json

## Scope

**In scope**

- `--fix` ต่อท้ายการตรวจ v6: หลังเขียน report.json แล้ว สร้าง `fixes.json` และ `fixes/<causeId>-<n>.patch`
- วิธีแก้ต่อ kind ตามสัญญาข้อ 2 พร้อมเลือกใช้ token ก่อนตัวเลข
- การลองแบบไม่โหลดหน้าใหม่: เปลี่ยนข้อความ stylesheet ผ่าน CDP (`CSS.setStyleSheetText`) หรือแก้ attribute `style` แล้ววัดทุก check ใหม่ด้วยโค้ดวัดเดียวกับ M6
- `--apply`: config รับ `site.sourceRoot` และตัวเลือก `--only <causeId,...>`
- source map v3 (ถอด VLQ เอง) สำหรับหาไฟล์และบรรทัดต้นฉบับ
- progress events `fix-start`, `fix`, `fix-end`
- หน้า Run: ส่วน "วิธีแก้" ใน detail, สรุปจำนวนที่แก้ได้, การ apply ผ่าน server
- staging M7 คือสำเนา staging M6 ที่เพิ่มกรณีตามตาราง

**Out of scope**

- การ build ใหม่หลัง apply (ผู้ใช้ build เอง)
- การแก้ markup หรือ class (Tailwind, CSS-in-JS)
- การ commit
- การแก้ warning ความสม่ำเสมอ: เสนอเป็นข้อมูลเท่านั้น
- สี สถานะ ความสัมพันธ์ (M8, M9)

## สัญญา

**1. fixes.json**

- **ฟิลด์ระดับบน:**
  - `schemaVersion: "1"`
  - `report`: `run.id` และ sha256 ของ report.json ที่ใช้
  - `catalog`: path และ sha256
  - `site`
  - `files`: ทุกไฟล์ที่ถูกแก้ พร้อม sha256 ของข้อความที่ใช้ลอง และ `source` ถ้ามี source map
  - `causes[]`
  - `summary`: `causes`, `fixable`, `recommended`, `withSideEffects`, `unfixable`
- **cause หนึ่งตัวมี:**
  - `causeId`, `kind`, `longhands` และ `occurrences` (จำนวน)
  - `candidates[]` เรียงตามลำดับที่แนะนำ
  - `recommended`: id ของ candidate หรือ null
  - `reason` เมื่อไม่มีทางที่ผ่าน
- **candidate หนึ่งตัวมี:**
  - `id` (`<causeId>-<n>`) และ `strategy`
  - `description` (ภาษาไทย)
  - `edits[]`: url, file (ต้นฉบับ ถ้ามี), line, column, before, after
  - `patch`: path ของไฟล์ .patch
  - `trial`
- **trial หนึ่งครั้งมี:**
  - `pairs`: จำนวนหน้า × viewport ที่ลอง
  - `fixed` และ `of`: จำนวน occurrence ที่หาย
  - `newFindings[]`: check ที่เคยผ่านแล้วกลายเป็นผิด
  - `changed[]`: check อื่นที่ค่าเปลี่ยน แม้ยังผ่าน
  - `passed`: true เมื่อ fixed = of, newFindings ว่าง และ changed ว่าง

**2. วิธีแก้ต่อ kind** (สร้างทุกทางที่ใช้ได้ แล้วลองทุกทาง)

| kind | ทางที่สร้าง | หมายเหตุ |
| --- | --- | --- |
| declared และ inline-style (longhand เดียว) | `value`: เปลี่ยนค่าเป็นค่าตามกฎ ถ้ามี custom property บน `:root` ที่ resolve เท่ากับค่าตามกฎ ใช้ `var(--x)` ก่อน แล้วใช้ตัวเลขเป็นทางถัดไป | inline แก้ใน attribute style ของไฟล์ HTML |
| declared (shorthand หรือ logical) | `value`: เขียน shorthand ใหม่ เปลี่ยนเฉพาะส่วนของ longhand ที่ผิด ให้เบราว์เซอร์ serialize | `padding: 0 10px` → `padding: 0px 12px` |
| declared ผ่าน var() | `usage`: เปลี่ยนไปใช้ token ที่มีค่าตามกฎ<br>`token`: แก้ค่าของ token ตัวเดิม | ทาง token ต้องลองทุกที่ที่ใช้ token นั้น |
| inherited | `ancestor`: แก้ค่าที่ ancestor<br>`component`: เพิ่ม declaration ในกฎของ component | |
| min-max | `constraint`: ตั้ง constraint เป็นค่าตามกฎ<br>`remove`: ลบ constraint | |
| content-derived | `explicit`: แทน `height: auto` ด้วยค่าตามกฎ (หรือ token) | |
| user-agent | `component`: เพิ่ม declaration ใน rule ของ component | ใช้ rule ที่ match element นั้น เป็น compound selector เดียว ไม่มี combinator และอยู่ในไฟล์เดียวกับกฎอื่นของ component |

ลำดับที่แนะนำ:

1. ทางที่ trial ผ่าน
2. ทางที่ใช้ token
3. ทางที่แก้น้อยบรรทัดกว่า

**3. การลอง**

- **ขั้นตอน:** เปิดแต่ละคู่หน้า × viewport ครั้งเดียว แล้วอ่านค่าของทุก check ในรายงานด้วยวิธีวัดของ M6 จากนั้นทำทีละทาง:
  1. แก้ไฟล์ผ่าน CDP
  2. อ่านค่าใหม่
  3. คืนข้อความเดิม
  4. ตรวจว่าค่ากลับมาเท่าเดิม
- **ข้อจำกัด:** ห้ามแก้ไฟล์บนดิสก์ระหว่างลอง

**4. Apply**

- **config:** `site.sourceRoot` เป็นแผนที่ path ในเว็บ → โฟลเดอร์ในเครื่อง เช่น `{ "/": "../staging/workshop-m7" }`
- **ลำดับการตรวจก่อนเขียน:**
  1. ไฟล์ปลายทางต้องอยู่ใต้ sourceRoot หลัง resolve แล้ว ห้ามมี `..` หลุดออกไป
  2. sha256 ของไฟล์ในเครื่องต้องเท่ากับ `files[].sha256`
  3. ข้อความ `before` ต้องอยู่ที่บรรทัดและคอลัมน์ที่ระบุ
- **การเขียน:** เขียนทั้งชุดหรือไม่เขียนเลย แล้วพิมพ์รายการไฟล์ที่แก้
- **ข้อผิดพลาด:** แต่ละข้อมีข้อความและ exit 2

**5. Source map**

- **การหา map:** stylesheet ที่มี `/*# sourceMappingURL=... */` ให้โหลด map
- **การแปลงตำแหน่ง:** ถอด mappings แล้วแปลงบรรทัดและคอลัมน์ของ anchor เป็นไฟล์ต้นฉบับ
- **ใช้ได้เมื่อ:** ข้อความ declaration (หรือค่า) อยู่ที่ตำแหน่งนั้นในต้นฉบับ
  - ถ้าใช้ได้ edit จะชี้ไปที่ต้นฉบับ
  - ถ้าใช้ไม่ได้ edit จะชี้ไปที่ CSS พร้อม `note`

## ชุดกรณีบน staging M7

- **ที่ตั้ง:** `staging/workshop-m7/` บน port 4182
- **ฐาน:** 13 cause ของ M6 ทั้งหมด
- **กรณีที่เพิ่ม:**

| กรณี | สิ่งที่พิสูจน์ |
| --- | --- |
| token ที่ใช้ร่วม: `--radius-sm` ใช้ทั้งใน `.select` (ผิด) และ `.badge` (ตั้งใจ 4 px) | ทาง token มีผลข้างเคียงกับ badge จึงต้องแนะนำทาง usage |
| ปุ่ม regular `#tb-export` ใน `.toolbar` กว้าง 132.125 px ใช้ `padding: 0 14px` ที่แก้เป็น 16 แล้ว `#tb-switch` ถูกบีบจาก 44 เหลือ 40 px | trial ต้องจับ check ที่ผิดเพิ่ม และ cause นี้ต้องไม่มีทางที่แนะนำ |
| stylesheet `legacy.css` ที่ build จาก `legacy.scss` พร้อม `legacy.css.map` | edit ชี้ไปที่ .scss บรรทัดที่ถูก |
| ไฟล์ในเครื่องต่างจากที่ server ส่ง (fixture) | apply ถูกปฏิเสธ |

## Checkpoints

| CP | ต้องพิสูจน์ | เกณฑ์ผ่าน |
| --- | --- | --- |
| CP0 | ฐานไม่ถดถอย | test เดิมผ่าน report v3–v6 เหมือนหลักฐานเดิม |
| CP1 | staging และ key | key ของ M7 (ทำโดย agent อิสระ) บอกต่อ causeKey ว่าไฟล์และบรรทัดที่ควรแก้คืออะไร และค่าที่ยอมรับได้ |
| CP2 | วิธีแก้ครบ | ทุก cause มี candidate ทุก candidate มี diff ที่ apply กลับได้ตรงข้อความ |
| CP3 | ลองถูก | ทาง recommended ผ่านทุกตัว และกรณีผลข้างเคียงถูกจับ (token ร่วม, toolbar) |
| CP4 | ตรงกับ key | ไฟล์และบรรทัดของทาง recommended ตรง key ทุก causeKey |
| CP5 | แก้ครบแล้วสะอาด | apply ทุกทาง recommended บนสำเนา staging แล้วตรวจ M6 ซ้ำ เหลือเฉพาะ finding ของ cause ที่ไม่มีทางแนะนำ และ check ที่เคยผ่านได้ค่าเดิม (บนสำเนา staging M6 ต้องเหลือ 0) |
| CP6 | source map | edit ของ legacy ชี้ .scss ถูกบรรทัด และ apply บน .scss แล้ว build ใหม่ (สคริปต์ build ใน staging) ได้ผลเดียวกัน |
| CP7 | apply ปลอดภัย และหน้า Run | apply ถูกปฏิเสธเมื่อ sha ไม่ตรง ไฟล์อยู่นอก sourceRoot หรือ before ไม่ตรง หน้า Run แสดงวิธีแก้และ apply หลังยืนยัน |
| CP8 | รันซ้ำได้ผลเดิม | fixes.json สามรอบเหมือนกันหลัง normalize |
| CP9 | Reviewer รันตามได้ | runner จาก clone ใหม่ผ่านทุกขั้น |

## ความเสี่ยงและคำถามเปิด

- **การลองผ่าน CDP ไม่เหมือนการโหลดไฟล์ใหม่ 100%:** เช่น `@import` และลำดับ sheet ทางกันคือ CP5 apply จริงบนสำเนาแล้วตรวจใหม่ทั้งหมด
- **shorthand serialize เปลี่ยนรูป:** `0` อาจกลายเป็น `0px` ซึ่งยอมรับได้ เพราะค่าเท่ากัน
- **token ที่ค่าเท่ากันหลายตัว:** เลือกตัวที่ชื่อสื่อ component เดียวกัน ถ้าไม่มีให้เลือกตัวแรกตามลำดับใน `:root`
- **คำถามเปิด:** ตอบด้วยค่าเริ่มต้นแล้ว คือเขียนไฟล์เมื่อสั่ง `--apply` หรือกดยืนยันในหน้า Run และใช้ Sass ผ่าน source map

## บันทึกหลัง CP1 (21 พ.ย.)

key ของ M7 ลงนามโดย agent อิสระเมื่อ 2026-11-21T15:02:30+07:00 ที่ staging `d7cb112`

- **finding:** 97 จุด (33 / 32 / 32) จาก 15 cause ในนั้นแก้ได้ 14 cause ส่วน toolbar-padding แก้แบบปลอดภัยไม่ได้
- **legacy-sass:** แก้ที่ `legacy.scss:17` ข้อความเดิมตรงนั้นคือ `font-size: $note-text` ไม่ใช่ค่าใน CSS ดังนั้น fixer ต้องเขียนข้อความใหม่จาก declaration ที่ตำแหน่งต้นฉบับ ไม่ใช่ปฏิเสธ (สัญญาข้อ 5)
- **textarea-ua-radius:** key ใช้บรรทัดแรกของ rule `.textarea` (ds.css:111) ตัวเทียบจึงยอมรับการเพิ่ม declaration ก่อน `}` ของ rule เดียวกัน

## ผล replay ฉบับสุดท้าย (22 พ.ย. 2026)

Revision ที่ตรวจจาก clone ใหม่แล้วคือ `652ce89696f055148c07e079aea6efc811a3d73f` หลังแก้ข้อค้นพบจาก Reviewer 1 รวมรูปแบบ patch ของ Sass ผ่านครบ 25 ขั้น, tests 141/141, apply M7 เหลือ6 findings และ M6 เหลือ0, รายงาน M6 byte diff0 และหน้า Run ผ่าน คำสั่งคือ `node evidence/m7/CP9/run-review.mjs 652ce89696f055148c07e079aea6efc811a3d73f` หลักฐานดิบอยู่ที่ `evidence/m7/CP9/codex-final-2026-11-22/` ใน branchm7 ยังไม่มีการ push หรือ mergeเข้าmain
