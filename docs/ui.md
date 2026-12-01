# User interface

Tane is a plugin, not an app inside Obsidian (D-018). It adds a few surfaces built from Obsidian's own components and leaves everything else to Obsidian: notes, the properties editor, Bases, sidebars, the command palette, mobile navigation and gestures. No Svelte, no custom tab bar, no custom sheets or animation.

## Surfaces (D-019)

| Surface | Obsidian API | Content |
| --- | --- | --- |
| Add transaction | `Modal` | One form for logging; see below |
| Creation forms | `Modal` with `Setting` rows | New wallet, category, person, recurring item, budget, exchange rate |
| Budget, wallet and category screens | In the Tane panel | Tabs for what exists, a headline (gauge or net worth), a create button and tappable cards that open an edit modal (§ Budgets, § Wallets and categories) |
| Pickers | `SuggestModal` / `FuzzySuggestModal` | Wallet, category, person: type to filter, like the quick switcher |
| Tane panel | `ItemView` in the right sidebar | Dashboard tiles first (§ Dashboard); the Summary tile shows left to spend today, period income / spending / balance, budgets with pace, to-review box, needs-review list, recurring items due soon (D-020) |
| Code blocks | `registerMarkdownCodeBlockProcessor('tane')` | The same widgets embedded in any note, e.g. a daily note or a dashboard |
| Ledger | Bases view `tane-ledger` (`registerBasesView`) | Transactions grouped by day, amounts in their currency, day totals |
| Generated bases | `.base` files in the root folder | Ready-made filters the user can edit (§ Generated bases) |
| Status bar (desktop) | `addStatusBarItem` | Left to spend today; click opens the panel |
| Settings | `PluginSettingTab` | All settings, sections with `setHeading()` |

A transaction, wallet, category or person is opened and edited as its note, with Obsidian's properties editor. Tane creates them from short forms (§ Dashboard) but has no edit screens of its own. Wallet, category and person notes can embed a ` ```tane wallet ` (or `category`, `person`) block to show balance and history.

## Opening the add-transaction modal

- Command "Add transaction" (command palette; the user can pin it to the mobile toolbar).
- The ⊕ ribbon icon (the only ribbon icon), and the Transaction tile in the panel's dashboard.
- `obsidian://tane?amount=1280&merchant=Lawson&wallet=PayPay` (iOS Shortcuts, widgets, Back Tap). Every parameter is optional and pre-fills the form.
- A button in the `today` widget (panel Summary and code block).

## Add-transaction modal

```
┌ Add transaction ─────────┐
│ [Expense|Income|Transfer]│  type (more types under "More")
│ Amount  [ 1280      ] ¥  │  focused on open, inputmode="decimal"
│ Wallet  PayPay         › │  default: wallet of the last entry
│ Category Eating out    › │  default: last category used with that wallet
│ Date    2026-11-26     › │  <input type="date">, default today
│ Merchant [Lawson     ]   │
│ Note     [           ]   │
│              [ Save ]    │
└──────────────────────────┘
```

- Enter in the amount field saves when every required field has a value. The modal closes and shows a short `Notice` ("Saved 1,280 JPY · Eating out").
- The fields change with the type: transfer shows "To wallet" and "To amount" (with a fee row); loan types show "Person" instead of "Category".
- Wallet, category and person open a picker; only categories the wallet uses are offered (`docs/data-model.md`).
- Validation is `src/core/validate.ts`; the modal shows the first problem under the field and does not close.
- Amount accepts simple sums (`1280+300`) later (M6), not in version 1.0 if time is short.
- On iPhone Obsidian shows a modal full screen; the focused field must stay visible above the keyboard.

## Dashboard

The Tane panel in the right sidebar is always there as a sidebar tab (created on startup if missing) and opens on a grid of tiles, two per row:

- **Add**: Summary (switches the panel to the overview widgets; ← goes back), Transaction, Transfer (the add-transaction modal), Wallet, Category, Budget and Person (each opens its screen in the panel, § Wallets, categories and people, § Budgets), Recurring.
- **Tools**: Exchange rate (manual rate, like in settings), Fetch rates, Export CSV, Settings.

The panel keeps its screen when it re-renders on a new snapshot.

Wallet, category, person and recurring forms (`src/ui/form-modal.ts`) ask only the required properties; rows change with the choice (a credit card adds statement day, payment day and paid-from wallet; a savings goal adds amount and date; a transfer adds the receiving wallet). Save validates with `src/core/entities.ts` (the parsers plus the cross-note rules) and writes through `Writer.createEntity`; a refused write keeps the form open with the reason. On success the new note opens so the rest (icon, aliases, order, wallet categories) is edited with the properties editor. A recurring item gets a new `RC-` id and `next = start`.

Categories are shared; each wallet switches on the ones it uses (D-002, like the old spreadsheet):

- Edit wallet (tap a wallet card): name, kind and currency (only while the wallet has no transactions), current balance, icon, the kind's own fields (credit: statement day, payment day, paid from, credit limit; goal: amount and date) and one toggle per category, grouped Expense / Income (income only for a goal wallet). Category toggles start from the wallet's list, or every category when the list is empty; saving writes the full list, and all off removes it (every category again).
  - A new balance is written as `opening_balance` while the wallet has no transactions, otherwise as an `adjust` transaction of the difference dated today.
  - A new name renames the note (`fileManager.renameFile`) and rewrites `wallet`, `to_wallet` and `pay_from` links in Tane notes that still point to the old name, so it works even with Obsidian's "Automatically update internal links" off.
  - "Transfer to another wallet" closes the form and opens the add-transaction modal as a transfer from that wallet.
- The new-wallet form has the same toggles (none on: every category).
- The new-category form has an icon field and "Used by wallets": the wallets that have a list and accept the kind, all on. Wallets with no list already use every category.

Edit category (tap a category card): name, parent and icon. The kind never changes. The parent row lists top-level categories of the same kind (✕ makes it top level) and is hidden when the category has children (two levels at most). A new name renames the note and rewrites `category`, `parent` and wallet `categories` links in Tane notes that still use the old name.

## Wallets, categories and people

The Wallet and Category tiles switch the panel to a list screen (← goes back), built like the budget screen (`src/ui/screens.ts`, shared pieces in `src/ui/cards.ts`):

- Wallets: tabs for the wallet kinds in use (Basic, Credit card, Savings goal; no tab row with one kind), net worth in the base currency (and the second currency) as the headline, "Create wallet", then one card per wallet sorted by `order` then name: badge (icon), name, kind · currency, balance in the wallet's currency (red when negative). Credit cards add "Still to pay" and a bar against the credit limit; goal wallets add progress and a bar.
- Categories: tabs Expense / Income (only kinds in use), a half circle split by top-level category for this calendar month (seven largest plus "Other", with a legend) and the month's total in the middle, "Create category", then cards with children indented under their parent: badge, name, how many wallets use it, this month's amount (children included on a parent).
- People: the totals owed to me and that I owe, in the base currency at today's rates (`loansByPerson`, D-016), tabs Owe me / I owe / Settled (only those in use; someone can be in both of the first two), "Create person", then one card per active person: the open amounts per currency for that side, the earliest due date, red with "Overdue" when a loan to them is past due. Like a debt book, each card has one button per open currency, "Collect ¥20,000" (Owe me) or "Repay ₫500,000" (I owe), that opens the add-transaction modal pre-filled to settle it in full: the person, the open amount, today, and the basic wallet of the newest loan with them in that currency, else the first basic wallet in that currency (`settleDraft`). Edit the amount for a partial payment. The edit modal renames the person (links in transactions and recurring items follow) or archives them, and has Lend, Collect, Borrow and Repay buttons that open the add-transaction modal with the person filled in.
- Tapping a card opens the edit form in a modal; Create opens the creation form.

## Budgets

The Budget tile switches the panel to the budget screen (← goes back):

- Tabs: only the periods (Week, Month, Quarter, Year, Custom) that have a budget active today; Month is preferred, else the first. No tab row with one period; with no budgets, only the empty text and the create button. The panel keeps the chosen tab while it re-renders.
- A half-circle gauge (SVG): the arc fills with spent ÷ total, red when over; the middle shows what is left to spend.
- Three figures under it: total budget, spent, days left (docs/calculations.md § Budgets).
- "Create budget" opens a form: category (✕ = all spending), amount (base currency), period; for a calendar period the start date and "repeat every period", for custom a from/to range; wallets (none = every wallet). The note name is generated.
- The list: one card per budget of the tab, with a round badge (category emoji, else an icon), name, period (dates for custom) · wallets · "repeats", the amount left ("Over by …" in red) over "left of <limit>", and a stitched bar with the pace marker. Tapping a card opens the same form to edit it (`Writer.updateBudget`; the note keeps its name) with a Delete button that asks first and moves the note to the trash.

The Summary's `budgets` widget lists this month's budgets; a category note's `category` widget lists the monthly budgets on that category.

## Code blocks

````
```tane
today
```
````

One widget per block, named on the first line: `today` (left to spend today), `period` (income, spending, balance, saved, savings rate), `budgets` (with pace marker), `review` (to-review with Confirm, needs-review list), `upcoming` (due-soon reminders with Pay / Skip, next 30 days), `spending` (by category), `cashflow` (6 periods), `wallets`, `loans`, `networth`, and on entity notes `wallet`, `category`, `person` (the note the block is in, or a name after the widget: ```` ```tane wallet PayPay ````). Unknown names render a short message, never an error. Blocks re-render when the vault index publishes a new snapshot.

The panel's Summary screen shows, top to bottom: today, review, upcoming, period, budgets, spending, wallets, loans, net worth.

## Commands

Add transaction · Open Tane (reveals the panel) · Edit transaction (when a transaction note is open; saving it also clears `review`) · Export transactions to CSV (`<root>/exports/`) · Fetch exchange rates now · Recompute base amounts from the rate table (asks first) · Create missing bases.

Known gap: the settings tab is in English only; everything else follows the language setting.

## Generated bases

On first run Tane creates, only if missing, in the root folder: `This period.base`, `By wallet.base`, `To review.base`. They use the `tane-ledger` view and standard filters on Tane's properties. Tane never overwrites them; the user owns them after creation. Sums use `amount_base` so mixed currencies add up.

## Rules

- Build DOM with Obsidian's helpers (`createEl`, `createDiv`, `setIcon`, `Setting`). No `innerHTML` or HTML strings: merchants, notes and names are user text.
- Surfaces never write to the vault themselves; they call `src/data` (writer).
- Every surface is a `Component` (or owned by one) so listeners are cleaned up; re-render on index snapshots, not on every vault event.
- Colors, fonts, radii and spacing come from Obsidian CSS variables; global classes start with `.tane-`. No fixed inline styles; computed values (a progress width) may set a CSS variable.
- UI text from `src/core/i18n` (English source, Vietnamese, Japanese), in sentence case.
- Amounts use `font-variant-numeric: tabular-nums` and the currency's decimals.
- Icon-only buttons have an `aria-label`. Tap targets at least 44 px on mobile.
- No custom animation. `prefers-contrast: more`: secondary text becomes primary, containers get borders.
- Use `activeDocument` / `activeWindow` instead of `document` / `window`.

## Identity

- "Left to spend today" is the headline number of the panel and the status bar.
- Indigo accent and a stitched progress bar for budgets, via `--tane-accent`; the user's theme drives everything else.

## Debugging on iPhone

See the `iphone-debug` skill. On a Mac: developer tools, `app.emulateMobile(true)` to preview the phone layout.
