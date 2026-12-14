// Generates data/seats.json (raw, messy on purpose) and data/expected.json (hand-declared intent).
// Expected values are declared per seat here, NOT computed by lib/seat-rules.ts, so tests are a real check.
// Run: node scripts/generate-seats.ts
import { writeFileSync, mkdirSync } from "node:fs";

const AS_OF = "2026-12-14";
const AS_OF_MS = Date.parse(`${AS_OF}T00:00:00Z`);
const daysAgo = (n: number) => new Date(AS_OF_MS - n * 86_400_000).toISOString().slice(0, 10);
const tsDaysAgo = (n: number) => `${daysAgo(n)}T09:30:00Z`;

type Act = { date: string; prompts: number; accepted_suggestions: number; logins: number };
type Bucket = "unused" | "rarely_used" | "active";
type Section = "action" | "nudged" | "active" | "excluded";

// n distinct active days spread across the window (all within 0..28 days ago)
function spread(n: number, kind: "prompts" | "accepted" = "prompts", offset = 0): Act[] {
  const step = Math.max(1, Math.floor(29 / n));
  return Array.from({ length: n }, (_, i) => ({
    date: daysAgo(offset + i * step),
    prompts: kind === "prompts" ? 3 + (i % 5) : 0,
    accepted_suggestions: kind === "accepted" ? 2 : i % 2,
    logins: 1,
  }));
}
const on = (ago: number[], kind: "prompts" | "accepted" = "prompts"): Act[] =>
  ago.map((a) => ({
    date: daysAgo(a),
    prompts: kind === "prompts" ? 4 : 0,
    accepted_suggestions: kind === "accepted" ? 1 : 0,
    logins: 1,
  }));
const loginsOnly = (ago: number[]): Act[] =>
  ago.map((a) => ({ date: daysAgo(a), prompts: 0, accepted_suggestions: 0, logins: 2 }));

type Spec = {
  id: number;
  name: string;
  email: string;
  dept?: string | null;
  vendor: string;
  plan: string;
  cost?: unknown; // raw value written to JSON; omit key with `undefined` via costMissing
  costMissing?: boolean;
  intendedCost: number; // what the cost should be after cleaning/fallback
  start: string;
  onLeave?: unknown;
  onLeaveMissing?: boolean;
  activity: Act[];
  nudged?: number; // days ago
  expect: { bucket: Bucket; activeDays: number; section: Section; excluded?: "new_joiner" | "on_leave" };
  cases: string[];
};

const OLD = "2024-03-01";
const seats: Spec[] = [
  // ---- Multi-seat holders ----
  { id: 1, name: "Amara Okafor", email: "amara.okafor@example.com", dept: "Marketing", vendor: "Claude", plan: "team", cost: 30, intendedCost: 30, start: OLD,
    onLeave: false, activity: spread(10), expect: { bucket: "active", activeDays: 10, section: "active" }, cases: ["multi_seat_all_3_vendors"] },
  { id: 2, name: "Amara Okafor", email: " Amara.Okafor@example.com", dept: "Marketing", vendor: "OpenAI", plan: "team", cost: 30, intendedCost: 30, start: OLD,
    onLeave: false, activity: [], expect: { bucket: "unused", activeDays: 0, section: "action" }, cases: ["multi_seat_all_3_vendors", "email_mismatch_same_person"] },
  { id: 3, name: "Amara Okafor", email: "AMARA.OKAFOR@EXAMPLE.COM ", dept: "Marketing", vendor: "Copilot", plan: "m365", cost: 30, intendedCost: 30, start: OLD,
    onLeave: false, activity: on([3, 17]), expect: { bucket: "rarely_used", activeDays: 2, section: "action" }, cases: ["multi_seat_all_3_vendors", "email_mismatch_same_person"] },
  { id: 4, name: "Lukas Brandt", email: "lukas.brandt@example.com", dept: "Engineering", vendor: "OpenAI", plan: "enterprise", cost: 60, intendedCost: 60, start: OLD,
    onLeave: false, activity: spread(6), expect: { bucket: "active", activeDays: 6, section: "active" }, cases: ["multi_seat"] },
  { id: 5, name: "Lukas Brandt", email: "lukas.brandt@example.com", dept: "Engineering", vendor: "Claude", plan: "team", cost: 30, intendedCost: 30, start: OLD,
    onLeave: false, activity: loginsOnly([1, 4, 9, 15, 22]), expect: { bucket: "unused", activeDays: 0, section: "action" }, cases: ["multi_seat", "login_only"] },
  { id: 6, name: "Priya Raman", email: "priya.raman@example.com", dept: "Finance", vendor: "Copilot", plan: "m365", cost: 30, intendedCost: 30, start: OLD,
    onLeave: false, activity: spread(8), expect: { bucket: "active", activeDays: 8, section: "active" }, cases: ["multi_seat"] },
  { id: 7, name: "Priya Raman", email: "priya.raman@example.com", dept: "Finance", vendor: "Claude", plan: "enterprise", cost: 60, intendedCost: 60, start: OLD,
    onLeave: false, activity: on([40, 48, 55, 61]), expect: { bucket: "unused", activeDays: 0, section: "action" }, cases: ["multi_seat", "stale_activity_older_than_30d"] },
  { id: 8, name: "Mateo García", email: "mateo.garcia@example.com", dept: "Sales", vendor: "Claude", plan: "team", cost: 30, intendedCost: 30, start: OLD,
    onLeave: false, activity: on([2, 11, 20]), expect: { bucket: "rarely_used", activeDays: 3, section: "action" }, cases: ["multi_seat", "boundary_3_days_rarely", "non_ascii_name"] },
  { id: 9, name: "Mateo García", email: "mateo.garcia@example.com", dept: "Sales", vendor: "OpenAI", plan: "team", cost: 30, intendedCost: 30, start: OLD,
    onLeave: false, activity: [], nudged: 14, expect: { bucket: "unused", activeDays: 0, section: "nudged" }, cases: ["multi_seat", "nudged_14d"] },

  // ---- Unused ----
  { id: 10, name: "Zoë Whitfield", email: "zoe.whitfield@example.com", dept: "Design", vendor: "Open AI", plan: "team", cost: 30, intendedCost: 30, start: OLD,
    onLeave: false, activity: loginsOnly([2, 6, 13]), expect: { bucket: "unused", activeDays: 0, section: "action" }, cases: ["login_only", "vendor_spelling", "non_ascii_name"] },
  { id: 11, name: "Hannah Lindqvist", email: "hannah.lindqvist@example.com", dept: "Legal", vendor: "copilot", plan: "m365", cost: 30, intendedCost: 30, start: OLD,
    onLeave: false, activity: [], nudged: 30, expect: { bucket: "unused", activeDays: 0, section: "nudged" }, cases: ["nudged_25plus_d", "vendor_casing"] },
  { id: 12, name: "Omar Haddad", email: "omar.haddad@example.com", dept: "Operations", vendor: "Claude", plan: "team", cost: 30, intendedCost: 30, start: OLD,
    onLeave: false, activity: [], nudged: 1, expect: { bucket: "unused", activeDays: 0, section: "nudged" }, cases: ["nudged_1d"] },
  { id: 13, name: "Grace Mbeki", email: "grace.mbeki@example.com", vendor: "claude ", plan: "team", cost: 30, intendedCost: 30, start: OLD,
    onLeave: false, activity: [], expect: { bucket: "unused", activeDays: 0, section: "action" }, cases: ["missing_department", "vendor_trailing_space"] },
  { id: 14, name: "Felix Navarro", email: "felix.navarro@example.com", dept: "Support", vendor: "OpenAI", plan: "team", cost: "30", intendedCost: 30, start: OLD,
    onLeave: false, activity: [], expect: { bucket: "unused", activeDays: 0, section: "action" }, cases: ["cost_as_string"] },
  { id: 15, name: "Ines Carvalho", email: "ines.carvalho@example.com", dept: "HR", vendor: "Claude", plan: "enterprise", costMissing: true, intendedCost: 60, start: OLD,
    onLeave: false, activity: [], expect: { bucket: "unused", activeDays: 0, section: "action" }, cases: ["cost_missing_uses_list_price"] },
  { id: 16, name: "Ravi Shankar", email: "ravi.shankar@example.com", dept: "Engineering", vendor: "Copilot", plan: "m365", cost: 30, intendedCost: 30, start: OLD,
    onLeave: false, activity: loginsOnly([0, 3, 7, 10, 14, 21]), expect: { bucket: "unused", activeDays: 0, section: "action" }, cases: ["login_only"] },
  { id: 17, name: "Sofia Rossi", email: "sofia.rossi@example.com", dept: "Marketing", vendor: "OpenAI", plan: "team", cost: 30, intendedCost: 30, start: OLD,
    onLeave: false, activity: on([30, 33]), expect: { bucket: "unused", activeDays: 0, section: "action" }, cases: ["stale_activity_older_than_30d", "boundary_day_30_outside_window"] },
  { id: 18, name: "Tomasz Kowalski", email: "tomasz.kowalski@example.com", dept: "Engineering", vendor: "Claude", plan: "team", cost: 30, intendedCost: 30, start: OLD,
    onLeave: false, activity: [{ date: "2026-12-20", prompts: 5, accepted_suggestions: 0, logins: 1 }], expect: { bucket: "unused", activeDays: 0, section: "action" }, cases: ["activity_in_future"] },
  { id: 19, name: "  Daniel   Kim ", email: "daniel.kim@example.com", dept: "Sales", vendor: "Copilot", plan: "m365", cost: 30, intendedCost: 30, start: OLD,
    onLeave: false, activity: loginsOnly([5, 12, 19]), expect: { bucket: "unused", activeDays: 0, section: "action" }, cases: ["login_only", "name_extra_spaces"] },
  { id: 20, name: "Leila Farahani", email: "leila.farahani@example.com", dept: null, vendor: "OpenAI", plan: "enterprise", cost: 60, intendedCost: 60, start: OLD,
    onLeave: null, activity: [], expect: { bucket: "unused", activeDays: 0, section: "action" }, cases: ["on_leave_null", "department_null"] },
  { id: 21, name: "Noah Bergström", email: "noah.bergstrom@example.com", dept: "Finance", vendor: "Claude", plan: "team", cost: 30, intendedCost: 30, start: OLD,
    onLeave: "", activity: [], nudged: 7, expect: { bucket: "unused", activeDays: 0, section: "nudged" }, cases: ["on_leave_empty_string", "nudged_7d", "non_ascii_name"] },
  { id: 22, name: "Chloe Dubois", email: "chloe.dubois@example.com", dept: "", vendor: "Copilot", plan: "m365", cost: 30, intendedCost: 30, start: OLD,
    onLeave: false, activity: [], expect: { bucket: "unused", activeDays: 0, section: "action" }, cases: ["department_empty_string"] },

  // ---- Rarely used ----
  { id: 23, name: "Kenji Watanabe", email: "kenji.watanabe@example.com", dept: "Engineering", vendor: "Copilot", plan: "m365", cost: 30, intendedCost: 30, start: OLD,
    onLeave: false, activity: on([6], "accepted"), expect: { bucket: "rarely_used", activeDays: 1, section: "action" }, cases: ["accepted_suggestions_only"] },
  { id: 24, name: "Aisha Bello", email: "aisha.bello@example.com", dept: "Support", vendor: "Claude", plan: "team", cost: 30, intendedCost: 30, start: OLD,
    onLeave: false, activity: on([9]), expect: { bucket: "rarely_used", activeDays: 1, section: "action" }, cases: [] },
  { id: 25, name: "Liam O'Connor", email: "liam.oconnor@example.com", dept: "Operations", vendor: "OpenAI", plan: "team", cost: 30, intendedCost: 30, start: OLD,
    onLeave: false, activity: [...on([4, 4]), ...on([18])], expect: { bucket: "rarely_used", activeDays: 2, section: "action" }, cases: ["duplicate_activity_day"] },
  { id: 26, name: "Elena Petrova", email: "elena.petrova@example.com", dept: "Legal", vendor: "Claude", plan: "enterprise", cost: 60, intendedCost: 60, start: OLD,
    onLeave: false, activity: [...on([1, 8, 16]), ...loginsOnly([2, 3, 5, 10, 12])], expect: { bucket: "rarely_used", activeDays: 3, section: "action" }, cases: ["logins_do_not_add_active_days"] },
  { id: 27, name: "Samuel Adeyemi", email: "samuel.adeyemi@example.com", dept: "Sales", vendor: "Copilot", plan: "m365", cost: 30, intendedCost: 30, start: OLD,
    onLeave: false, activity: on([12, 20]), nudged: 7, expect: { bucket: "rarely_used", activeDays: 2, section: "nudged" }, cases: ["nudged_7d"] },
  { id: 28, name: "Maya Goldberg", email: "maya.goldberg@example.com", dept: "Product", vendor: "OpenAI", plan: "team", cost: 30, intendedCost: 30, start: OLD,
    onLeave: false, activity: on([29]), expect: { bucket: "rarely_used", activeDays: 1, section: "action" }, cases: ["boundary_day_29_inside_window"] },
  { id: 29, name: "Arjun Mehta", email: "arjun.mehta@example.com", dept: "Engineering", vendor: "Claude", plan: "team", cost: 30, intendedCost: 30, start: OLD,
    onLeave: false, activity: on([3, 10, 24]), expect: { bucket: "rarely_used", activeDays: 3, section: "action" }, cases: [] },
  { id: 30, name: "José Martínez", email: "jose.martinez@example.com", dept: "Design", vendor: "OpenAI", plan: "team", cost: 30, intendedCost: 30, start: OLD,
    onLeave: false, activity: on([7, 21]), expect: { bucket: "rarely_used", activeDays: 2, section: "action" }, cases: ["non_ascii_name"] },
  { id: 31, name: "Freya Nilsen", email: "freya.nilsen@example.com", dept: "Product", vendor: "Claude", plan: "enterprise", cost: "60", intendedCost: 60, start: OLD,
    onLeave: false, activity: on([14]), expect: { bucket: "rarely_used", activeDays: 1, section: "action" }, cases: ["cost_as_string"] },
  { id: 32, name: "Marcus Webb", email: "marcus.webb@example.com", dept: "Operations", vendor: "Copilot", plan: "m365", cost: 30, intendedCost: 30, start: OLD,
    onLeave: false, activity: [...on([2, 9, 9, 23])], expect: { bucket: "rarely_used", activeDays: 3, section: "action" }, cases: ["duplicate_activity_day", "dedupe_keeps_3_not_4"] },

  // ---- Active ----
  { id: 33, name: "Yuki Tanaka", email: "yuki.tanaka@example.com", dept: "Engineering", vendor: "Claude", plan: "team", cost: 30, intendedCost: 30, start: OLD,
    onLeave: false, activity: on([1, 8, 15, 22]), expect: { bucket: "active", activeDays: 4, section: "active" }, cases: ["boundary_4_days_active"] },
  { id: 34, name: "Olivia Hart", email: "olivia.hart@example.com", dept: "Marketing", vendor: "CLAUDE", plan: "team", cost: 30, intendedCost: 30, start: OLD,
    onLeave: false, activity: spread(15), expect: { bucket: "active", activeDays: 15, section: "active" }, cases: ["vendor_casing"] },
  { id: 35, name: "Ethan Clarke", email: "ethan.clarke@example.com", dept: "Engineering", vendor: "Copilot", plan: "m365", cost: 30, intendedCost: 30, start: OLD,
    onLeave: false, activity: spread(20), expect: { bucket: "active", activeDays: 20, section: "active" }, cases: [] },
  { id: 36, name: "Nadia Rahman", email: "nadia.rahman@example.com", dept: "Engineering", vendor: "Copilot", plan: "m365", cost: 30, intendedCost: 30, start: OLD,
    onLeave: false, activity: spread(5, "accepted"), expect: { bucket: "active", activeDays: 5, section: "active" }, cases: ["accepted_suggestions_only"] },
  { id: 37, name: "Gabriel Costa", email: "gabriel.costa@example.com", dept: "Sales", vendor: "OpenAI", plan: "team", cost: 30, intendedCost: 30, start: OLD,
    onLeave: false, activity: on([2, 6, 10, 15, 19, 21, 23]), nudged: 25, expect: { bucket: "active", activeDays: 7, section: "active" }, cases: ["nudged_25plus_d", "active_after_nudge"] },
  { id: 38, name: "Hiro Sato", email: "hiro.sato@example.com", dept: "Data", vendor: "Claude", plan: "enterprise", cost: 60, intendedCost: 60, start: OLD,
    onLeave: false, activity: spread(12), expect: { bucket: "active", activeDays: 12, section: "active" }, cases: [] },
  { id: 39, name: "Isabelle Laurent", email: "isabelle.laurent@example.com", dept: "Finance", vendor: "OpenAI", plan: "enterprise", cost: 60, intendedCost: 60, start: OLD,
    onLeave: false, activity: spread(9), expect: { bucket: "active", activeDays: 9, section: "active" }, cases: [] },
  { id: 40, name: "Kwame Asante", email: "kwame.asante@example.com", dept: "Data", vendor: "Claude", plan: "team", cost: 30, intendedCost: 30, start: OLD,
    onLeave: false, activity: [...on([0, 5, 11, 27]), ...on([45, 60])], expect: { bucket: "active", activeDays: 4, section: "active" }, cases: ["boundary_4_days_active", "today_counts"] },
  { id: 41, name: "Mei Chen", email: "mei.chen@example.com", dept: "Product", vendor: "OpenAI", plan: "team", cost: 30, intendedCost: 30, start: OLD,
    onLeave: false, activity: spread(18), expect: { bucket: "active", activeDays: 18, section: "active" }, cases: [] },
  { id: 42, name: "Rafael Mendes", email: "rafael.mendes@example.com", dept: "Support", vendor: "Copilot", plan: "m365", cost: 30, intendedCost: 30, start: OLD,
    onLeave: false, activity: spread(6), expect: { bucket: "active", activeDays: 6, section: "active" }, cases: [] },

  // ---- Excluded: new joiners ----
  { id: 43, name: "Ava Thompson", email: "ava.thompson@example.com", dept: "Marketing", vendor: "Claude", plan: "team", cost: 30, intendedCost: 30, start: daysAgo(10),
    onLeave: false, activity: [], expect: { bucket: "unused", activeDays: 0, section: "excluded", excluded: "new_joiner" }, cases: ["new_joiner", "new_joiner_unused"] },
  { id: 44, name: "Diego Herrera", email: "diego.herrera@example.com", dept: "Sales", vendor: "OpenAI", plan: "team", cost: 30, intendedCost: 30, start: daysAgo(20),
    onLeave: false, activity: [...on([25]), ...on([4, 12])], expect: { bucket: "rarely_used", activeDays: 2, section: "excluded", excluded: "new_joiner" }, cases: ["new_joiner", "activity_before_start_date"] },
  { id: 45, name: "Lena Fischer", email: "lena.fischer@example.com", dept: "Engineering", vendor: "Copilot", plan: "m365", cost: 30, intendedCost: 30, start: daysAgo(5),
    onLeave: false, activity: on([0, 1, 2, 4]), expect: { bucket: "active", activeDays: 4, section: "excluded", excluded: "new_joiner" }, cases: ["new_joiner"] },
  { id: 46, name: "Oscar Lund", email: "oscar.lund@example.com", dept: "Operations", vendor: "Claude", plan: "team", cost: 30, intendedCost: 30, start: daysAgo(30),
    onLeave: false, activity: [], expect: { bucket: "unused", activeDays: 0, section: "action" }, cases: ["boundary_start_exactly_30d_not_new_joiner"] },

  // ---- Excluded: on leave ----
  { id: 47, name: "Fatima Zahra", email: "fatima.zahra@example.com", dept: "HR", vendor: "OpenAI", plan: "team", cost: 30, intendedCost: 30, start: OLD,
    onLeave: true, activity: [], expect: { bucket: "unused", activeDays: 0, section: "excluded", excluded: "on_leave" }, cases: ["on_leave", "on_leave_unused"] },
  { id: 48, name: "Ben Carter", email: "ben.carter@example.com", dept: "Legal", vendor: "Claude", plan: "team", cost: 30, intendedCost: 30, start: OLD,
    onLeave: "yes", activity: on([26]), expect: { bucket: "rarely_used", activeDays: 1, section: "excluded", excluded: "on_leave" }, cases: ["on_leave", "on_leave_as_text"] },
  { id: 49, name: "Chiara Bianchi", email: "chiara.bianchi@example.com", dept: "Design", vendor: "Copilot", plan: "m365", cost: 30, intendedCost: 30, start: OLD,
    onLeave: true, activity: on([20, 22, 24, 27, 28]), nudged: 14, expect: { bucket: "active", activeDays: 5, section: "excluded", excluded: "on_leave" }, cases: ["on_leave", "nudged_14d", "excluded_wins_over_nudged"] },
  { id: 50, name: "Patrick Murphy", email: "patrick.murphy@example.com", dept: "Support", vendor: "Copilot", plan: "m365", cost: 30, intendedCost: 30, start: OLD,
    onLeaveMissing: true, activity: loginsOnly([1, 8]), expect: { bucket: "unused", activeDays: 0, section: "action" }, cases: ["login_only", "on_leave_missing"] },
];

// ---------- build raw rows ----------
const raw = seats.map((s) => {
  const row: Record<string, unknown> = {
    seat_id: `S${String(s.id).padStart(3, "0")}`,
    person_name: s.name,
    email: s.email,
  };
  if (s.dept !== undefined) row.department = s.dept;
  row.vendor = s.vendor;
  row.plan = s.plan;
  if (!s.costMissing) row.monthly_cost_usd = s.cost;
  row.start_date = s.start;
  if (!s.onLeaveMissing) row.on_leave = s.onLeave;
  row.activity = s.activity;
  row.last_nudged_at = s.nudged === undefined ? null : tsDaysAgo(s.nudged);
  row.reclaimed_at = null;
  return row;
});

const expected = seats.map((s) => ({
  seat_id: `S${String(s.id).padStart(3, "0")}`,
  bucket: s.expect.bucket,
  active_days_30d: s.expect.activeDays,
  section: s.expect.section,
  excluded_reason: s.expect.excluded ?? null,
  days_since_nudge: s.nudged ?? null,
  monthly_cost_usd: s.intendedCost,
  cases: s.cases,
}));

const reclaimable = expected.filter((e) => e.section !== "excluded" && e.bucket !== "active");
const summary = {
  as_of: AS_OF,
  total_seats: expected.length,
  unused: expected.filter((e) => e.section !== "excluded" && e.bucket === "unused").length,
  rarely_used: expected.filter((e) => e.section !== "excluded" && e.bucket === "rarely_used").length,
  active: expected.filter((e) => e.section !== "excluded" && e.bucket === "active").length,
  excluded: expected.filter((e) => e.section === "excluded").length,
  nudged: expected.filter((e) => e.section === "nudged").length,
  reclaimable_monthly_usd: reclaimable.reduce((n, e) => n + e.monthly_cost_usd, 0),
};

mkdirSync("data", { recursive: true });
writeFileSync("data/seats.json", JSON.stringify(raw, null, 2) + "\n");
writeFileSync("data/expected.json", JSON.stringify({ summary, seats: expected }, null, 2) + "\n");
// ---------- README (generated, so it can't drift from the data) ----------
const label: Record<string, string> = { unused: "Unused", rarely_used: "Rarely used", active: "Active" };
const caseMap = new Map<string, string[]>();
for (const e of expected) for (const c of e.cases) caseMap.set(c, [...(caseMap.get(c) ?? []), e.seat_id]);

const readme = `# Sample data — 50 seats (Slice A)

_Generated by \`npm run data:generate\`. Don't edit by hand._

- **Reference date ("today"):** ${AS_OF}. Window = ${daysAgo(29)} → ${AS_OF} (30 days, inclusive).
- **Raw, messy input:** \`seats.json\`. **Hand-declared expected results:** \`expected.json\`.
- **Rule:** \`lib/seat-rules.ts\`. **Supabase table:** \`public.seats\`; totals in the view \`public.seat_summary\`.
- All names are invented and all emails use \`example.com\`.

## Expected totals

| Unused | Rarely used | Active | Excluded | Nudged | $/month in Unused + Rarely used |
|---|---|---|---|---|---|
| ${summary.unused} | ${summary.rarely_used} | ${summary.active} | ${summary.excluded} | ${summary.nudged} | $${summary.reclaimable_monthly_usd} |

Excluded seats are not counted in the buckets or in the $ total. Nudged seats are counted (they still cost money).

## Cases → seats

| Case | Seats |
|---|---|
${[...caseMap.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([c, ids]) => `| ${c.replaceAll("_", " ")} | ${ids.join(", ")} |`).join("\n")}

## Expected result per seat

| Seat | Name (raw) | Vendor (raw) | Active days | Bucket | Section | Excluded | Nudged (days ago) | $/mo |
|---|---|---|---|---|---|---|---|---|
${expected
  .map((e, i) => {
    const r = raw[i];
    return `| ${e.seat_id} | \`${String(r.person_name)}\` | \`${String(r.vendor)}\` | ${e.active_days_30d} | ${label[e.bucket]} | ${e.section} | ${e.excluded_reason ?? ""} | ${e.days_since_nudge ?? ""} | ${e.monthly_cost_usd} |`;
  })
  .join("\n")}

## How messy rows are handled

| Mess | Rule |
|---|---|
| Vendor casing/spelling (\`copilot\`, \`Open AI\`, \`claude \`, \`CLAUDE\`) | Normalized to claude / openai / copilot, flagged \`vendor_name_not_canonical\` |
| Email casing/whitespace for the same person | Trimmed + lowercased, flagged \`email_not_canonical\` |
| Name with extra spaces / decomposed accents | Trimmed, spaces collapsed, Unicode NFC |
| \`on_leave\` missing / \`null\` / \`""\` | Treated as not on leave, flagged |
| \`on_leave\` as text (\`"yes"\`) | Read as on leave |
| Cost as text (\`"30"\`) | Parsed, flagged \`cost_as_text\` |
| Cost missing | Vendor/plan list price used, \`cost_estimated = true\` |
| Duplicate activity entries for one day | The day counts once |
| Activity dated in the future | Ignored, flagged |
| Activity before the start date | Ignored, flagged |
| Logins with no prompts | Not an active day |
| Missing / empty department | Stored as null, flagged |
`;
writeFileSync("data/README.md", readme);
console.log(JSON.stringify(summary, null, 2));
