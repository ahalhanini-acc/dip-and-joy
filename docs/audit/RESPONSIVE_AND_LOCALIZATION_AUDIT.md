# Responsive & Localization Audit (Section 22)

## Executed (browser walk)
| Check | Result |
|---|---|
| Six viewports 360×800, 390×844, 768×1024, 1024×768, 1366×768, 1920×1080 (10 key routes, Arabic) | **0 px horizontal overflow on every visit** |
| Arabic → `dir="rtl"`, English → `dir="ltr"` | correct on all 137 visits |
| Language switch | English walk loaded with `en` and showed English titles on all 39 routes |
| Missing translations visible as raw keys | none seen in page titles (all 78 titled pages showed real text) |
| Mobile navigation | sidebar collapses to a hamburger button at 360/390 px (screenshot); menu not opened by the walk; order wizard readable at 360 px (`ar-360x800-_orders_new.png`) |
| Date/time | dashboard shows `2026/11/28، 9:46 ص` (Asia/Amman) |

## Findings
- **DJ-AUDIT-0031 (P3)**: CSP blocks one inlined font subset on every page → some glyphs fall back to a system font.
- **DJ-AUDIT-0032 (P3)**: mixed numeral systems on the dashboard card (Latin "22" next to Arabic-Indic "٢٤").
- FE-18 (P3, read): several default dates use the UTC date instead of Asia/Amman → between 00:00 and 03:00 Amman time the default is "yesterday".
- FE-27/28/29 (P3, read): a non-existent translation family on the reports page, a few hard-coded strings, toast messages reusing the wrong keys.
- Locale files: 1,747 keys each, exact parity; all 93 backend error codes translated (read; product i18n test passes).
- Currency formatting JOD 3 decimals: verified in API amounts (`250.000`, `125.000`); on-screen money formatting not specifically asserted.

## Not executed
Arabic PDF rendering (quotation print page not opened), calendar layouts at every viewport, dialogs/dropdowns in RTL, Arabic input in every form (Arabic name accepted by the API — S-security), screen-reader/accessibility audit.
