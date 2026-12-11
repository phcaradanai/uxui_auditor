# Brief สำหรับ Sol — Milestone 8: สถานะและสี

21 พ.ย. 2026 · ร่างโดย Claude ตาม [แผน M6–M10](แผน%20—%20ตรวจและแก้ได้ทุกส่วนของเว็บ%20(M6–M10).md)

## Goal

M8 ต้องพิสูจน์ว่าตัวตรวจตรวจสีและสถานะของ component ได้ ไม่ใช่แค่ขนาดในสถานะปกติ และชี้ต้นเหตุพร้อมเสนอวิธีแก้ด้วยกลไกเดียวกับ M6 และ M7

- **สี:** color, background-color, สีเส้นขอบ 4 ด้าน และ outline (สี ความหนา แบบ offset)
  - เทียบใน OKLab ด้วยค่าเผื่อ ΔE
  - ค่าในกฎเขียนเป็น hex หรือ token
- **สถานะ:** default, hover, focus-visible, active, disabled, checked และ invalid
  - **hover, focus-visible, active:** บังคับด้วย `CSS.forcePseudoState`
  - **disabled, checked, invalid:** ตรวจเฉพาะ element ที่อยู่ในสถานะนั้นจริงบนหน้า ไม่แก้ DOM
- **contrast ตาม WCAG 2.2:**
  - **ข้อความของ component:** อย่างน้อย 4.5:1 หรือ 3:1 สำหรับตัวใหญ่ (≥ 24 px หรือ ≥ 18.66 px และหนา ≥ 700)
  - **ส่วนที่ไม่ใช่ข้อความ:** อย่างน้อย 3:1 ได้แก่ เส้นขอบช่องกับพื้นรอบนอก และ focus ring กับพื้นรอบนอก
  - **พื้นหลัง:** หาโดยรวมสีพื้นของ ancestor ที่โปร่งใสจนเจอพื้นทึบ
  - **วัดไม่ได้:** ถ้าเจอรูปหรือ gradient ระหว่างทาง ให้เป็น unmeasurable พร้อมเหตุผล ไม่ใช่ pass
- **ต้นเหตุ:** ใช้ cascade reader ของ M6 ในสถานะที่บังคับ ได้ rule ที่มี `:hover` หรือ `:focus-visible` ถูกต้อง
  - contrast ที่ไม่ผ่านชี้ทั้งสีหน้าและสีพื้นที่ชนะ
- **วิธีแก้:** ใช้ M7 โดย token สีต้องชื่อสื่อความหมาย (color, ink, text, brand, surface, edge, bg)
  - contrast ที่ไม่ผ่านจะเสนอ token ที่ทำให้ผ่านและอยู่ใน palette
- **ไม่ถดถอย:** รายงาน v3–v6 และ fixes.json ของ M7 ไม่เปลี่ยน

## Scope

**In scope**

- **catalog v2:** กฎมี `state` (ค่าเริ่มต้น default) และ unit ใหม่ `color` ที่มี `tolerance` เป็น ΔE กฎ contrast เขียนเป็น `{ contrast: "text" | "border" | "focus", min }`
- **config v7:** เท่ากับ v6 ที่อ้าง catalog v2 ส่วน v6 เดิมไม่เปลี่ยน
- **รายงาน v7:**
  - check มี `state`
  - contrast check มี foreground, background, ratio และ `backgroundChain`
- **หน้า Run:**
  - ข้อความเช่น "hover · สีพื้น วัดได้ #2c5be0 · เกณฑ์ #1f45b3 · ΔE 0.06" และ "contrast 3.1:1 · ต้องการ 4.5:1"
  - แถบสีตัวอย่างสองสีวางเทียบกัน
- **staging M8:** สำเนา staging M7 ที่ยังไม่แก้ แล้วเพิ่มกรณีตามตาราง

**Out of scope:** dark mode, รูปและ gradient (รายงานเป็น unmeasurable), animation และ transition, การจัดแนว (M9)

## กรณีบน staging M8

| กรณี | สิ่งที่พิสูจน์ |
| --- | --- |
| ปุ่ม primary ตอน hover ใช้ `--brand` แทน `--brand-dark` | สถานะ hover และต้นเหตุใน rule `:hover` |
| ช่องกรอกมี `outline: none` ตอน focus-visible ไม่มี focus ring | focus-visible และ outline |
| ลิงก์ footer สีเทาอ่อนบนพื้นขาว contrast 2.9:1 | contrast ข้อความชี้ทั้งสองสี |
| เส้นขอบช่อง `#d9dde5` บนพื้นขาว contrast 1.3:1 | contrast ส่วนที่ไม่ใช่ข้อความ |
| ปุ่ม disabled ที่มีอยู่จริงบนหน้า ใช้ opacity 0.3 แทน 0.5 | สถานะ disabled ตรวจเฉพาะ element ที่ disabled จริง |
| checkbox ที่ checked ใช้ accent-color ผิด | สถานะ checked |
| การ์ดที่มีพื้นเป็น gradient | unmeasurable ไม่ใช่ pass |

## Checkpoints

ใช้โครงเดียวกับ M6:

| CP | เรื่อง |
| --- | --- |
| CP0 | ฐาน |
| CP1 | key ที่ลงนามโดย agent อิสระ |
| CP2 | สถานะและการวัดสี |
| CP3 | FP 0 / FN 0 ต่อสถานะต่อ property |
| CP4 | cause |
| CP5 | ลบ anchor แล้วสีเปลี่ยนตาม key |
| CP6 | ตำแหน่งและ selector ที่มี pseudo-class |
| CP7 | รายงาน v7, verifier, tamper และหน้า Run |
| CP8 | รันซ้ำและสลับลำดับ |
| CP9 | runner และ Reviewer |

## ความเสี่ยง

- **forcePseudoState ไม่เหมือนการ hover จริง 100%:** เช่น `:hover` ของ parent ไม่ถูกบังคับ ทางกันคือบังคับเฉพาะ element นั้น และบันทึกข้อจำกัดไว้
- **ΔE ระหว่าง sRGB ที่ปัดเศษ:** ใช้ค่าเผื่อเริ่มต้น 0.02 ใน OKLab
- **พื้นหลังโปร่งใสหลายชั้น:** รวมสีตามลำดับ alpha ถ้ามี `mix-blend-mode` หรือ filter ให้เป็น unmeasurable
