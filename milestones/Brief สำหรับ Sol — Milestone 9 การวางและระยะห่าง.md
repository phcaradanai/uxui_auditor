# Brief สำหรับ Sol — Milestone 9: การวางและระยะห่าง

22 พ.ย. 2026 · ร่างโดย Claude ตาม [แผน M6–M10](แผน%20—%20ตรวจและแก้ได้ทุกส่วนของเว็บ%20(M6–M10).md) · ใช้ค่าเริ่มต้นที่เจ้าของยืนยันแล้ว

## Goal

M9 ต้องพิสูจน์ว่าตัวตรวจตรวจ**ความสัมพันธ์ระหว่างกล่อง**ได้ ไม่ใช่แค่ค่าของกล่องเดียว และชี้ได้ว่า margin, gap หรือ padding ตัวไหนสร้างระยะนั้น พร้อมเสนอวิธีแก้ที่ลองแล้วด้วยกลไกของ M7

- **กลุ่ม:** กล่องที่ตรวจร่วมกัน มาจาก 3 ทาง
  - ลูกโดยตรงของ flex หรือ grid container เดียวกันที่เป็น component ที่จัดประเภทแล้ว
  - ช่องในฟอร์มเดียวกัน (label กับ control ที่ผูกกันด้วย `for` หรือครอบกัน)
  - selector ที่ config กำหนดเอง (`layout.groups[]`)
- **กฎ (catalog v3 ส่วน `layout`):**

  | กฎ | วัดอะไร | ค่าเริ่มต้น |
  | --- | --- | --- |
  | `align-left` | ขอบซ้าย border box ของสมาชิกในกลุ่มแนวตั้งเท่ากัน | ค่าเผื่อ 0.5 px |
  | `row-height` | ความสูง border box ของสมาชิกในแถวเดียวกันเท่ากัน | ค่าเผื่อ 0.5 px |
  | `gap` | ระยะจากขอบล่าง (หรือขวา) ของกล่องหนึ่งถึงขอบบน (หรือซ้าย) ของกล่องถัดไป เท่ากับค่าในกฎ | เช่น ช่องในฟอร์ม 16 px, ปุ่มในแถว 8 px |
  | `label-baseline` | baseline บรรทัดแรกของ label ตรงกับ baseline ข้อความในช่องที่อยู่แถวเดียวกัน | ค่าเผื่อ 1 px |
  | `touch-target` | Button, Switch และ Link ที่ไม่ได้อยู่ในบรรทัดข้อความ อย่างน้อย 24×24 ทุก viewport ตาม WCAG 2.2 AA (2.5.8) และ 44×44 บน mobile ในส่วนที่ catalog ระบุด้วย selector | ข้อยกเว้นระยะห่าง: เล็กกว่า 24 ได้ถ้าวงกลม 24 px ที่ศูนย์กลางไม่ทับวงของตัวอื่น · checkbox และ radio ไม่วัด เพราะ label ที่ผูกกันก็กดได้ · 44 จำกัดด้วย selector เพราะ control มาตรฐานของ design system สูง 40 |
  | `text-overflow` | ข้อความล้นกล่องที่ไม่ได้ตั้งใจให้ scroll (`scrollWidth` หรือ `scrollHeight` เกิน client box และ overflow เป็น visible) | |
  | `page-scroll` | หน้ามี scroll แนวนอนบน mobile (`scrollWidth > innerWidth`) และบอก element ที่ยื่นเกิน | |
  | `overlap` | component ที่จัดประเภทแล้ว และกล่องที่ catalog ระบุด้วย selector (เช่น badge) ทับกัน ไม่นับ ancestor และ descendant และคู่ที่ config ระบุว่าตั้งใจซ้อน | ทับเกิน 1 px |

- **ต้นเหตุ:** ระยะหนึ่งแยกเป็นส่วนประกอบได้ แต่ละส่วนชี้ declaration ที่ชนะ
  - `margin-bottom` ของตัวบน, `margin-top` ของตัวล่าง, `row-gap` หรือ `column-gap` ของ parent, padding และ border ของ wrapper ที่อยู่ระหว่างกลาง
  - **margin collapse:** ใน block flow margin ที่ติดกันรวมเป็นค่าที่มากกว่า ไม่ใช่ผลบวก ส่วนใน flex และ grid ไม่ collapse ตัวตรวจต้องบอกว่าส่วนไหนถูกนับ
  - ผลรวมของส่วนที่ถูกนับต้องเท่ากับระยะที่วัดได้ ถ้าไม่เท่าให้เป็น `unattributed` พร้อมเหตุผล ห้ามเดา
  - ความสูงต่างกันในแถว ใช้ต้นเหตุแบบ M6 ของ height แต่ละตัว
  - touch target ที่เล็กไป ใช้ต้นเหตุของ width และ height แบบ M6
- **พิสูจน์ต้นเหตุ:** ลบหรือเปลี่ยนแต่ละ declaration ที่ถูกนับด้วย `CSS.setStyleSheetText` แล้วระยะต้องเปลี่ยนตามที่ key บอก
- **วิธีแก้:** ใช้ M7 เปลี่ยนค่าส่วนที่ทำให้ระยะผิด โดยใช้ token spacing ที่ชื่อสื่อความหมาย (`--space-*`) ก่อนตัวเลข แล้วลองทุกหน้า × viewport ว่าไม่กระทบ check อื่น (รวม check ของ M6 และ M8)
- **ไม่ถดถอย:** รายงาน v3–v7 และ fixes.json ของ M7 และ M8 ไม่เปลี่ยน

## Scope

**In scope**

- **catalog v3:** เท่ากับ v2 และเพิ่ม `layout.groups[]` (selector หรือชนิดกลุ่ม, ทิศทาง, กฎ, ค่า, ค่าเผื่อ) และ `layout.page[]` (touch target, page scroll, overflow, overlap พร้อม viewport ที่ใช้)
- **config v8:** เท่ากับ v7 ที่อ้าง catalog v3 ส่วน v7 เดิมไม่เปลี่ยน
- **รายงาน v8:**
  - check ของ layout มี `group` (สมาชิกและกล่องของแต่ละตัว), `measure` (ค่าที่วัด) และ `parts` (ส่วนประกอบของระยะพร้อม cause ของแต่ละส่วน และบอกว่าถูกนับหรือ collapse)
  - verifier คำนวณระยะ ความสูง ขอบ และ overlap ใหม่จากกล่องที่บันทึกไว้
- **หน้า Run:**
  - ข้อความเช่น "ระยะระหว่าง #email กับ #phone · วัดได้ 12 px · เกณฑ์ 16 px · margin-bottom 12px ที่ /pages.css:40 (margin-top 8px collapse)"
  - เส้นบอกระยะบน stage ระหว่างสองกล่อง และกรอบ touch target
- **staging M9:** สำเนา staging M8 ที่ยังไม่แก้ แล้วเพิ่มกรณีตามตาราง

**Out of scope:** dark mode, animation, การจัดแนวแบบ subpixel ที่น้อยกว่าค่าเผื่อ, การ reflow ตาม zoom ของ browser, element ทั่วไปที่ไม่ใช่ component (M10)

## กรณีบน staging M9

| กรณี | สิ่งที่พิสูจน์ |
| --- | --- |
| ช่องในฟอร์มห่างกัน 12 px จาก `margin-bottom: 12px` แทน 16 | gap และต้นเหตุ margin |
| ช่องหนึ่งมี `margin-top: 8px` collapse กับ `margin-bottom: 16px` ของตัวบน | margin collapse นับเฉพาะตัวที่ชนะ ไม่ใช่ผลบวก |
| ปุ่มในแถวใช้ `gap: 6px` แทน 8 | gap ของ flex และต้นเหตุที่ parent |
| ปุ่มกับช่องค้นหาในแถวเดียวกันสูง 40 กับ 36 | row-height |
| label เลื่อนลง 3 px จาก `padding-top: 3px` | label-baseline |
| ช่องหนึ่งเยื้องขวา 4 px จาก `margin-left: 4px` | align-left |
| ปุ่ม icon 32×32 บน mobile | touch-target 44 บน mobile แต่ผ่าน 24 |
| ปุ่มเล็ก 20×20 สองปุ่มชิดกัน | touch-target 24 และข้อยกเว้นระยะห่างไม่ผ่าน |
| ข้อความในปุ่มยาวเกินความกว้างที่ตั้งไว้ | text-overflow |
| แถบรูปกว้าง 420 px บน mobile 375 | page-scroll พร้อม element ที่ยื่นเกิน |
| badge ที่ `position: absolute` ทับปุ่ม | overlap |
| ช่องที่ห่างกัน 16 ถูกต้อง แต่มาจาก `gap` ของ grid | ต้นเหตุถูกต้องแม้ค่าผ่าน (ใช้ตรวจ counterfactual) |

## Checkpoints

ใช้โครงเดียวกับ M6 และ M8:

| CP | เรื่อง |
| --- | --- |
| CP0 | ฐาน: test เดิมผ่าน รายงาน v3–v7 และ fixes ของ M7 M8 เหมือนเดิมทุกไบต์ |
| CP1 | key ที่ลงนามโดย agent อิสระก่อนรันตัวตรวจครั้งแรก |
| CP2 | การจัดกลุ่มและการวัด (ขอบ ความสูง ระยะ baseline target overflow overlap) |
| CP3 | FP 0 / FN 0 ต่อกฎต่อ viewport |
| CP4 | cause และส่วนประกอบของระยะ รวม collapse |
| CP5 | ลบหรือเปลี่ยนแต่ละส่วนแล้วระยะเปลี่ยนตาม key |
| CP6 | ตำแหน่งของทุก anchor และผลรวมของส่วนที่ถูกนับเท่ากับระยะที่วัด |
| CP7 | รายงาน v8, verifier, tamper, วิธีแก้ที่ลองแล้วและ apply บนสำเนา, หน้า Run |
| CP8 | รันซ้ำและสลับลำดับ |
| CP9 | runner และ Reviewer |

## ความเสี่ยง

- **กลุ่มเดาผิด:** flex container ที่มีลูกต่างชนิดกัน เช่น label กับ input ทางกันคือจัดกลุ่มเฉพาะลูกที่เป็น component ชนิดเดียวกัน ส่วนกลุ่มอื่นต้องกำหนดใน config
- **baseline ของ input อ่านตรงไม่ได้:** คำนวณจาก content box และ metrics ของ font (`fontBoundingBoxAscent` ของ canvas) แล้วเทียบกับการวัดบน staging ใน key ถ้าต่างเกิน 0.5 px ให้เป็น unmeasurable
- **แก้ระยะแล้ว layout ส่วนอื่นเลื่อน:** เป็นเรื่องปกติ (ระยะเปลี่ยนแล้วกล่องข้างล่างเลื่อน) trial จึงเทียบ check ทั้งหมดและระยะของกลุ่มอื่น ไม่ใช่ตำแหน่งของทุกกล่อง
- **จำนวน check เพิ่มเร็ว:** จำกัดกลุ่มด้วย config และวัดกล่องครั้งเดียวต่อ element ต่อ viewport
