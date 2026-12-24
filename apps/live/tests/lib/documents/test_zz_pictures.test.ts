import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { renderDocument } from "@/lib/documents/render";
const STYLE = { name: "Northside Studio", logo: "", accent_color: "#006399", font: "inter", page_size: "A4", footer: "Northside Studio, Main Street 1" };
const out = "/tmp/claude-0/s/539268541680/scratchpad/swarm/scratch/sales-b/pdf/";
const base = { number: "PRO-0012", version: 1, title: "New website", language: "en", valid_until: "2027-01-21", client_name: "Riverside Coffee", sent_by: "Tess Hill", has_terms: true };
const A = { ...base, parts: [
 { id: "intro", title: "", html: "<p>Hi Cleo,</p><p>Here's what we talked about on Tuesday. You get a new site that's easy to change yourself.</p><ul><li><p>A shop for your coffee</p></li><li><p>Faster on phones</p></li></ul>" },
 { id: "included", title: "", html: "", sections: [{ name: "Website", text: "Everything people see.", lines: [{ name: "Design", text: "Two rounds of feedback" }, { name: "Homepage", text: "" }] }] },
 { id: "price", title: "", html: "", price: { shows: "lines", currency: "USD", per: null, months: null, open_hours: [{ name: "Copywriting", unit: "hour", price: "100.00", is_extra: false }], sections: [{ name: "Website", total: "10000.00", lines: [{ name: "Design", basis: "hours", detail: { quantity: "40", unit: "hour", price: "100.00", discount: "0" }, total: "4000.00" }, { name: "Homepage", basis: "fixed", detail: null, total: "6000.00" }, { name: "Copywriting", basis: "hours", detail: { quantity: null, unit: "hour", price: "100.00", discount: "0" }, total: null }, { name: "Meetings", basis: "included", detail: null, total: null }] }], subtotal: "10000.00", tax: { name: "VAT", percent: "21", note: "", amount: "2100.00" }, total: "12100.00", in_all: null } },
 { id: "dates", title: "", html: "", starts_on: "2027-02-01", ends_on: "2027-04-30", months: null },
 { id: "terms", title: "", html: "<p>Pay within 30 days.</p>" } ],
 acceptance: { name: "Cleo Park", email: "cleo@riverside.test", at: "2026-12-28T10:04:00+01:00", ip_address: "203.0.113.7", browser: "Firefox 140 on macOS", fingerprint: "9f2c".repeat(16), recorded_by: "" } };
const E = { ...base, title: "Care plan", parts: [ { id: "price", title: "", html: "", price: { shows: "lines", currency: "USD", per: "month", months: 12, open_hours: [{ name: "Care", unit: "hour", price: "98.76", is_extra: true }], sections: [{ name: "", total: "1234.50", lines: [{ name: "Care", basis: "fixed", detail: { quantity: "12.5", unit: "hour", price: "98.76", discount: "0" }, total: "1234.50" }] }], subtotal: "1234.50", tax: { name: "VAT 21%", percent: "21", note: "", amount: "259.25" }, total: "1493.75", in_all: { subtotal: "14814.00", tax: "3111.00", total: "17925.00" } } }, { id: "dates", title: "", html: "", starts_on: "2027-02-01", ends_on: null, months: 12 } ] };
it("draws", async () => {
  writeFileSync(out + "a.pdf", await renderDocument({ template: "proposal", language: "en", style: STYLE, data: A }));
  writeFileSync(out + "e.pdf", await renderDocument({ template: "proposal", language: "en", style: STYLE, data: E }));
});
