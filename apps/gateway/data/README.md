# ICD-10-CM codes

`icd10cm-codes-2026.txt.gz` is `icd10cm_codes_2026.txt` from the CMS "2026 Code Descriptions in Tabular Order" file
(https://www.cms.gov/files/zip/2026-code-descriptions-tabular-order.zip), gzipped. It lists every billable
ICD-10-CM code for fiscal year 2026 (October 1, 2025 to September 30, 2026), one per line: the code without its
dot, spaces, then the description. ICD-10-CM is in the public domain.

Each October, replace it with the new year's file and change the file name in `src/server.ts`.
