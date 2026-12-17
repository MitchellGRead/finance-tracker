# UI Structure

Two-page layout. Minimal navigation — most work happens on a single page.

## Page 1: Workspace (Primary)

The main operational page. Everything related to importing, reviewing, and editing line items lives here.

### Layout
- Top bar: page navigation (Workspace / Reports), month picker (popover), and
  actions — Import and Rules open dialogs; Users, Re-apply rules and Clear month
  live in the ⋯ menu
- Main content area: line items table, full width

### Statements Dialog (header "Import" button)
Two tabs. **History** lists every imported statement — file, user, dates
covered, rows remaining (and duplicates skipped at import), import date —
newest first; clicking one jumps to the month it ends in. "No rows" marks an
old failed import or a statement whose months were cleared.

**Import** tab:
- Dropzone taking any number of CSVs, any months and accounts
- Preview table, one row per file: detected institution and guessed user (both
  editable), date range, new rows, duplicates skipped, errors and possible
  duplicates
- "Import all" — one transaction for the batch, then rule application and AI
  suggestions. See [csv-formats.md](./csv-formats.md) for detection and dedupe

### Line Items Table
The central UI element. Displays all line items for the selected month.

**Columns:**
- Status indicator (accepted/rejected/pending) — clickable to toggle
- Date
- Description
- Amount
- Category — inline dropdown to assign/change
- Split ratio — inline editable (percentage)
- Note — inline editable
- Override indicators (icons showing if status or category was manually overridden)

**Features:**
- Filter by: user, status, category, flagged
- Sort by: date, amount, description, category
- Bulk actions: accept all pending, reject selected
- Flagged items (category conflicts) surfaced at the top with visual highlight
- Add manual line item row

### Rules Dialog (header "Rules" button)
- Rules sorted by **impact** — stored items each decides, highest first
- Description search: paste a description to see which rules match
- **Needs attention** toggle (with count): rules with No matches /
  Overshadowed by X / Conflict with X chips; chip names link to the other rule
- Click a rule to edit it; delete asks first and previews "Deleting changes N
  items"
- No create form: rules are created from line items (`+ Rule` / `Update Rule`).
  See [rule-engine.md](./rule-engine.md#seeing-which-rule-applies)

### Action Bar
- "Generate Report" button for the selected month/year

## Page 2: Reports & Trends

View generated monthly snapshots and historical trends.

### Layout
- Month comes from the header month picker (shared with Workspace); no
  separate calendar on this page. The picker marks each month's lifecycle
  stage (○ imported, ◐ reviewed, ● reported, ✓ settled) and ⚠ when it needs
  attention, with a legend
- **Checklist strip** at the top: Imported → Reviewed → Reported → Settled for
  the month, each with its detail and next action (open the workspace
  filtered to pending / uncategorized, Generate / Regenerate with the diff,
  Settle…), the "N unusual" count, and "Regenerate all outdated" when any
  month's report is out of date
- Summary cards: total spending, **run rate** (3-month average, household and
  per person, "10% below run rate"), settlement (this month's share + live
  status + outstanding), line items + when the snapshot was generated
- **Unusual this month** — spikes and large one-off items with View and
  Dismiss; dismissed ones behind a toggle
- Spending Trend chart
- Category breakdown table
- Per-user breakdown
- Settlement card — share, the covering settlement's transfers, Undo
- Trend table comparing to prior months

The snapshot-vs-live split is in
[report-generation.md](./report-generation.md#snapshot-vs-live); settling in
[settlement.md](./settlement.md).

### Spending Trend chart
- One line chart, one view at a time: Household, then one tab per user.
  A person's view is what was accepted on *their* statements (`byCategory`
  totals), not their effective share
- Lines: Total plus the top 7 categories, the rest folded into "Other".
  Categories are ranked on household spend over the whole range, so a
  category keeps its colour in every view (`--series-1..7` in `app.css`,
  fixed order, CVD-validated)
- Legend chips isolate-then-add: with every line showing, clicking a chip
  shows only that line; further clicks add or remove lines; removing the last
  one or "Show all" restores everything. The y-axis rescales to the visible
  lines; a line never changes colour; the selection carries across views
- Hover shows every value for that month; click a month to open its report
- Built from report snapshots (`reports.trend`), so it matches the reports
  below it. A month with no generated report is a gap, not zero — regenerate
  a month to update its point

## Design Principles
- Clean, modern look using shadcn/ui components and Tailwind
- Dense but readable — financial data benefits from information density
- Inline editing wherever possible — avoid modal popups for simple changes
- Visual hierarchy: flagged/pending items are prominent, accepted items are subdued
- Responsive but desktop-first — this is used on a computer, not a phone
