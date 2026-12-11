# Brief สำหรับ Sol — Milestone 6: ตรวจทุก component และ property

21 พ.ย. 2026 · ร่างโดย Claude ตาม [แผน M6–M10](แผน%20—%20ตรวจและแก้ได้ทุกส่วนของเว็บ%20(M6–M10).md) และค่าเริ่มต้นของคำถามเปิดที่เจ้าของโปรเจกต์เลือก

## Goal

M6 ต้องพิสูจน์ว่าตัวตรวจไม่ได้ทำได้แค่ "Input regular สูง 40 px" แต่ตรวจ component หลักของฟอร์มและปุ่มได้ด้วยกฎค่าเดียวต่อ element (ขนาด padding เส้นขอบ มุม และตัวอักษร) และชี้ต้นเหตุ CSS ได้ทุก property รวมถึงกรณีที่ M4 และ M5 ยังทำไม่ได้: shorthand, ค่าที่สืบทอดจาก parent, ค่าสัมพัทธ์ (rem), logical property และค่า default ของ browser

ผลลัพธ์ที่ต้องได้เมื่อจบ M6:

- **หลาย component:** Button, Input, Select, Textarea, Checkbox, Radio, Switch และ Link ทุก size ที่ catalog กำหนด
- **หลาย property:** height, width, padding ซ้ายขวาบนล่าง, ความหนาและแบบของเส้นขอบ 4 ด้าน, มุม 4 มุม, font-size, line-height และ font-weight
- **ทุก element ที่เป็นตัวควบคุมมีที่ลง:** matched (มี marker), inferred (เดาจาก tag และ role), excluded, unclassified หรือ not\_rendered ไม่มีตัวไหนถูกนับเป็น pass โดยไม่ได้ตรวจ
- **ต้นเหตุครบทุก property:** FP 0 / FN 0 ต่อ viewport และ rootCause ตรง key ทุก finding
- **กฎมาจาก catalog ที่ยืนยันแล้ว:** ตัวตรวจไม่ใช้ catalog ที่ยังเป็นร่าง
- **โหมดความสม่ำเสมอ:** property ที่ไม่มีกฎ รายงานตัวที่ต่างจากส่วนใหญ่เป็น warning ไม่ใช่ fail
- **หน้า Run แสดงได้ทุก property:** คำอธิบายตาม property และ overlay ของ padding และเส้นขอบ
- **M1–M5 ไม่ถดถอย:** config v1–v5 ได้รายงานเดิมทุกไบต์หลัง normalize และ `--progress` ของ v5 ยังเหมือนเดิม

ความคืบหน้าวัดจาก Checkpoint CP0–CP9 เท่านั้น

## Scope

**In scope**

- **config v6:** อ้าง catalog กฎจากไฟล์ พร้อม sha256 ส่วน site, viewports, selectors, ready และ pages เหมือน v5
- **catalog กฎ:** `rules/<system>.json` ต่อ component × size × property และเครื่องมือร่าง catalog จาก CSS custom properties ของหน้า
- **การจัดประเภท:** marker ก่อน แล้วเดาจาก tag และ role
- **การวัด:** ทุก longhand ในชุด property ของ M6
- **ต้นเหตุ:** ทุก kind ในสัญญาข้อ 5
- **รายงาน v6:** JSON และ HTML พร้อม verifier
- **progress events และหน้า Run:** ใช้กับ v6 ได้
- **staging M6 ชุดใหม่** บน port 4180 (ไม่แก้ staging M2–M5) และ answer key ต่อหน้าต่อ viewport
- **runner สำหรับ Reviewer:** แบบ CP9 ของ M5

**Out of scope (milestone ถัดไป)**

- การแก้และ patch (M7)
- สี, contrast, hover, focus และ disabled (M8)
- การจัดแนว ระยะห่างระหว่าง element, touch target และข้อความล้น (M9)
- element ทั่วไปที่ไม่ใช่ตัวควบคุม (ข้อความ หัวข้อ รูป กล่อง) และกฎ scale (M10)
- variant ที่มีผลกับกฎ: M6 บันทึก `data-variant` ไว้ แต่กฎของ M6 ขึ้นกับ size อย่างเดียว variant จะเริ่มมีผลเมื่อมีกฎสีใน M8
- width ที่ขึ้นกับเนื้อหา (ปุ่มกว้างตามข้อความ): ตรวจ width เฉพาะ component ที่ catalog กำหนดเป็นค่าตายตัว (Checkbox, Radio, Switch)
- iframe และ shadow root ยังเป็น not scanned ตาม M2
- CSS ที่ผ่าน build และ source map

## สัญญาที่เพิ่มจาก M5

สัญญาของ M3–M5 (manifest, สถานะต่อหน้าต่อ viewport, exit code, root cause, cause ข้าม viewport) ใช้ต่อทั้งหมด

**1. Catalog กฎ**

- **ไฟล์:** `rules/<system>.json` มี `schemaVersion: "1"`, `system`, `status` (`draft` หรือ `confirmed`), `confirmedBy`, `confirmedAt` และ `components`
- **component:** แต่ละตัวมี
  - `marker`: ค่า `data-ds` ที่ใช้ระบุ component นี้
  - `sizes`: รายชื่อ size
  - `inferDefaultSize`: size ที่ใช้เมื่อเดาประเภทจาก tag และ role
  - `rules[]`
- **กฎ:** แต่ละกฎมี
  - `properties[]`: longhand หนึ่งตัวขึ้นไป
  - `value` หรือ `values` (ค่าต่อ size)
  - `unit`: `px`, `number` หรือ `keyword`
  - `tolerance`
- **id ของกฎ:** กฎหนึ่งข้อแตกออกเป็นหนึ่ง check ต่อ longhand id คือ `<component>.<size>.<longhand>` ตัวพิมพ์เล็ก เช่น `button.sm.padding-left`
- **catalog ร่าง:** ตัวตรวจปฏิเสธ catalog ที่ `status` เป็น `draft` ด้วย config error เพราะกฎต้องได้รับการยืนยันก่อนใช้ตัดสินว่า "ผิด" `scripts/draft-catalog.mjs` อ่าน custom properties บน `:root` และค่า computed ของ element ที่มี marker แล้วเขียน catalog ร่างให้คนยืนยัน
- **ชื่อ property ที่ไม่รู้จัก:** ถ้ากฎใช้ longhand ที่ไม่อยู่ในชุดของ M6 ให้เป็น config error

**2. Config v6**

- `schemaVersion: "6"` คือ config v5 ที่ใช้ `catalog: { path, sha256 }` แทน `components`
- ฟิลด์ใหม่:
  - `classify.markerAttribute` (ค่าเริ่มต้น `data-ds`), `classify.sizeAttribute` (`data-size`), `classify.variantAttribute` (`data-variant`)
  - `classify.infer`: ค่าเริ่มต้น true
  - `exclude[]`: selector และเหตุผล
  - `consistency`: `{ enabled, minElements, minShare }` ค่าเริ่มต้น true, 3 และ 0.67
- ถ้า sha256 ของ catalog ไม่ตรงกับที่ config ระบุ ให้เป็น config error
- config v1–v5 ไม่เปลี่ยน ยังได้รายงานรุ่นเดิม

**3. การจัดประเภท (ทุกคู่หน้า × viewport)**

- **ตัวที่ถูกสแกน (candidate):** `button`, `input:not([type=hidden i])`, `select`, `textarea`, `a[href]`, `progress`, `meter`, `[contenteditable]`, role `button` / `link` / `switch` / `checkbox` / `radio` / `textbox` / `combobox` / `searchbox` และทุก element ที่มี marker attribute
- **ลำดับการจัด** หยุดที่ข้อแรกที่เข้า:
  1. **excluded:** ตรง selector ใน `exclude` พร้อมเหตุผล
  2. **matched:** มี marker ที่ catalog รู้จัก
     - size มาจาก size attribute
     - marker หรือ size ที่ catalog ไม่รู้จักเป็น `unclassified` เหตุผล `unknown_marker` หรือ `unknown_size`
  3. **inferred:** ไม่มี marker แต่เดาได้จากตาราง
     - `button`, `input[type=submit|button|reset]` และ role button → Button
     - input ชนิด text, email, tel, url, search, password หรือ number → Input
     - select → Select
     - textarea → Textarea
     - checkbox หรือ role checkbox → Checkbox
     - radio หรือ role radio → Radio
     - role switch → Switch
     - `a[href]` หรือ role link → Link
     - size ใช้ `inferDefaultSize` และบันทึก `inferredBy` เช่น `tag:button`
  4. **unclassified:** ที่เหลือทั้งหมด เหตุผล `no_component` เช่น input ชนิด range หรือ file, `progress`, `meter` และ `contenteditable` ที่ไม่มี marker
- **not\_rendered:** element ที่ไม่ใช่ excluded แต่ไม่แสดงที่ viewport นั้น ได้ `not_rendered` ตาม M5 ไม่มี check
- **coverage:** นับ `matched`, `inferred`, `excluded`, `unclassified`, `not_rendered` และ `notScanned` ต่อคู่

**4. การวัด**

- **height และ width:** กล่อง border box จาก `getBoundingClientRect` เหมือน M1
- **property อื่น:** ค่า computed ของ longhand
  - `px`: ต้องเป็นตัวเลข px ตัวเดียว
  - `number`: font-weight
  - `keyword`: border-style
  - ค่าที่แปลงตามหน่วยของกฎไม่ได้ เช่น `line-height: normal` หรือมุมแบบวงรี `8px 4px` เป็น fail ที่มี `actual.value` เป็นข้อความเดิม และไม่มี delta
- **ค่าเผื่อ:** เทียบด้วย `tolerance` ของกฎ
- **finding id:** สูตรเดิมของ M1–M5 (`[rule.id, url, selector, viewport]`) ใช้ rule id ใหม่ที่มี longhand จุดผิดคนละ property บน element เดียวกันจึงได้คนละ id

**5. ต้นเหตุ (rootCause)**

- **kind เดิม:** declared, inline-style, min-max และ content-derived ใช้กับ height และ width เหมือน M4
- **shorthand:**
  - ถ้า declaration ที่ชนะเป็น shorthand (`padding`, `border`, `border-width`, `border-top`, `border-radius`, `font` …) anchor ชี้ไปที่ shorthand นั้น
    - `anchor.property` คือชื่อตามที่เขียน
    - `anchor.longhand` คือ longhand ที่ตรวจ
    - `anchor.longhandValue` คือค่าที่ shorthand ให้กับ longhand นั้น จาก `longhandProperties` ของ CDP
  - ตอนนี้ `properties()` ใน `src/root-cause.ts` ทิ้ง longhand ที่ไม่มี range จึงต้องแก้ให้ cascade ของ longhand นับ shorthand ด้วย
- **logical property:** `padding-inline`, `padding-inline-start` และ `border-inline-width` แปลงเป็นด้านจริงตาม `direction` และ `writing-mode` ที่ computed ได้
  - cascade ของ physical longhand ต้องรวม logical declaration ที่แปลงแล้ว
  - writing mode ที่ไม่ใช่ `horizontal-tb` เป็น unattributed เหตุผล `logical_unmapped`
- **inherited:** property ที่สืบทอดได้ (font-size, line-height, font-weight) และไม่มี declaration บน element เอง
  - ไล่ `matched.inherited` ไปหา ancestor ตัวแรกที่มี declaration ที่ชนะ
  - anchor คือ declaration นั้น พร้อม `inheritedFrom` (selector ของ ancestor) และ `depth`
- **ค่าสัมพัทธ์:** declaration ที่เป็น em, rem หรือ % เก็บ `relative: { value, basis, basisPx }` เช่น `0.8125rem`, root font-size, 16
- **user-agent:** ไม่มี author declaration ทั้งบน element และ (ถ้าสืบทอดได้) บน ancestor
  - kind `user-agent` ไม่มีไฟล์และบรรทัด
  - เก็บ `tag`, `type` และ `uaValue`
- **cause id**
  - ใช้สูตร M4 (`[kind, url, line, column, property]`) โดย property คือชื่อตามที่เขียน shorthand เดียวที่ทำให้ผิด 4 ด้านจึงเป็น cause เดียว
  - user-agent ใช้ `[kind, tag, type, family]` โดย family คือกลุ่ม shorthand ของ longhand เช่น 4 มุมเป็น `border-radius`
- **reason ใหม่ของ unattributed:** `logical_unmapped`, `ua_mismatch` (ค่าไม่เท่ากับ element เดียวกันในหน้าเปล่า) และ `shorthand_mismatch` (ค่าที่ shorthand ให้ไม่ตรงกับค่าที่วัดได้)

**6. โหมดความสม่ำเสมอ**

- **property ที่ใช้:** เฉพาะ property ในชุด M6 ที่ catalog ไม่มีกฎสำหรับ component และ size นั้น ไม่ใช้กับ height และ width เพราะขึ้นกับเนื้อหา
- **กลุ่ม:** component × size × property × viewport รวมทุกหน้า (variant ไม่แยกกลุ่ม)
- **เกณฑ์:** ถ้ากลุ่มมีอย่างน้อย `minElements` ตัว และค่าที่พบมากที่สุดครอบคลุมอย่างน้อย `minShare` ของกลุ่ม ตัวที่ต่างได้ warning
  - warning มี `expected.source: "consistency"`, ค่าส่วนใหญ่ จำนวนในกลุ่ม และ rootCause
- **ผลต่อการนับ:** warning ไม่นับเป็น finding ไม่อยู่ใน groups หรือ causes และไม่เปลี่ยน exit code

**7. Answer key ต่อหน้า**

- **ที่อยู่:** `answer-keys/m6/<pageId>.json` แบ่งตาม viewportId
- **แต่ละ element มี:** key, locator, bucket, component, size และ `inferredBy` (ถ้ามี)
- **findings ที่คาด:** property, actual, causeKey, rootCause (kind, url, line, selector, property, longhand, declaration, media, inheritedFrom) และ `afterRemoval` ซึ่งเป็นค่าที่ควรได้เมื่อลบ anchor
- **warnings ที่คาด:** ระบุแยกจาก findings
- **ข้อมูลที่ตรึง:** sha256 ของ catalog และทุก stylesheet
- **การใช้:** ตัวตรวจห้ามอ่าน key

**8. รายงาน v6**

- **report.json**
  - `schemaVersion: "6"` และ `catalog: { path, sha256, system }`
  - แต่ละ run มี checks (เพิ่ม component, variant, size, classification, inferredBy และ property), findings, warnings และ coverage
  - summary มียอดรวม, `byViewport`, `byComponent`, `byProperty` และ `warnings`
- **report.html:** เรียงตามนี้
  1. ภาพรวม
  2. ตาราง element × viewport แยกตาม component โดยแต่ละช่องบอก pass, รายการ property ที่ผิดพร้อมค่า, not\_rendered, excluded หรือ unclassified
  3. causes
  4. กลุ่ม
  5. warnings
  6. รายละเอียดต่อหน้าต่อ viewport
- **การเทียบผลรันซ้ำ:** ฟิลด์ที่ตัดออกยังเป็น 3 ฟิลด์เดิม

**9. Progress events และหน้า Run**

- **event `measure`:** เพิ่ม `component`, `size`, `classification`, `property` และ `unit` และมี event `warning` ใหม่ ลำดับ seq และ event ของ v5 ไม่เปลี่ยน
- **หน้า Run**
  - ข้อความตาม property เช่น "padding ซ้าย · วัดได้ 10 px · เกณฑ์ 12 px · ต่ำกว่า 2 px" และ "มุมซ้ายบน · วัดได้ 0 px · เกณฑ์ 8 px"
  - overlay ของ padding และเส้นขอบแบบ box model
  - ตัวกรองตาม component และ property
  - ตารางคู่แสดง component
  - ส่วน scope แสดง catalog และจำนวนกฎ
  - ฟอร์มรับ config v6 จากตัวอย่าง staging M6
- **การเทียบข้าม viewport:** ใช้ได้กับทุก property ที่เป็น px

## Tasks

ทำตามลำดับ และแต่ละงานผูกกับ CP ที่ปิดมัน

1. **ฐาน (CP0)**
   - branch `m6` แตกจาก commit ของหน้า Run บน branch `ui`
   - test เดิมต้องผ่านทั้งหมดก่อนแก้โค้ด
   - รายงานต้องเหมือนเดิมทุกไบต์หลัง normalize:
     - config M3 ได้ report v3 เหมือน `evidence/m3/CP2`
     - config M4 ได้ report v4 เหมือน `evidence/m4/CP7/report.json`
     - config M5 ได้ report v5 เหมือน `evidence/m5/CP7/report.json`
2. **Staging M6, catalog และ key (CP1)**
   - สร้าง `staging/workshop-m6/` ตามตารางกรณีด้านล่าง
   - ร่าง catalog ด้วย `draft-catalog.mjs` แล้วยืนยันเป็น `rules/ws6.json`
   - ตรึง site version ก่อนทำ key
   - key ทำโดย agent ที่ไม่ได้เขียนตัวตรวจ วัดเองจาก CDP และ computed style ไม่ใช้ตัวตรวจ แล้วลงนามก่อนรันตัวตรวจครั้งแรก
3. **Config v6, catalog loader และ validator (CP1)**
   - ทำตามสัญญาข้อ 1, 2 และ 7
   - validator ตรวจ sha256 ของ catalog และ stylesheet, บรรทัดที่ key ชี้, และว่ามี key ครบทุกหน้าทุก viewport
4. **ตัวจัดประเภทและตัววัด (CP2)**
   - ทำตามสัญญาข้อ 3 และ 4
   - fixture ต้องมี:
     - marker ที่ catalog ไม่รู้จัก
     - size ที่ไม่รู้จัก
     - ทุกแถวของตารางเดา
     - `contenteditable`
     - มุมวงรี
     - `line-height: normal`
     - element ที่ซ่อนอยู่
5. **เทียบกับ key (CP3)**
   - `compare-answer-keys-m6.mjs` พิมพ์ TP / FP / FN ต่อ viewport, ต่อ component และต่อ property
   - พิมพ์การจัดประเภทที่ไม่ตรง และ warning ที่คาดกับที่ได้
6. **ต้นเหตุและกลุ่ม (CP4):** `compare-m6-causes.mjs` เทียบ cause กับ causeKey รวม kind ใหม่ทุกแบบ และ viewports ของแต่ละ cause
7. **ทดลองลบ anchor (CP5)**
   - `counterfactual-m6.mjs` ลบ anchor ของทุก cause ที่ทุก viewport ที่ cause มี finding
   - ผ่านเมื่อค่าเปลี่ยนเป็น `afterRemoval` ใน key และ check อื่นไม่เปลี่ยน
   - kind inherited ลบที่ ancestor
   - kind user-agent ใช้หน้าเปล่าที่ไม่มี author CSS สร้าง element tag และ type เดียวกัน แล้วต้องได้ค่าเท่ากัน
8. **ตำแหน่ง, @media และ shorthand (CP6)**
   - location check แบบ M4 ทุก viewport
   - matchMedia ของ anchor ที่อยู่ใน @media
   - ค่าที่ shorthand ให้ต้องตรงกับค่าที่วัดได้
   - logical property ที่แปลงแล้วต้องตรงกับด้านจริง
9. **รายงาน v6 (CP7)**
   - schema `"6"` และ HTML ตามลำดับในสัญญา
   - `verify-report.mjs` คำนวณ checks, groups, causes, warnings และ summary ใหม่
   - tamper อย่างน้อย:
     - เปลี่ยน property
     - ย้าย finding ไป component อื่น
     - เปลี่ยน inferred เป็น matched
     - ย้าย warning ไปเป็น finding
     - แก้ longhandValue
10. **หน้า Run (CP7)**
    - progress events ของ v6 และหน้า Run ตามสัญญาข้อ 9
    - `ui-acceptance.mjs` ต้องมีชุด M6
11. **รันซ้ำและลำดับ (CP8):** รัน 3 รอบบน site version เดียวกัน และตรวจลำดับโดยกลับทั้งลำดับหน้าและลำดับ viewport
12. **ส่งมอบ (CP9)**
    - README ส่วน M6 และหลักฐานใน `evidence/m6/`
    - runner แบบ CP9 ของ M5
    - Reviewer agent ที่เริ่มโดยไม่มี context ของผู้สร้าง

**ชุดกรณีบน staging M6**

- **ที่ตั้ง:** `staging/workshop-m6/` บน port 4180, app-version `workshop-m6-local-v1`
- **ไฟล์ CSS:**
  - `tokens.css`: custom properties
  - `ds.css`: component ของ design system ซึ่ง `box-sizing: border-box` ทุกตัว
  - `pages.css`: กฎของแต่ละหน้า
- **4 หน้า**
  - `checkout.html`: Input regular 4 ช่อง, Input sm `#coupon`, ปุ่ม `#coupon-apply` (ghost sm), Select `#province`, Textarea `#note`, Checkbox `#newsletter`, Radio 2 ตัว และปุ่ม `#pay-button` (primary regular)
  - `products.html`: `#hero-cta` (primary lg), `#add-1`–`#add-3` (secondary regular, `#add-2` อยู่ในการ์ด `.featured`), `#promo-button` (primary regular) และลิงก์สินค้า 3 ตัว (Link regular)
  - `account.html`: Switch 2 ตัว, Input regular 2 ช่อง, `#save` (secondary regular) และ `#cancel` (ghost regular)
  - `help.html`:
    - ตัวควบคุม: `#help-search` (Input regular), `<button id="help-send">` ที่ไม่มี marker, `input[type=range]`, `<progress>` และลิงก์ในเนื้อหา 2 ตัว
    - ส่วนที่ตัดออก: ช่องในวิดเจ็ตแชตภายนอก `.chat-widget`
- **ทุกหน้ามี**
  - header: `#site-search` (Input sm) และ `#search-go` (ghost sm) ซึ่งซ่อนที่ `max-width: 560px`
  - footer: ลิงก์ sm 2 ตัว
  - header ไม่มีลิงก์อื่น
- **property ที่ไม่มีกฎ** ต้องเท่ากันทุกตัวใน component และ size เดียวกัน ยกเว้นกรณีความสม่ำเสมอที่ seed ไว้
- **catalog ws6** (ค่าเป็น CSS px)

| Component | กฎ |
| --- | --- |
| Button sm / regular / lg | height 32 / 40 / 48, padding ซ้ายขวา 12 / 16 / 20, border 1 solid ทุกด้าน, มุม 8, font-size 14 / 16 / 18, font-weight 600 (ไม่มีกฎ line-height) |
| Input sm / regular / lg | height 32 / 40 / 48, padding ซ้ายขวา 12, border 1 solid, มุม 8, font-size 16 |
| Select regular | height 40, padding ซ้าย 12 ขวา 36, border 1 solid, มุม 8, font-size 16 |
| Textarea regular | padding 12 ทุกด้าน, border 1 solid, มุม 8, font-size 16, line-height 24 |
| Checkbox / Radio regular | width 20, height 20 |
| Switch regular | width 44, height 24, มุม 12 |
| Link regular / sm | font-size 16 / 14 |

**จุดผิดที่ seed ไว้** (m / t / d = จำนวน finding ที่ mobile / tablet / desktop)

| causeKey | ต้นเหตุ | element | property | วัดได้ → เกณฑ์ | m / t / d | พิสูจน์อะไร |
| --- | --- | --- | --- | --- | --- | --- |
| pay-height | `pages.css .checkout-actions .btn { height: 38px }` | `#pay-button` | height | 38 → 40 | 1 / 1 / 1 | declared กับ component ใหม่ |
| coupon-padding | `pages.css .coupon .btn { padding: 0 10px }` | `#coupon-apply` | padding ซ้าย ขวา | 10 → 12 | 2 / 2 / 2 | shorthand ให้ 2 longhand เป็น cause เดียว |
| featured-border | `pages.css .product-card.featured .btn { border: 2px solid }` | `#add-2` | border width 4 ด้าน | 2 → 1 | 4 / 4 / 4 | shorthand ให้ 4 longhand |
| select-radius-token | `ds.css .select { border-radius: var(--radius-sm) }` (`--radius-sm: 4px`) | `#province` | มุม 4 มุม | 4 → 8 | 4 / 4 / 4 | var chain ของ property ใหม่ |
| help-footer-font | `pages.css .help-page .site-footer { font-size: 15px }` | ลิงก์ footer 2 ตัวบนหน้า help | font-size | 15 → 14 | 2 / 2 / 2 | inherited ชี้ไปที่ ancestor |
| textarea-ua-radius | ไม่มี author declaration ของมุมบน textarea | `#note` | มุม 4 มุม | 0 → 8 | 4 / 4 / 4 | user-agent เป็น cause เดียว |
| mobile-input-font | `pages.css @media (max-width: 560px) .checkout input[data-ds="input"] { font-size: 14px }` | Input 5 ช่องบนหน้า checkout (ไม่นับ `#site-search` ที่ซ่อน) | font-size | 14 → 16 | 5 / 0 / 0 | เฉพาะ mobile และไม่นับตัวที่ซ่อน |
| newsletter-inline | `style="width: 18px"` | `#newsletter` | width | 18 → 20 | 1 / 1 / 1 | inline ของ property ใหม่ |
| help-send-height | `pages.css #help-send { height: 36px }` | `#help-send` (inferred) | height | 36 → 40 | 1 / 1 / 1 | element ที่ไม่มี marker ถูกตรวจตามกฎ Button |
| switch-max | `pages.css .account .switch { max-height: 22px }` | Switch 2 ตัว | height | 22 → 24 | 2 / 2 / 2 | min-max |
| sm-font-rem | `ds.css .btn[data-size="sm"] { font-size: 0.8125rem }` | `#search-go` ทั้ง 4 หน้า (tablet, desktop) และ `#coupon-apply` | font-size | 13 → 14 | 1 / 5 / 5 | ค่า rem และ cause เดียวข้ามหน้า |
| hero-content | `ds.css .btn[data-size="lg"] { height: auto }` กับ `pages.css .hero .btn { padding-top: 10px; padding-bottom: 10px }` | `#hero-cta` | height | 46 → 48 | 1 / 1 / 1 | content-derived กับ component ใหม่ |
| select-inline-padding | `pages.css .checkout .select { padding-inline: 12px }` | `#province` | padding ขวา | 12 → 36 | 1 / 1 / 1 | logical property แปลงเป็นด้านจริง |

**ผลที่ตั้งใจ**

- **finding:** 85 รายการ (mobile 29, tablet 28, desktop 28) จาก 13 cause
  - mobile-input-font มีผลที่ mobile อย่างเดียว ส่วน cause อื่นมีผลทั้งสาม viewport
- **กลุ่ม:** 79 กลุ่ม (29, 25, 25) เพราะ `#search-go` 4 หน้าเป็นกลุ่มเดียวต่อ viewport
- **warning:** 3 รายการ (1 ต่อ viewport) คือ `#promo-button` line-height 20 ขณะที่ Button regular อีก 7 ตัวเป็น 24 มาจาก `pages.css .btn-promo { line-height: 20px }`
- **not\_rendered:** 8 ที่ mobile (`#site-search` และ `#search-go` บน 4 หน้า)
- **excluded:** 1 ต่อ viewport (`.chat-widget input` เหตุผล `third-party widget`)
- **unclassified:** 2 ต่อ viewport (range และ progress)
- **inferred:** 1 ต่อ viewport (`#help-send`)
- **การยืนยัน:** ผู้ทำ key ต้องวัดยืนยันทุกค่าก่อนลงนาม ถ้าค่าใดต่างจากตารางเพราะ browser ให้ค่าต่างจากที่ออกแบบ ให้แก้ staging ไม่ใช่แก้ตาราง

## Checkpoints

ความคืบหน้าของ M6 คือจำนวน CP ที่สถานะเป็น "ผ่าน" CP จะผ่านเมื่อเกณฑ์ทุกข้อเป็นจริง และ Reviewer เปิดดูหลักฐานเองแล้ว

| CP | ต้องพิสูจน์ | เกณฑ์ผ่าน |
| --- | --- | --- |
| CP0 | ฐานจาก M1–M5 ไม่ถดถอย | test เดิมผ่านทั้งหมด report v3, v4 และ v5 เหมือนหลักฐานเดิมหลัง normalize |
| CP1 | staging, catalog และ key ถูกตรึง | catalog เป็น `confirmed` sha256 ตรง key ทุกหน้าทุก viewport ผ่าน validator ลงนามก่อนรันตัวตรวจครั้งแรก ครบทุกแถวของตารางกรณี |
| CP2 | จัดประเภทและวัดถูก | การจัดประเภททุก element ตรง key fixture ทุกกรณีให้ bucket และค่าที่คาด catalog ร่างถูกปฏิเสธ |
| CP3 | หาจุดผิดถูกทุก property | FP 0 / FN 0 ต่อ viewport, ต่อ component และต่อ property warning ตรง key rootCause ตรง key ทุก finding unattributed = 0 |
| CP4 | cause และกลุ่ม | 13 cause ตรง causeKey ทั้ง kind และ viewports shorthand ที่ทำให้ผิดหลายด้านเป็น cause เดียว 79 กลุ่มตรงตามเจตนา |
| CP5 | ลบ anchor แล้วค่าเปลี่ยนตาม key | ทุก cause ทุก viewport ได้ค่า `afterRemoval` check อื่นไม่เปลี่ยน user-agent ได้ค่าเท่ากับหน้าเปล่า |
| CP6 | ตำแหน่งตรงจริง | location check ผ่านทุก anchor ทุก viewport matchMedia ของ anchor ใน @media เป็นจริง longhandValue และ logical mapping ตรงค่าที่วัด |
| CP7 | รายงาน v6 และหน้า Run | ผ่าน schema verifier คำนวณใหม่ได้ตรง tamper ทุกแบบถูกจับ report v3–v5 ยังผ่าน และชุด M6 ใน `ui-acceptance.mjs` ผ่าน |
| CP8 | รันซ้ำได้ผลเดิม | 3 รอบได้ JSON เหมือนกันทุกไบต์หลัง normalize pixel diff = 0 และกลับลำดับหน้าและ viewport แล้วได้ผลเดิม |
| CP9 | คนอื่นรันตามได้ | Reviewer agent ที่ไม่มี context ของผู้สร้างรัน runner จาก revision ที่ pin แล้วได้ผลเท่ากัน |

เมื่อแก้โค้ดหลังจาก CP ใดผ่านแล้ว ต้องรัน test ของทุก CP ที่ผ่านแล้วซ้ำ รวม test ของ M1–M5 และถ้า site version, catalog หรือ stylesheet ใดเปลี่ยน ต้องทำ key ใหม่และตรวจ CP1–CP8 ซ้ำ

## หลักฐานที่ Reviewer ต้องขอดู

ทุกชิ้นอยู่ใน `evidence/m6/<CP>/` สร้างจากคำสั่งที่บันทึกไว้ และสร้างซ้ำได้

| CP | หลักฐาน | Reviewer ตรวจอะไร |
| --- | --- | --- |
| CP0 | log ของ test ก่อนแก้โค้ด, versions, diff ของ report v3, v4 และ v5 | diff ว่างทุกฉบับ |
| CP1 | catalog ร่างและ catalog ที่ยืนยัน, key ที่ลงนาม, ผล validator, log ที่ผู้ทำ key ใช้วัด | เวลาลงนามอยู่ก่อนการรันตัวตรวจครั้งแรก ผู้ลงนามไม่ใช่ผู้เขียนตัวตรวจ |
| CP2 | output ของ fixture ทุกแบบ และ coverage ของ 12 คู่ | ไม่มี element ที่ไม่ได้ตรวจแต่ถูกนับเป็น pass |
| CP3 | output ของ compare-answer-keys-m6 | ตัวเลขตรงกับตารางกรณี |
| CP4 | causes และ output ของ compare-m6-causes | featured-border เป็น cause เดียว 12 occurrence |
| CP5 | log ของ counterfactual-m6 ต่อ cause ต่อ viewport | inherited ลบที่ footer, user-agent เทียบหน้าเปล่า |
| CP6 | output ของการตรวจตำแหน่ง, matchMedia, shorthand และ logical | เปิดไฟล์ที่บรรทัดนั้นเอง |
| CP7 | report.html, ผล verifier, ผล tamper, ผล ui-acceptance และวิดีโอหน้า Run | ข้อความ padding และมุมบนหน้า Run ตรงกับ JSON |
| CP8 | out dir 3 รอบ, diff, pixel diff และผลการกลับลำดับ | diff ว่าง |
| CP9 | revision ที่ pin, log ดิบของ runner และรายงานของ Reviewer | ผลเท่ากัน |

## ความเสี่ยง คำถามเปิด และ Definition of Done

M6 จบเมื่อ CP0–CP9 ผ่านครบ และ Reviewer agent ลงนามจากการเปิดหลักฐานเองพร้อม log ดิบ ตามที่ตกลงเมื่อ 15 และ 21 พ.ย.: agent สร้างและตรวจเอง ส่วนการตรวจด้วยตาใน DevTools และกฎ "Reviewer ไม่ใช่ Claude หรือ Codex" เลื่อนไปที่การรับงานของเจ้าของ

**ความเสี่ยงและทางกัน**

- **ค่า default ของ browser ต่างกันตาม OS:**
  - ค่าของ textarea และ select มาจาก UA stylesheet ของ Chromium ที่ pin ไว้ (141.0.7390.37)
  - หลักฐานของ user-agent ต้องเทียบกับหน้าเปล่าใน browser ตัวเดียวกัน ไม่ใช่ค่าที่จำมา
- **shorthand ตัดค่าที่ไม่ได้เขียนเป็น initial:** เช่น `border: 2px solid` รีเซ็ตสีด้วย กรณีนี้ M6 ยังไม่ตรวจสี แต่ M8 ต้องจำไว้
- **check เพิ่มหลายเท่า:** element ละประมาณ 16 check × 12 คู่ ให้วัดทุก longhand ใน `evaluate` ครั้งเดียวต่อ element และอ่าน CDP เฉพาะ element ที่มี finding หรือ warning
- **id ของ v5 เปลี่ยนโดยไม่ตั้งใจ:** rule id แบบใหม่ใช้กับ v6 เท่านั้น CP0 เทียบ v3–v5 ทุกไบต์
- **logical property ใน RTL:** staging เป็น LTR ทั้งหมด จึงต้องมี fixture ที่เป็น `dir=rtl`
- **การเดาประเภทกว้างเกินไป:** `a[href]` ทุกตัวจะกลายเป็น Link
  - staging ตั้งใจให้ header ไม่มีลิงก์อื่น
  - บนเว็บจริงให้ใช้ `exclude` หรือปิด `classify.infer`

**คำถามเปิด (ตอบแล้วด้วยค่าเริ่มต้นของแผน 21 พ.ย.)**

1. **แหล่งกฎ:** agent ร่าง catalog จาก token บน staging แล้วยืนยันในนามเจ้าของ และเปิดโหมดความสม่ำเสมอ
2. **เว็บเป้าหมาย:** staging ที่เป็น CSS ธรรมดา ส่วน Sass และ source map อยู่ใน M7
3. **การแก้:** อยู่ใน M7 โดยเขียนลงไฟล์ได้เมื่อมี sourceRoot และผู้ใช้กดยืนยัน
4. **ลำดับ:** ทำ M6 ก่อน M7
5. **marker:** ใช้ `data-ds` ก่อน แล้วเดาจาก tag และ role
6. **shadow DOM:** ยังเป็น not scanned
