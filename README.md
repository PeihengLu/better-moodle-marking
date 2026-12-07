# Better Moodle Marking

A fast, keyboard-first macOS desktop app for marking student PDFs and syncing grades, feedback PDFs, and attendance directly with Moodle.

## Main Functionality

### Fast, Re-editable PDF Marking
- **Standard PDF annotations**: ticks (`✓`), half-ticks (`✓̸`), crosses (`✗`), text comments, and overall review badges (`Perfect!`, `Excellent!`, `Very Good!`, `Good!`, or a hidden `No Stamp` graded placeholder) are saved directly into the PDF as crisp vector annotations.
- **Fully re-editable**: reopening any marked PDF restores every mark and comment for moving, resizing, editing, or deleting — works seamlessly across co-tutors.
- **Inline LaTeX math**: write `$...$` in text comments with live KaTeX preview and native vector math rendering when saved into the PDF.
- **A4 resolution normalization**: consistent mark and font sizing across mixed-resolution PDFs and high-DPI scans, with adjustable A4 font size (`A−` / `A+`).
- **Native macOS polish**: dark mode (`Auto` / `Dark` / `Light`), native macOS spellcheck with right-click suggestions and *Add to Dictionary*, undo/redo, and atomic saves.

### Moodle Web Services Integration
- **Persistent Marking Folder**: configure your destination folder once (via **Marking Folder** in the toolbar or **Moodle → Setup**; defaults to `~/Documents/marking`) — it is always saved across restarts and automatically organizes pulled submissions as:
  ```text
  <marking-root>/
    <course>/
      <assignment>/
        <group>/
          <Student Name>_<userid>_assignsubmission_file/
  ```
  Nested `.zip` archives are automatically extracted and flattened, and existing student folders are skipped by default so marked PDFs are never overwritten.
- **Course / Assignment / Group picker**: switch between courses, assignments, and class groups right from the left sidebar on the marking page, with student-level **All / Ungraded / Graded** filters and multi-PDF student grouping.
- **Submission status filters**: pull *Requires grading*, *Partially marked only*, *All submitted*, or *Already graded*.
- **Collaborative partial marking**: use **Upload Partial Mark Only (No Grade)** to upload marked feedback PDFs without assigning a final grade (`grade = -1`). Co-tutors pulling submissions automatically receive the partially marked feedback PDFs instead of the raw student files.
- **One-click grading & upload**: right-hand **Grade** panel auto-matches the open student, supports letter scales (`A+`–`N`) and numeric grades, attaches all PDFs in the student's folder, and advances with **Submit & Next Student →**.
- **Attendance management**: view and mark Moodle attendance sessions directly, or sync tapped attendance from an Obsidian Markdown table (**Sync from Obsidian (.md)…**).

---

## Quick Setup

### 1. Install

**macOS Apple Silicon**

1. Download the latest `better-moodle-marking-*-mac-arm64.zip` from the [Releases](https://github.com/PeihengLu/better-moodle-marking/releases) page.
2. Unzip and move **`Better Moodle Marking.app`** into `/Applications`.
3. On first launch (ad-hoc signed build), right-click the app → **Open**, or run:
   ```bash
   xattr -dr com.apple.quarantine "/Applications/Better Moodle Marking.app"
   ```

**Linux (Debian / Ubuntu)**

1. Download the latest `better-moodle-marking_*_amd64.deb` from the [Releases](https://github.com/PeihengLu/better-moodle-marking/releases) page.
2. Install it:
   ```bash
   sudo apt install ./better-moodle-marking_*_amd64.deb
   ```

### 2. Set Your Marking Folder & Connect Moodle

1. Click **`Marking Folder`** in the toolbar (or `⇧⌘O`) to choose where submissions will be stored (defaults to `~/Documents/marking`). This folder is **always saved** and automatically restored every time you open the app.
2. *(Optional — for Moodle sync)* In Moodle, open **Profile → Preferences → Security keys** and copy:
   - **Moodle mobile web service** token (for courses, groups, submissions, and grading)
   - **Attendance** service token *(optional, for attendance sessions)*
3. In **Better Moodle Marking**, click **Moodle → Setup**, paste your Moodle URL and token(s), and click **Save & Test Connection**.
   - Credentials and your saved Marking Folder are stored locally in `~/Library/Application Support/Better Moodle Marking/moodle-config.json` (`chmod 600`).
4. Open **Moodle → Pull Submissions**, select your course, assignment, class groups, and submission filter, then click **Pull Submissions**. From then on, just pick the **Course / Assignment / Group** in the left sidebar and start marking.

---

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Click` / hover + `T` | Place Tick (`✓`) |
| `Click` / hover + `H` | Place Half-tick (`✓̸`) |
| `Click` / hover + `X` | Place Cross (`✗`) |
| `Click` / hover + `C` | Add Text Comment (`$...$` math supported, `⌘Enter` to finish) |
| `⇧1` – `⇧4` | Set overall review badge (`Perfect!`, `Excellent!`, `Very Good!`, `Good!`) |
| `⇧5` | Mark graded with hidden `No Stamp` placeholder |
| `⌘S` / `⇧⌘S` | Save / Save As |
| `⌘Z` / `⇧⌘Z` | Undo / Redo |
| `⌘[` / `⌘]` | Previous / Next PDF in folder |
| `⇧⌘O` | Set persistent Marking Folder |
| `⇧⌘D` | Cycle theme (`Auto` / `Dark` / `Light`) |

---

## Build from Source

Requires Node.js 20+ on macOS:

```bash
git clone https://github.com/PeihengLu/better-moodle-marking.git
cd better-moodle-marking
npm install

# Run in development mode
npm run dev

# Run PDF annotation round-trip tests
npm run test:pdf

# Build standalone macOS .app bundle
npm run package:mac
```
