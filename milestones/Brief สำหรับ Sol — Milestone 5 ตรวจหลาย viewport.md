# Brief สำหรับ Sol — Milestone 5: ตรวจหลาย viewport

Nov 15, 2026 · @phcaradanai

## Goal

M5 ต้องพิสูจน์ว่าตัวตรวจหาจุดผิดและต้นเหตุ CSS ได้ถูกทุก viewport ที่ config กำหนด ไม่ใช่แค่ 1280×800 เพราะจุดผิดจริงจำนวนมากอยู่ใน @media ที่ทำงานแค่บางความกว้าง กฎยังเป็น Input regular = 40 CSS px เหมือนกันทุก viewport

ผลลัพธ์ที่ต้องได้เมื่อจบ M5:

- **ครบทุก viewport:** ทุกหน้าถูกตรวจที่ mobile 375×812, tablet 768×1024 และ desktop 1280×800 (DPR 1) FP 0 / FN 0 ต่อ viewport เทียบกับ answer key
- **บอกได้ว่าผิดที่ความกว้างไหน:** จุดผิดที่เกิดแค่ mobile หรือแค่ desktop ต้องเห็นเฉพาะ viewport นั้น และ element ที่ไม่แสดงที่ viewport ใดต้องรายงานว่าไม่ได้ตรวจ ไม่ใช่ pass
- **cause เดียวข้าม viewport:** finding ที่มาจาก declaration เดียวกันอยู่ใน cause เดียว ไม่ว่าเกิดที่กี่ viewport และ cause บอกได้ว่ามีผลที่ viewport ไหน
- **พิสูจน์ด้วยการทดลองต่อ viewport:** ปิด anchor ที่ viewport นั้นแล้ว finding กลับเป็น 40px และ check อื่นไม่เปลี่ยน
- **รายงานอ่านง่าย:** HTML และ JSON ตรงกัน มีตาราง element × viewport ให้เห็นทันทีว่าตัวไหนผิดที่ไหน
- **M1–M4 ไม่ถดถอย:** config v3 และ v4 ยังได้รายงานเดิมทุกไบต์หลัง normalize finding id ที่ 1280×800 เท่าเดิม

ความคืบหน้าวัดจาก Checkpoint CP0–CP9 เท่านั้น

## Scope

M5 ให้ตัวตรวจจาก M4 รันซ้ำต่อ viewport ไม่แก้วิธีวัด กฎ หรือวิธีหา cause สิ่งที่ไม่อยู่ใน In ถือว่าอยู่นอกขอบเขต

**In scope**

- config v5: รายการ viewport (id, width, height, deviceScaleFactor) แทน viewport เดียว ค่าเริ่มต้น mobile 375×812, tablet 768×1024, desktop 1280×800 ทุกตัว DPR 1
- ทุกคู่ (หน้า, viewport) รันใน browser context ของตัวเอง สถานะต่อหน้าต่อ viewport ตาม M3
- coverage ต่อ viewport: element ที่ไม่แสดง (display: none, ขนาด 0) เป็น exclusion พร้อมเหตุผล ไม่นับเป็น pass
- root cause ตาม M4 ที่ทุก viewport พร้อมบอกว่า cause มีผลที่ viewport ไหน
- หน้าจริง 4 หน้าบน staging M5 ชุดใหม่ (ไม่แก้ staging M4) ที่ seed จุดผิดต่างกันต่อความกว้างตามตารางใน Tasks
- answer key ต่อหน้าต่อ viewport, counterfactual ต่อ viewport และรายงาน v5
- runner สำหรับ Reviewer แบบ CP9 ของ M4 ตั้งแต่ต้น และกำหนดตั้งแต่ต้นว่าใครตรวจใน DevTools ด้วยตา

**Out of scope (milestone ถัดไป)**

- กฎที่ต่างกันต่อ viewport (เช่น touch target 44px บน mobile) ดูคำถามเปิด
- DPR อื่นนอกจาก 1, การหมุนจอ, user agent ของ mobile และ touch emulation
- ความกว้างที่ไม่ได้อยู่ใน config (ไม่ไล่หา breakpoint เอง)
- patch suggestion, source map, property อื่นนอกจาก height, stylesheet จาก origin อื่น
- dark mode, crawl, หน้า login, รันหลายหน้าพร้อมกัน, web font จริง
- iframe และ shadow root ยังเป็น not scanned ตาม M2

## สัญญาที่เพิ่มจาก M4

สัญญาของ M3 และ M4 (manifest, สถานะต่อหน้า, root cause, exit code) ใช้ต่อทั้งหมด ส่วนนี้กำหนดเฉพาะเรื่อง viewport ถ้า Sol จะเปลี่ยนข้อใด ให้เสนอใน comment ก่อนเขียนโค้ด

**1. Config v5**

- schemaVersion "5" คือ manifest ของ M4 ที่ใช้ viewports แทน viewport: รายการ 1–4 ตัว แต่ละตัวมี id (ตัวพิมพ์เล็ก, ไม่ซ้ำ), width 320–1920, height 480–1440 และ deviceScaleFactor เป็น 1 เท่านั้น
- config v3 และ v4 ไม่เปลี่ยน ยังรันที่ 1280×800 ตัวเดียวและได้รายงาน v3 / v4 เดิม
- กฎใช้ค่าเดียวกันทุก viewport

**2. การรัน**

- ลำดับตาม manifest ทีละหน้า แต่ละหน้ารันทุก viewport ตามลำดับใน config แต่ละคู่ (หน้า, viewport) ใช้ browser context ใหม่ ตรวจ version และ ready ใหม่ทุกครั้ง
- บันทึก innerWidth, innerHeight และ devicePixelRatio ที่หน้าเห็นจริงใน diagnostics ถ้าไม่ตรง config คู่นั้นเป็น error: viewport\_mismatch
- คู่ที่ล้มไม่ทำให้คู่อื่นหยุด run.complete เป็น false และ exit 2 ตาม M3
- ภาพอยู่ที่ screenshots/\<pageId>/\<viewportId>/

**3. Coverage ต่อ viewport**

- element ที่ match แต่ไม่แสดงที่ viewport นั้น (display: none, visibility: hidden หรือกล่องขนาด 0) ได้ exclusion reason not\_rendered ไม่มี check และไม่นับเป็น pass
- element ที่อยู่นอกจอแต่แสดงผล (ต้องเลื่อนถึง) ยังตรวจตามปกติ

**4. Id และกลุ่ม**

- finding id ใช้สูตรเดิม (rule, URL ของหน้า, selector, width, height, DPR) จุดผิดเดียวกันต่าง viewport จึงได้คนละ id ส่วน config v3 และ v4 ได้ id เดิม
- ใน v5 group id เพิ่ม viewportId เข้า identity กลุ่มจึงอยู่ใน viewport เดียว การเทียบข้าม viewport ดูจากตาราง element × viewport และ causes ส่วน v3 และ v4 ใช้ identity เดิม

**5. Cause ข้าม viewport**

- cause id มาจากตำแหน่ง declaration ตาม M4 จุดผิดจาก declaration เดียวกันที่หลาย viewport จึงเป็น cause เดียว
- occurrences เพิ่ม viewportId และ cause มี viewports = รายการ viewport ที่มี finding เรียงตาม config
- ถ้า anchor อยู่ใน @media ต้องไม่มี occurrence ที่ viewport ซึ่ง media นั้นไม่ match ถ้ามี คือบั๊ก ไม่ใช่ผล

**6. Answer key ต่อหน้า**

answer-keys/m5/\<pageId>.json แบ่งตาม viewportId แต่ละ viewport มีจุดผิดพร้อม rootCause และ causeKey แบบ M4 และรายการ element ที่คาดว่า not\_rendered ตัวตรวจห้ามอ่าน key

**7. รายงาน v5**

- report.json: schemaVersion "5", viewports\[\] ที่ระดับบน แต่ละหน้ามี runs\[\] ต่อ viewport (viewportId, status, errorCode, checks, findings, coverage) summary มียอดรวมและ byViewport
- report.html: ภาพรวม → ตาราง element × viewport (pass, fail พร้อมค่า, not\_rendered) → causes → กลุ่ม → รายละเอียดต่อหน้าต่อ viewport
- เรียง viewport ตาม config ฟิลด์ที่ตัดออกตอนเทียบผลรันซ้ำยังเป็น 3 ฟิลด์เดิม

## Tasks

ทำตามลำดับ แต่ละงานผูกกับ CP ที่ปิดมัน งานที่ 2 เป็นของเจ้าของหน้า Sol เตรียมเครื่องมือให้แต่ไม่กรอก answer key เอง

1. **ฐานจาก M4 (CP0)** — branch m5 แตกจาก d7f018c คง pin เวอร์ชันเดิม test 36/36 ต้องผ่านก่อนแก้โค้ด config M3 ต้องได้ report v3 เหมือน evidence/m3/CP2 และ config M4 ต้องได้ report v4 เหมือน evidence/m4/CP7/report.json ทุกไบต์หลัง normalize
2. **Staging M5 และ answer key (CP1, เจ้าของหน้า)** — สร้าง staging/workshop-m5/ ตามตารางด้านล่าง ตรึง site version ก่อนทำ key เจ้าของหน้าเปิด device toolbar ใน DevTools ที่ 375, 768 และ 1280 วัดความสูงและอ่าน file:line เอง แล้วลงนามก่อนรันตัวตรวจ
3. **Config v5 และ validator (CP1)** — ตามสัญญาข้อ 1 และ 6 validator ตรวจ sha256, บรรทัดที่ key ชี้ และว่าทุก viewport ใน config มี key ครบทุกหน้า
4. **ตัวรันต่อ viewport (CP2)** — ตามสัญญาข้อ 2–3 พร้อม fixture ที่พิมพ์ matchMedia และ innerWidth กรณี viewport\_mismatch และกรณี not\_rendered ทั้ง display: none, visibility: hidden และขนาด 0
5. **เทียบกับ key (CP3)** — compare-answer-keys-m5.mjs พิมพ์ TP / FP / FN, not\_rendered และ rootCause ต่อ viewport และรวม
6. **กลุ่มและ cause (CP4)** — พิมพ์ causes พร้อม viewports เทียบกับที่คาดจาก causeKey และกลุ่มต่อ viewport
7. **ทดลองปิด declaration ต่อ viewport (CP5)** — counterfactual-m5.mjs แยกจากตัวตรวจ ทำแบบ M4 ที่ทุก viewport ที่ cause มี finding
8. **ตำแหน่งและ @media (CP6)** — location check ของ M4 ทุก viewport และสคริปต์แยกที่เปิดหน้าใหม่ทุก viewport แล้วเรียก matchMedia กับเงื่อนไขของทุก anchor ที่อยู่ใน @media
9. **รายงาน v5 (CP7)** — schema "5", HTML ตามลำดับในสัญญา verify-report.mjs คำนวณ groups, causes และ summary.byViewport ใหม่ และ tamper อย่างน้อยแก้ viewportId, ย้าย occurrence ไป viewport อื่น และเปลี่ยน not\_rendered เป็น pass
10. **รันซ้ำและลำดับ (CP8)** — 3 รอบบน site version เดียวกัน และ order-check ที่กลับทั้งลำดับหน้าและลำดับ viewport
11. **ส่งมอบ (CP9)** — README ส่วน M5, หลักฐานใน evidence/m5/ และ runner แบบ CP9 ของ M4 (รับ hash จาก brief, ตรวจ working tree, ตรวจเนื้อหา output, ส่งหลักฐานกลับเป็น bundle)

**ชุดกรณีบน staging M5 (สร้างแล้ว รอเจ้าของวัดและลงนาม)**

คัดลอก 4 หน้าจาก staging M4 ไปที่ staging/workshop-m5/ รันที่ port 4178 app-version = workshop-m5-local-v1 คง 6 cause ของ M4 และเพิ่มกฎที่ทำงานแค่บางความกว้าง ค่าในตารางคือความสูงที่คาด (CSS px)

| causeKey | ต้นเหตุ | mobile 375 | tablet 768 | desktop 1280 | พิสูจน์อะไร |
| --- | --- | --- | --- | --- | --- |
| header-search | .site-header input { height: 38px } จาก M4 และใหม่: .site-search ซ่อนที่ max-width: 560px | not\_rendered (3 หน้า) | 38 (3 หน้า) | 38 (3 หน้า) | element ที่ซ่อนไม่นับเป็น pass |
| email-id | #email { height: 38px } จาก M4 | 38 | 38 | 38 | cause เดียว สาม viewport |
| organization | content-derived จาก M4 | 38 | 38 | 38 | contributors เท่ากันทุกความกว้าง |
| subscribe | var(--control-h-compact) จาก M4 | 38 (2 หน้า) | 38 (2 หน้า) | 38 (2 หน้า) | cause เดียว หก occurrence |
| contact-email | contact.css ใน @media (min-width: 1024px) จาก M4 | 40 | 40 | 38 | ผิดแค่ desktop |
| contact-phone | style="height: 38px" จาก M4 | 38 | 38 | 38 | inline ทุก viewport |
| mobile-name | ใหม่: styles.css @media (max-width: 560px) #fullName { height: 38px } | 38 | 40 | 40 | ผิดแค่ mobile |
| tablet-faq | ใหม่: styles.css @media (min-width: 600px) and (max-width: 1023px) #faq-search { height: 38px } | 40 | 38 | 40 | ผิดแค่ช่วงกลาง ต้องไม่รั่วไปทั้งสองขอบ |

ตามเจตนา: finding 24 รายการ (mobile 6, tablet 9, desktop 9), not\_rendered 3, กลุ่ม 20 (6, 7, 7), cause 8 ที่ desktop ผลต้องเท่า 9 finding ของ M4 เพราะกฎใหม่ไม่ทำงานที่ 1280 เจ้าของหน้าต้องวัดยืนยันก่อนลงนาม กรณีที่ไม่ควรอยู่บนหน้าจริงให้อยู่ใน fixture: viewport\_mismatch, visibility: hidden, ขนาด 0 และ element ที่อยู่นอกจอ

สร้างแล้ว 15 พ.ย. 2026 บน branch m5 (แตกจาก d7f018c, commit ef4d50d): staging/workshop-m5/ และ staging/serve-workshop-m5.mjs ส่วน staging M2–M4 ไม่ถูกแก้ กฎใหม่สามกฎต่อท้าย styles.css เลขบรรทัดของ 6 cause เดิมจึงเท่า M4: ซ่อนช่องค้นหา styles.css:854, mobile-name :861 (declaration :862) และ tablet-faq :868 (declaration :869) PM วัดด้วย Chromium 141.0.7390.37 ที่ DPR 1 ได้ตรงตามเจตนาทุกความกว้าง: จุดผิด mobile 6, tablet 9, desktop 9 และ not\_rendered 3 (#site-search ที่ 375 ทั้ง 3 หน้า) ทุกหน้าอ่าน version ได้ workshop-m5-local-v1 ไม่มี console error และ innerWidth กับ clientWidth ตรงความกว้างที่ตั้ง

ขอบ breakpoint ตรงตามที่ออกแบบ: #fullName 38 ที่ 560 และ 40 ที่ 561, #site-search ซ่อนที่ 560 และกลับมาที่ 561, #faq-search 40 / 38 / 38 / 40 ที่ 599 / 600 / 1023 / 1024 และ #contact-email 40 ที่ 1023 และ 38 ที่ 1024 เมื่อลบกฎใหม่แต่ละกฎใน CSSOM และลบกฎของ cause M4 ทีละตัวที่ 375 และ 768 มีแค่ element ของ cause นั้นที่เปลี่ยน (38 → 40 หรือซ่อน → แสดง) header-search ที่ 375 ไม่เปลี่ยนอะไรเพราะช่องค้นหาถูกซ่อนอยู่

ตอบแล้ว (คำถามเปิดข้อ 6): เจ้าของโปรเจกต์ให้สร้าง staging M5 ตามตารางกรณีโดยไม่ปรับ

## Checkpoints

ความคืบหน้าของ M5 = จำนวน CP ที่สถานะ “ผ่าน” CP ผ่านเมื่อเกณฑ์ทุกข้อเป็นจริง และ Reviewer เปิดหลักฐานเองแล้ว ไม่มีผ่านบางส่วน

| CP | ต้องพิสูจน์ | เกณฑ์ผ่าน | สถานะ |
| --- | --- | --- | --- |
| CP0 | ฐานจาก M1–M4 ไม่ถดถอย | test เดิมผ่านทั้งหมด เวอร์ชันเท่าเดิม report v3 และ v4 เหมือน evidence เดิมหลัง normalize | ยังไม่เริ่ม |
| CP1 | staging และ key ถูกตรึงไว้ | key ทุกหน้าทุก viewport ผ่าน validator, sha256 ตรง, ลงนามก่อนรันตัวตรวจ, ครบทุกแถวในตารางกรณี | ยังไม่เริ่ม |
| CP2 | รันที่ขนาดจอที่บอกจริง | ทุกคู่บันทึก innerWidth, innerHeight, DPR ตรง config, viewport\_mismatch เป็น error, fixture not\_rendered ทุกแบบไม่เป็น pass | ยังไม่เริ่ม |
| CP3 | หาจุดผิดถูกทุก viewport | FP 0 / FN 0 ต่อ viewport, not\_rendered ตรง key, rootCause ตรง key ทุก finding unattributed = 0 | ยังไม่เริ่ม |
| CP4 | กลุ่มและ cause ข้าม viewport | 8 cause ตรง causeKey แต่ละ cause มี viewports ตรงตารางกรณี กลุ่มไม่ข้าม viewport จำนวนกลุ่มต่อ viewport ตรงตามเจตนา | ยังไม่เริ่ม |
| CP5 | ปิดแล้วหายทุก viewport | ปิด anchor ที่ทุก viewport ที่ cause มี finding แล้ว finding กลับเป็น 40px และ check อื่นไม่เปลี่ยน | ยังไม่เริ่ม |
| CP6 | ตำแหน่งและ @media ตรงจริง | location check ผ่านทุก viewport, matchMedia ของทุก anchor ใน @media เป็น true ทุก viewport ที่มี occurrence | ยังไม่เริ่ม |
| CP7 | รายงาน v5 ตรงกัน | ผ่าน schema v5, verifier คำนวณ groups, causes และ byViewport ใหม่ได้ตรง, tamper ทุกแบบถูกจับ, report v3 และ v4 ยังผ่าน | ยังไม่เริ่ม |
| CP8 | รันซ้ำและสลับลำดับได้ผลเดิม | 3 รอบ JSON normalize แล้วเหมือนกันทุกไบต์ pixel diff = 0 กลับลำดับหน้าและ viewport ได้ผลเดิม | ยังไม่เริ่ม |
| CP9 | คนอื่นรันตามได้ | Reviewer ที่ไม่ใช่ Claude หรือ Codex รัน runner จาก revision ที่ pin ได้ผลเท่ากัน และคนเปิด device toolbar ใน DevTools ดู file:line เองที่ mobile-name, tablet-faq, contact-email และ #site-search ที่ซ่อนบน mobile | ยังไม่เริ่ม |

เมื่อแก้โค้ดหลัง CP ใดผ่านแล้ว ต้องรัน test ของ CP ที่ผ่านแล้วซ้ำ รวม test ของ M1–M4 ถ้า site version หรือ stylesheet ใดเปลี่ยน ต้องทำ key ใหม่ทุกหน้าและตรวจ CP1–CP8 ซ้ำ

## หลักฐานที่ Reviewer ต้องขอดู

ทุกชิ้นอยู่ใน evidence/m5/\<CP>/ สร้างจากคำสั่งที่บันทึกไว้ และสร้างซ้ำได้บนเครื่อง Reviewer Reviewer เปิดไฟล์หลักฐานเอง ไม่ตัดสินจากคำสรุปของคนอื่น งานที่ต้องดู DevTools ด้วยตาต้องเป็นคนทำ ไม่ใช่ AI agent (บทเรียนจาก CP9 ของ M4)

| CP | หลักฐานที่ขอ | Reviewer ตรวจอะไร |
| --- | --- | --- |
| CP0 | log ของ npm test ก่อนแก้โค้ด, npm run versions, diff ของ report v3 และ v4 | test ผ่านครบ, diff ว่างทั้งสองฉบับ |
| CP1 | key ที่ลงนาม, ภาพ device toolbar และ Styles pane ที่เจ้าของใช้อ่านค่า สามความกว้าง, ผล validator | เวลาลงนามอยู่ก่อน log การรันครั้งแรก, ผู้ลงนามไม่ใช่ผู้เขียนตัวตรวจ |
| CP2 | output ของ fixture viewport, viewport\_mismatch และ not\_rendered | ขนาดที่หน้าเห็นตรง config, element ที่ซ่อนไม่มี check |
| CP3 | output ของ compare-answer-keys-m5.mjs ต่อ viewport และรวม | เปิด device toolbar ที่ 375 ดู #fullName เทียบกับรายงาน |
| CP4 | causes จาก report.json, output สคริปต์เทียบ cause | email-id มีสาม viewport ใน cause เดียว, contact-email มีแค่ desktop |
| CP5 | log ของ counterfactual-m5.mjs ต่อ cause ต่อ viewport | เอาติ๊กออกเองใน DevTools ที่ mobile-name (375) และ tablet-faq (768) แล้วเห็น 40px |
| CP6 | output สคริปต์ตำแหน่งและ matchMedia, sha256 ทุก stylesheet | เปิดไฟล์ที่บรรทัดนั้นเอง และดูเงื่อนไข @media |
| CP7 | report.html พร้อมภาพหน้า, output verifier, ผล tamper | ตาราง element × viewport ตรง JSON, tamper ถูกจับทุกแบบ |
| CP8 | out dir 3 รอบ, diff JSON, pixel diff, ผลกลับลำดับ | diff ว่าง ทุกรอบ complete |
| CP9 | revision ที่ pin ใน brief, log ดิบของ runner, sign-off, ภาพ DevTools ต้นฉบับ | ผลเท่ากัน, log ดิบอยู่ใน bundle ไม่ใช่แค่ใบสรุป |

## ความเสี่ยง คำถามเปิด และ Definition of Done

M5 จบเมื่อ CP0–CP9 สถานะ “ผ่าน” ครบ 10 ข้อ Reviewer ที่ไม่ใช่ Claude หรือ Codex ลงนามจากการเปิดหลักฐานเองพร้อม log ดิบ และบันทึก revision, site version, รายชื่อหน้า และรายการ viewport ที่ใช้ตัดสินไว้ใน doc นี้ ถ้างานดู DevTools ด้วยตาไม่ได้ทำโดย Reviewer อิสระ M5 จะปิดได้แค่แบบมีข้อยกเว้นเหมือน M4

**ความเสี่ยงและทางกัน**

- **ความกว้างติด breakpoint** — ความกว้างที่ media query เห็นอาจต่างจาก layout เพราะ scrollbar และต่างกันระหว่าง headless กับหน้าต่าง DevTools เลือก 375, 768, 1280 ให้ห่าง breakpoint ของ staging (560, 600, 900, 1024) และบันทึกทั้ง innerWidth และ clientWidth
- **ภาพหลักฐานบนจอเล็ก** — โค้ดจับภาพจาก M1 ต้องให้ element อยู่ใน viewport บน mobile หลายจุดอยู่ใต้จอ ต้องเลื่อนให้เห็นก่อนจับภาพ และระวัง header ที่ติดหน้าจอบังจุดที่ไฮไลต์ ทดสอบใน CP2
- **id เปลี่ยนโดยไม่ตั้งใจ** — group id ใหม่ต้องใช้แค่กับ v5 CP0 เทียบ report v3 และ v4 ทุกไบต์เพื่อกันไว้
- **เวลารันเพิ่มสามเท่า** — 4 หน้า × 3 viewport = 12 context ทีละตัว รับได้ใน M5 การรันพร้อมกันยังอยู่นอกขอบเขต ให้บันทึกเวลาต่อคู่ใน diagnostics
- **cause ที่ไม่มีผลบาง viewport** — บนเว็บจริงกฎนอก @media อาจถูกกฎอื่นทับเฉพาะบางความกว้าง รายงานต้องบอก viewports ตามที่เกิดจริง ไม่ใช่คำนวณจาก @media อย่างเดียว
- **คนตรวจ DevTools ไม่พร้อม** — ใน M4 Reviewer เป็น AI ที่เปิด DevTools ไม่ได้ จึงต้องตอบคำถามเปิดข้อ 2 ก่อนเริ่ม CP1

**คำถามเปิด (ตอบก่อนเริ่ม CP1)**

1. ใครวัดและลงนาม key ทั้ง 4 หน้า × 3 viewport
2. ใครเป็น Reviewer ของ CP9 และใครเป็นคนที่เปิด DevTools ดูเอง (CP1, CP3, CP5, CP9)
3. M5 ให้ Sol ทำ หรือ Claude ทำแทน Sol บางส่วนเหมือน M4
4. กฎ 40px ใช้เหมือนกันทุก viewport หรือ design system กำหนดค่าอื่นบน mobile (เช่น 44px)
5. ใช้ DPR 1 ทุก viewport ตาม brief นี้ หรือใช้ DPR ตามเครื่องจริง (DPR 2–3 ทำให้ border 1.5px ของ organization วาดต่างจาก DPR 1)
6. ให้สร้าง staging M5 ตามตารางกรณีใน Tasks หรือปรับก่อน
