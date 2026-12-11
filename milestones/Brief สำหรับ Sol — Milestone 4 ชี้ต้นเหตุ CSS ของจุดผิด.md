# Brief สำหรับ Sol — Milestone 4: ชี้ต้นเหตุ CSS ของจุดผิด

Nov 14, 2026 · @phcaradanai

## Goal

M4 ต้องพิสูจน์ว่าตัวตรวจบอกได้ถูกว่า declaration CSS ตัวไหน (ไฟล์ บรรทัด selector) ทำให้แต่ละ finding สูงผิด และรวม finding ที่มาจาก declaration เดียวกันเป็นจุดแก้จุดเดียว ทั้งหมดต้องตรวจได้ด้วยการปิด declaration นั้นแล้ววัดใหม่ กฎ หน้า และ viewport ยังเป็นของ M3 (Input regular = 40 CSS px ที่ 1280×800 @1x)

ผลลัพธ์ที่ต้องได้เมื่อจบ M4:

- **ชี้ถูก:** ทุก finding มี root cause ตรงกับ answer key (ชนิด ไฟล์ บรรทัด selector property) ชี้ผิด = 0 และไม่มีการเดา ถ้าหาไม่ได้ต้องบอกว่า unattributed พร้อมเหตุผล
- **พิสูจน์ด้วยการทดลอง:** ปิดเฉพาะ declaration ที่ชี้แล้ววัดใหม่ ทุก finding ของ cause นั้นกลับเป็น 40px และ check อื่นในหน้าไม่เปลี่ยน
- **รวมจุดแก้ถูก:** finding ที่มาจาก declaration เดียวกันอยู่ใน cause เดียว แม้เป็นคนละ element หรือคนละกลุ่ม ส่วน finding ที่ค่าเท่ากันแต่มาจากคนละ declaration แยก cause กัน
- **ไม่แตะหน้า:** ตัวตรวจอ่านอย่างเดียว DOM และ CSS ของหน้าไม่เปลี่ยนระหว่างตรวจ
- **รายงานบอกว่าแก้ที่ไหน:** HTML และ JSON ตรงกัน มีรายการจุดแก้ (cause) ก่อนกลุ่มและรายละเอียดต่อหน้า
- **M1–M3 ไม่ถดถอย:** test เดิมผ่านครบ finding id และ group id บน staging M3 เท่าเดิม

ความคืบหน้าวัดจาก Checkpoint CP0–CP9 เท่านั้น

## Scope

M4 เพิ่มชั้น root cause บน finding ที่ตัวตรวจจาก M3 หาได้แล้ว ไม่แก้วิธีวัด กฎ coverage หรือการจัดกลุ่มของ M3 สิ่งที่ไม่อยู่ใน In ถือว่าอยู่นอกขอบเขต

**In scope**

- root cause ของ property height ต่อ finding (status fail) เท่านั้น check ที่ pass ไม่ต้องมี
- CSS ที่ browser ได้รับจริง: ไฟล์ .css ที่ลิงก์ไว้, บล็อก \<style> ใน HTML, style attribute และค่าจาก custom property (var())
- หน้าจริง 4 หน้าบน staging M4 ชุดใหม่ (ไม่แก้ staging M3) ที่ seed ต้นเหตุหลายชนิดตามตารางใน Tasks
- answer key ต่อหน้าที่เพิ่ม rootCause บนทุกจุดผิด และ sha256 ของ stylesheet ที่อ้างถึง
- สคริปต์ทดลองปิด declaration (counterfactual) ที่แยกจากตัวตรวจ
- รายงาน v4: rootCause ต่อ finding และ causes\[\] ข้ามหน้า
- งานค้างจาก M3: CP9 ต้องมี Reviewer อิสระ (ไม่ใช่ Claude) พร้อม log ดิบ

**Out of scope (milestone ถัดไป)**

- สร้าง patch หรือแก้ CSS ให้เอง รายงานบอกแค่ตำแหน่งและ declaration ที่ถูกทับ
- source map และ CSS ก่อน build (Sass, Tailwind, CSS-in-JS) รายงานชี้ไฟล์ตาม URL ที่ browser ได้รับ ไม่แปลงเป็น path ใน repo
- stylesheet จาก origin อื่น, หลาย viewport, dark mode, crawl, หน้า login, รันหลายหน้าพร้อมกัน
- property อื่นนอกจาก height, กฎอื่น, อนุมาน variant
- iframe และ shadow root ยังเป็น not scanned ตาม M2
- web font จริง (staging ยังใช้ system font ตาม M3)

## สัญญาที่เพิ่มจาก M3

สัญญาของ M3 (manifest, สถานะต่อหน้า, การจัดกลุ่ม, exit code) ใช้ต่อทั้งหมด ส่วนนี้กำหนดเฉพาะ root cause ถ้า Sol จะเปลี่ยนข้อใด ให้เสนอใน comment ก่อนเขียนโค้ด

**1. วิธีหา cause**

- หลังวัดตาม M3 แล้ว ใช้ Chrome DevTools Protocol บนหน้าเดิม: CSS.getMatchedStylesForNode, CSS.getComputedStyleForNode และ header ของ stylesheet (sourceURL, startLine, startColumn, isInline, isConstructed)
- หา declaration ที่ชนะใน cascade ของ height ตามลำดับ origin, !important, @layer, specificity และลำดับในไฟล์ ข้าม declaration ที่ parse ไม่ผ่าน
- ค่าของ declaration ที่ชนะ (หลังแทน var()) ต้องตรง computed height ถ้าไม่ตรง ไม่เดา ให้เป็น unattributed: cascade\_mismatch
- ตัวตรวจอ่านอย่างเดียว ห้ามเรียกคำสั่งที่แก้ DOM หรือ CSS ในช่วงตรวจ
- หา cause ไม่ได้ไม่ทำให้หน้า error: finding ได้ unattributed พร้อมเหตุผล exit code ตาม M3

**2. ชนิด cause (kind)**

| kind | เมื่อไหร่ | จุดที่ชี้ (anchor) |
| --- | --- | --- |
| declared | กฎในไฟล์ .css หรือ \<style> ตั้ง height เป็นค่าความยาว | declaration height ที่ชนะ |
| inline-style | style attribute ตั้ง height บอกด้วยว่า attribute นั้นอยู่ใน HTML ที่ server ส่งมา (inHtmlSource: true) หรือ script ใส่ทีหลัง (false) | style attribute ของ element |
| content-derived | height ที่ชนะเป็น auto จากกฎ author ความสูงมาจาก padding, border, line-height และ font-size | declaration height: auto พร้อม contributors ต่อ property |
| min-max | min-height หรือ max-height บีบค่าจนไม่เท่า height ที่ตั้ง | declaration min-height หรือ max-height ที่ชนะ |
| unattributed | หาไม่ได้หรือไม่แน่ใจ reason หนึ่งใน constructed\_stylesheet, cross\_origin, no\_author\_height, cascade\_mismatch, cdp\_error | ไม่มี |

**3. ตำแหน่งที่รายงาน**

- url = path ของไฟล์ที่ browser ได้รับเทียบกับ baseUrl เช่น /styles.css สำหรับ \<style> ใน HTML ใช้ path ของหน้า
- line และ column นับจาก 1 ชี้ต้น declaration ในไฟล์ที่ server ส่งมา รวม startLine ของ \<style> แล้ว (CDP นับจาก 0 และนับใน stylesheet)
- บันทึก selector, declaration ตามที่เขียนในไฟล์, specificity, important, บริบท @media / @layer / @supports และ varChain (ตำแหน่งที่นิยามทุก custom property ที่ใช้)
- overridden = declaration height อื่นที่ match แต่แพ้ เรียงตาม cascade เพื่อให้เห็นกฎ 40px ที่ถูกทับ เป็นข้อมูล ไม่ใช่คำแนะนำการแก้
- stylesheets\[\] ในรายงาน = url และ sha256 ของทุกไฟล์ที่ถูกอ้าง

**4. Cause id และการรวม**

- cause id = c\_ + 12 หลักแรกของ sha256 จาก kind, url, line, column, property สำหรับ inline-style ใช้ kind, url ของหน้า, selector ของ finding, property
- finding ทุกตัวที่ชี้ declaration เดียวกันอยู่ใน cause เดียว ไม่ว่าอยู่กลุ่มไหน กลุ่มของ M3 คงเดิม กลุ่มหนึ่งมีได้หลาย cause ถ้าคนละหน้าถูกทับต่างกัน
- finding ที่ unattributed ไม่เข้า cause ใด และนับใน summary.causes.unattributed

**5. Answer key ต่อหน้า**

รูปแบบ M3 ที่ answer-keys/m4/\<pageId>.json เพิ่ม stylesheets (url → sha256) และบนทุกจุดผิด: rootCause { kind, url, line, selector, property, declaration } และ causeKey จุดผิดที่ causeKey เดียวกันคาดว่าอยู่ cause เดียว ตัวตรวจห้ามอ่าน key เหมือน M3

**6. รายงาน v4**

- report.json: schemaVersion "4", rootCause บนทุก finding, causes\[\] (id, kind, anchor, occurrences ที่มี pageId, findingId, groupId), stylesheets\[\], summary.causes (total, ต่อ kind, unattributed)
- report.html: ภาพรวมต่อหน้า → จุดแก้ (causes พร้อม file:line, selector, declaration ที่ถูกทับ) → กลุ่มข้ามหน้า → สรุปค่า → รายละเอียดต่อหน้า
- ลำดับ causes ตาม cause id ลำดับ occurrences ตาม pageId แล้ว findingId ฟิลด์ที่ตัดออกตอนเทียบผลรันซ้ำยังเป็น 3 ฟิลด์เดิม

## Tasks

ทำตามลำดับ แต่ละงานผูกกับ CP ที่ปิดมัน งานที่ 2 เป็นของเจ้าของหน้า Sol เตรียมเครื่องมือให้แต่ไม่กรอก answer key เอง

1. **ฐานจาก M3 (CP0)** — branch m4 แตกจาก 8f3f331 คง pin เวอร์ชันเดิม test 23/23 ต้องผ่านก่อนแก้โค้ด และ config M3 ต้องยังได้ report v3 เหมือน evidence/m3/CP2 ทุกไบต์หลัง normalize
2. **Staging M4 และ answer key (CP1, เจ้าของหน้า)** — สร้าง staging/workshop-m4/ ตามตารางด้านล่าง ตรึง site version ก่อนทำ key เจ้าของหน้าวัดความสูงและเปิด Styles pane ใน DevTools เพื่ออ่าน file:line ของทุกจุดผิดเอง แล้วลงนามก่อนรันตัวตรวจ
3. **Schema และ validator (CP1)** — config v4 และ key M4 validator ตรวจว่า sha256 ตรงไฟล์ที่ server ส่ง, บรรทัดที่ key ชี้มี declaration นั้นจริง, ทุกจุดผิดมี rootCause และ causeKey เดียวกันชี้จุดเดียวกัน
4. **ตัวหา cause (CP2)** — ตามสัญญาข้อ 1–3 พร้อม fixture ทุก kind และทุก reason ของ unattributed และ test ที่ยืนยันว่า DOM และ stylesheet text ก่อนและหลังตรวจเหมือนกัน
5. **เทียบกับ key (CP3)** — compare-answer-keys-m4.mjs พิมพ์ผล M3 เดิม (TP / FP / FN, กลุ่ม) บวก cause ต่อ finding: ถูก, ผิด, หาไม่ได้
6. **รวม cause (CP4)** — สคริปต์เทียบพิมพ์ causes ที่ได้เทียบกับที่คาดจาก causeKey พร้อมรวมผิดและแยกผิด
7. **ทดลองปิด declaration (CP5)** — scripts/counterfactual-m4.mjs แยกจากตัวตรวจ: ต่อ cause เปิดหน้าใหม่ ปิด anchor ด้วย CSS.setStyleTexts (หรือลบ height ออกจาก style attribute) แล้ววัดทุก check ใหม่ด้วยวิธีเดียวกับ M3
8. **ตำแหน่งชี้จริง (CP6)** — สคริปต์ดาวน์โหลดไฟล์จาก server เอง ตรวจว่า url:line:column ของทุก anchor เป็น declaration ที่รายงานบอก อยู่ในกฎที่มี selector นั้น และ sha256 ตรง stylesheets\[\]
9. **รายงาน v4 (CP7)** — schema "4", HTML ตามลำดับในสัญญา ขยาย verify-report.mjs ให้คำนวณ causes และ summary.causes ใหม่จาก finding
10. **รันซ้ำและลำดับหน้า (CP8)** — 3 รอบบน site version เดียวกัน และ order-check ของ M3 ต้องยังผ่านพร้อม causes
11. **ส่งมอบ (CP9)** — README ส่วน M4, หลักฐานใน evidence/m4/, commit ที่ระบุชัด และคำสั่งสำหรับ Reviewer ที่ evidence/m4/CP9/README.md

**ชุดกรณีบน staging M4 (สร้างแล้ว รอเจ้าของวัดและลงนาม)**

คัดลอก 4 หน้าจาก staging M3 ไปที่ staging/workshop-m4/ รันที่ port 4177 app-version = workshop-m4-local-v1 ทุกจุดผิดสูง 38px และกลับเป็น 40px เมื่อปิด anchor เพราะกฎฐาน input\[data-ds="input"\]\[data-size="regular"\] { height: 40px } ยังอยู่

| causeKey | kind | ต้นเหตุที่ seed | จุดผิด (หน้า) | พิสูจน์อะไร |
| --- | --- | --- | --- | --- |
| header-search | declared | /styles.css .site-header input\[…\] { height: 38px } (เดิมจาก M3) | #site-search (register, schedule, contact) | กลุ่มเดียว cause เดียว 3 หน้า |
| email-id | declared | /styles.css #email\[…\] { height: 38px } (เดิมจาก M2) | #email (register) | กฎระดับ id |
| subscribe | declared + var() | /styles.css .subscribe-form input\[…\] { height: var(--control-h-compact) } โดย :root { --control-h-compact: 38px } | #reminder-email (schedule), #newsletter-email (faq) | สอง element สองกลุ่มรวมเป็น cause เดียว และ varChain |
| contact-email | declared | /contact.css ใน @media (min-width: 1024px) #contact-email { height: 38px } | #contact-email (contact) | ไฟล์ที่สอง, บริบท @media ค่าเท่า #email แต่ต้องแยก cause |
| organization | content-derived | /styles.css #organization { height: auto; line-height: 20px; padding-block: 8px } กับ border ที่วาดจริง 1px = 38px | #organization (register) | contributors ต่อ property |
| contact-phone | inline-style | style="height: 38px" ใน contact.html | #contact-phone (contact) | inHtmlSource: true |

ตามเจตนา: finding 9 รายการ (register 3, schedule 2, faq 1, contact 3), กลุ่ม 7, cause 6 กรณีที่ต้องพิสูจน์แต่ไม่ควรอยู่บนหน้าจริงให้อยู่ใน fixture: \<style> ใน HTML, style ที่ script ใส่ (inHtmlSource: false), !important ชนะกฎที่เจาะจงกว่า, @layer, min-max, constructed stylesheet, stylesheet จาก origin อื่น และ height: auto ที่มาจาก UA เท่านั้น (no\_author\_height)

สร้างแล้ว 14 พ.ย. 2026 บน branch m4 (commit 3a565d6): staging/workshop-m4/ และ staging/serve-workshop-m4.mjs ส่วน staging M2 และ M3 ไม่ถูกแก้ PM วัดด้วย CDP box model ที่ 1280×800 @1x แล้ว จุดผิดทั้ง 9 จุดสูง 38px input regular ตัวอื่นสูง 40px ไม่มี console error ไม่มี iframe หรือ shadow root และทุกหน้าอ่าน version ได้ workshop-m4-local-v1 เมื่อลบ height ของแต่ละ cause ทีละตัวใน CSSOM จุดผิดของ cause นั้นกลับเป็น 40px และ input ตัวอื่นไม่เปลี่ยน ครบทั้ง 6 cause

ข้อสังเกต: กรณี organization ออกแบบไว้ที่ padding 7.5px แต่วัดได้ 37px เพราะ Chromium วาด border 1.5px เป็น 1px ที่ DPR 1 จึงปรับเป็น 8px ความสูงแบบ content-derived จึงขึ้นกับ DPR และ contributors ต้องรายงานค่า border ที่ใช้จริง ไม่ใช่ค่าที่เขียนใน CSS

## Checkpoints

ความคืบหน้าของ M4 = จำนวน CP ที่สถานะ “ผ่าน” CP ผ่านเมื่อเกณฑ์ทุกข้อเป็นจริง และ Reviewer เปิดหลักฐานเองแล้ว ไม่มีผ่านบางส่วน

| CP | ต้องพิสูจน์ | เกณฑ์ผ่าน | สถานะ |
| --- | --- | --- | --- |
| CP0 | ฐานจาก M1–M3 ไม่ถดถอย | test เดิมผ่านทั้งหมดบน branch m4 เวอร์ชันเท่าเดิม config M3 ได้ report v3 เหมือน evidence/m3/CP2 หลัง normalize | ยังไม่เริ่ม |
| CP1 | staging และ key ถูกตรึงไว้ | key ทุกหน้าผ่าน validator, sha256 ตรงไฟล์ที่ server ส่ง, ลงนามก่อนรันตัวตรวจ, ครบทุกแถวในตารางกรณี | ยังไม่เริ่ม |
| CP2 | ตัวหา cause อ่านอย่างเดียวและไม่เดา | fixture ทุก kind และทุก reason ได้ผลตามคาด, DOM และ stylesheet text ก่อนและหลังตรวจเหมือนกันทุกไบต์, cascade\_mismatch ไม่ถูกแปลงเป็นคำตอบ | ยังไม่เริ่ม |
| CP3 | ชี้ถูก | ผล M3 เดิมยังเป็น FP 0 / FN 0 และทุก finding มี kind, url, line, selector, property ตรง key ชี้ผิด = 0 unattributed = 0 บนหน้าจริง | ยังไม่เริ่ม |
| CP4 | รวมจุดแก้ถูก | causes ตรงกับที่คาดจาก causeKey รวมผิด = 0 แยกผิด = 0 subscribe เป็น cause เดียวข้ามสองกลุ่ม #email กับ #contact-email อยู่คนละ cause group id และ finding id เท่าตอนไม่มี cause | ยังไม่เริ่ม |
| CP5 | ปิดแล้วหาย | ปิด anchor ของแต่ละ cause แล้วทุก finding ของ cause นั้นวัดได้ 40px และทุก check อื่นในหน้าค่าเดิม ทั้ง 6 cause | ยังไม่เริ่ม |
| CP6 | ตำแหน่งชี้ไฟล์จริง | ทุก anchor ที่ url:line:column ในไฟล์ที่ดาวน์โหลดเองเป็น declaration และ selector ตามรายงาน, sha256 ตรง | ยังไม่เริ่ม |
| CP7 | รายงาน v4 ตรงกัน | report.json ผ่าน schema v4 verifier ยืนยันทุกฟิลด์และคำนวณ causes ใหม่ได้ตรง แก้ค่าใน causes หรือ rootCause แล้ว verifier ต้อง fail | ยังไม่เริ่ม |
| CP8 | รันซ้ำและสลับลำดับได้ผลเดิม | 3 รอบ: JSON ที่ normalize แล้วเหมือนกันทุกไบต์ pixel diff = 0 ลำดับกลับด้านได้ causes เดียวกัน | ยังไม่เริ่ม |
| CP9 | คนอื่นรันตามได้ | Reviewer ที่ไม่ใช่ Claude clone commit ที่ระบุ ได้ finding id, groups และ causes เดียวกัน เปิด Styles pane ใน DevTools ยืนยัน file:line เองอย่างน้อยหนึ่งจุดต่อ cause log ดิบอยู่ใน evidence/m4/CP9/reviewer-clean-clone/ | ยังไม่เริ่ม |

เมื่อแก้โค้ดหลัง CP ใดผ่านแล้ว ต้องรัน test ของ CP ที่ผ่านแล้วซ้ำ รวม test ของ M1–M3 ถ้า site version หรือ stylesheet ใดเปลี่ยนระหว่าง M4 ต้องทำ key ใหม่ทุกหน้าและตรวจ CP1–CP8 ซ้ำ

## หลักฐานที่ Reviewer ต้องขอดู

ทุกชิ้นอยู่ใน evidence/m4/\<CP>/ สร้างจากคำสั่งที่บันทึกไว้ และสร้างซ้ำได้บนเครื่อง Reviewer Reviewer เปิดไฟล์หลักฐานเอง ไม่ตัดสินจากคำสรุปของคนอื่น

| CP | หลักฐานที่ขอ | Reviewer ตรวจอะไร |
| --- | --- | --- |
| CP0 | log ของ npm test ก่อนแก้โค้ด, npm run versions, diff ของ report M3 กับ evidence/m3/CP2 | test ผ่านครบ, diff ว่าง |
| CP1 | key ทุกหน้าที่ลงนาม, ภาพ Styles pane ที่เจ้าของใช้อ่าน file:line, ผล validator, ตารางว่ากรณีไหนอยู่หน้าไหน | เวลาลงนามอยู่ก่อน log การรันครั้งแรก, ผู้ลงนามไม่ใช่ผู้เขียนตัวตรวจ (หรือมีบันทึกข้อยกเว้น) |
| CP2 | output ของ fixture ทุก kind และ reason, test การไม่แก้หน้า | kind และ reason ตรงคาด hash ก่อนและหลังเท่ากัน |
| CP3 | output ของ compare-answer-keys-m4.mjs ต่อหน้าและรวม | เปิด Styles pane เทียบ file:line กับรายงานอย่างน้อยหนึ่งจุดต่อ kind |
| CP4 | causes จาก report.json, output สคริปต์เทียบ cause | subscribe รวมสองกลุ่ม, #email กับ #contact-email แยกกัน |
| CP5 | log ของ counterfactual-m4.mjs: ค่าก่อนและหลังปิดทุก check ต่อ cause | ปิด anchor เองใน DevTools (เอาติ๊กออก) อย่างน้อยสอง cause แล้วเห็น 40px |
| CP6 | output สคริปต์ตรวจตำแหน่ง, sha256 ของทุก stylesheet | เปิดไฟล์ที่บรรทัดนั้นเอง |
| CP7 | report.html + ภาพหน้า HTML, output verifier, ผลการแก้ค่า | ส่วนจุดแก้ใน HTML ตรง JSON, แก้ค่าแล้ว verifier จับได้ |
| CP8 | out dir 3 รอบ, diff JSON ที่ normalize, pixel diff, ผลสลับลำดับ | diff ว่าง ทุกรอบ complete |
| CP9 | commit สำหรับ clone, log ดิบของ Reviewer เอง, reviewer-sign-off.md | ผลเท่ากัน, log ดิบอยู่ใน commit ไม่ใช่แค่ใบสรุป |

## ความเสี่ยง คำถามเปิด และ Definition of Done

M4 จบเมื่อ CP0–CP9 สถานะ “ผ่าน” ครบ 10 ข้อ Reviewer ที่ไม่ใช่ Claude ลงนามจากการเปิดหลักฐานเองพร้อม log ดิบ และบันทึก commit, site version และรายชื่อหน้าที่ใช้ตัดสินไว้ใน doc นี้ ถ้าไม่มี Reviewer อิสระอีก M4 จะปิดได้แค่แบบมีข้อยกเว้นเหมือน M3

**ความเสี่ยงและทางกัน**

- **คำนวณ cascade ผิด** — CDP ส่งกฎที่ match มาแต่ไม่บอกตัวที่ชนะ กรณี @layer, !important และ specificity ของ :is() / :where() พลาดง่าย ทางกันคือเทียบกับ computed height (cascade\_mismatch) และทดลองปิดจริงใน CP5
- **เลขบรรทัดเลื่อน** — CRLF, BOM หรือแก้ไฟล์ทำให้ line ไม่ตรง นับจากไฟล์ที่ server ส่งเท่านั้น ตรึง sha256 ใน key และให้ .gitattributes คุม staging/\*\* เป็น LF ต่อจาก M3
- **จุดแก้จริงอาจไม่ใช่ anchor** — ถ้าค่ามาจาก var() คนแก้อาจแก้ที่ตัวแปร รายงานจึงแสดง varChain แต่ไม่แนะนำว่าควรแก้ที่ไหน
- **ปิดแล้วกระทบ check อื่น** — บนเว็บจริงกฎหนึ่งอาจคุม element ที่ pass ด้วย CP5 ใช้เกณฑ์ “ไม่เปลี่ยน” กับ staging ที่ออกแบบไว้ สคริปต์ต้องพิมพ์ check ที่เปลี่ยนทุกตัวแทนที่จะซ่อน
- **ตัวตรวจแก้หน้าโดยไม่ตั้งใจ** — แยก counterfactual เป็นสคริปต์คนละไฟล์ และ test ใน CP2 เทียบ hash ก่อนและหลังตรวจ
- **ความเป็นอิสระต่ำเหมือน M3** — ถ้าผู้เขียนตัวตรวจ seed ต้นเหตุและลงนาม key เอง key จะยืนยันได้แค่เจตนา ไม่ใช่การอ่านอิสระ ต้องตอบคำถามเปิดข้อ 1 และ 2 ก่อนเริ่ม CP1

**คำถามเปิด (ตอบก่อนเริ่ม CP1)**

1. ใครวัดและลงนาม key ทั้ง 4 หน้า รวม rootCause (ใน M3 Claude ลงนามแทน admin)
2. ใครเป็น Reviewer ของ CP9 ที่ไม่ใช่ Claude
3. M4 ให้ Sol ทำ หรือ Claude ทำแทน Sol เหมือน M3
4. กรณี var() ให้ anchor เป็น declaration height (ตาม brief นี้) หรือตำแหน่งที่นิยามตัวแปร
5. ให้สร้าง staging M4 ตามตารางกรณีใน Tasks หรือปรับก่อน

ตอบแล้ว (ข้อ 5): เจ้าของโปรเจกต์ให้สร้าง staging M4 ตามตารางกรณีใน Tasks ปรับเฉพาะ padding ของ organization จาก 7.5px เป็น 8px
