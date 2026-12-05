#!/usr/bin/env node
/**
 * Automated smoke tests for Wartungsliste (Playwright).
 * Run from repo root: npm test
 */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const ROOT = join(__dirname, "..");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".webmanifest": "application/manifest+json",
  ".json": "application/json",
};

function startServer() {
  const server = createServer(async (req, res) => {
    try {
      let urlPath = decodeURIComponent((req.url || "/").split("?")[0]);
      if (urlPath === "/") urlPath = "/index.html";
      const filePath = join(ROOT, urlPath.replace(/^\//, ""));
      if (!filePath.startsWith(ROOT)) {
        res.writeHead(403);
        res.end("Forbidden");
        return;
      }
      const data = await readFile(filePath);
      res.writeHead(200, { "Content-Type": MIME[extname(filePath)] || "application/octet-stream" });
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end("Not found");
    }
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, base: `http://127.0.0.1:${port}` });
    });
  });
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function main() {
  const { server, base } = await startServer();
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
  });
  const errors = [];
  const page = await browser.newPage();
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(String(err)));

  const results = [];

  // 1) No console errors on load
  await page.goto(base + "/", { waitUntil: "networkidle" });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(300);
  results.push({
    name: "keine Console-Errors",
    ok: errors.length === 0,
    detail: errors.slice(0, 5).join(" | ") || "ok",
  });

  // 2) localStorage persistence
  await page.evaluate(() => {
    const inp = document.getElementById("inp-schicht");
    inp.value = "TEST-SCHICHT- Persistenz";
    updateMetaFromInputs();
    persistState();
  });
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(300);
  const schicht = await page.evaluate(() => document.getElementById("inp-schicht").value);
  results.push({
    name: "localStorage-Persistenz",
    ok: schicht === "TEST-SCHICHT- Persistenz",
    detail: `schicht=${JSON.stringify(schicht)}`,
  });

  // 3) Export / Import roundtrip
  const exported = await page.evaluate(() => {
    const payload = {
      version: STORAGE_VERSION,
      exportedAt: new Date().toISOString(),
      app: "wartungsliste",
      data: getAppState(),
    };
    return JSON.stringify(payload);
  });
  await page.evaluate(() => {
    document.getElementById("inp-schicht").value = "ANDERS";
    updateMetaFromInputs();
    persistState();
  });
  const afterChange = await page.evaluate(() => document.getElementById("inp-schicht").value);
  assert(afterChange === "ANDERS", "precondition failed");

  await page.evaluate((json) => {
    const parsed = JSON.parse(json);
    const file = new File([json], "t.json", { type: "application/json" });
    // call importer with a faux File via FileReader path
    importStateJson(file);
  }, exported);
  await page.waitForTimeout(400);
  const afterImport = await page.evaluate(() => document.getElementById("inp-schicht").value);
  results.push({
    name: "Export/Import-Roundtrip",
    ok: afterImport === "TEST-SCHICHT- Persistenz",
    detail: `afterImport=${JSON.stringify(afterImport)}`,
  });

  // Invalid import shows toast (best-effort)
  await page.evaluate(() => {
    const file = new File(["{not-json"], "bad.json", { type: "application/json" });
    importStateJson(file);
  });
  await page.waitForTimeout(300);
  const toast = await page.evaluate(() => document.getElementById("app-toast").textContent || "");
  results.push({
    name: "Import-Validierung (Fehlertoast)",
    ok: /fehlgeschlagen|ungültig|Import/i.test(toast),
    detail: toast.slice(0, 120),
  });

  // 5) Logo: Upload, Anzeige im Kopfbereich, Persistenz
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40"><rect width="120" height="40" fill="#e11d48"/></svg>';
  await page.evaluate(async (svgText) => {
    const file = new File([svgText], "logo.svg", { type: "image/svg+xml" });
    await handleLogoFile(file);
  }, svg);
  await page.waitForTimeout(300);
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(300);
  const logoInfo = await page.evaluate(() => {
    const wrap = document.getElementById("out-logo-wrap");
    const img = document.getElementById("out-logo");
    return { visible: !wrap.hidden, src: (img.getAttribute("src") || "").slice(0, 26) };
  });
  results.push({
    name: "Logo-Upload & Persistenz",
    ok: logoInfo.visible && logoInfo.src.startsWith("data:image/svg+xml"),
    detail: JSON.stringify(logoInfo),
  });

  // 6) Ungültiges Logo im Import wird verworfen (kein beliebiger URL-Inhalt)
  const badLogo = await page.evaluate(() => {
    setAppStateForTest({ ...getAppState(), logo: { src: "javascript:alert(1)", height: 40 } });
    return getAppState().logo;
  });
  results.push({
    name: "Logo-Validierung",
    ok: badLogo === null,
    detail: `logo=${JSON.stringify(badLogo)}`,
  });

  // 7) Abschnitt hinzufügen, löschen und rückgängig machen
  const sectionFlow = await page.evaluate(() => {
    const before = getAppState().sections.length;
    addSection();
    const added = getAppState().sections.length;
    deleteSection(added - 1);
    const deleted = getAppState().sections.length;
    undoLastAction();
    const restored = getAppState().sections.length;
    return { before, added, deleted, restored };
  });
  results.push({
    name: "Abschnitte + Rückgängig",
    ok:
      sectionFlow.added === sectionFlow.before + 1 &&
      sectionFlow.deleted === sectionFlow.before &&
      sectionFlow.restored === sectionFlow.added,
    detail: JSON.stringify(sectionFlow),
  });

  // 8) Farbschema wird gespeichert und angewendet
  await page.evaluate(() => {
    setTheme("petrol");
    persistState();
  });
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(300);
  const brand = await page.evaluate(() =>
    document.getElementById("a4-sheet").style.getPropertyValue("--brand")
  );
  results.push({
    name: "Farbschema-Persistenz",
    ok: brand.trim() === "#134e4a",
    detail: `--brand=${brand}`,
  });

  // 9) Tastatur: Tab, Enter, Fokus bleibt erhalten, Datum
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(200);
  const activeId = () => page.evaluate(() => document.activeElement.id || document.activeElement.tagName);

  await page.focus("#row-target-0-0");
  await page.keyboard.press("Tab");
  const tab1 = await activeId();
  await page.keyboard.press("Tab");
  const tab2 = await activeId();
  results.push({
    name: "Tab: Station -> Arbeiten -> nächste Station",
    ok: tab1 === "row-tasks-0-0" && tab2 === "row-target-0-1",
    detail: `${tab1} -> ${tab2}`,
  });

  await page.focus("#row-target-0-0");
  await page.keyboard.press("Enter");
  const ent1 = await activeId();
  await page.keyboard.press("Enter"); // neue Aufgabenzeile
  const afterNewline = await page.inputValue("#row-tasks-0-0");
  const ent2 = await activeId();
  await page.keyboard.press("Enter"); // leere Zeile -> weiter
  const ent3 = await activeId();
  const cleaned = await page.inputValue("#row-tasks-0-0");
  results.push({
    name: "Enter: Station -> Arbeiten, neue Aufgabe, leere Zeile = weiter",
    ok:
      ent1 === "row-tasks-0-0" &&
      ent2 === "row-tasks-0-0" &&
      afterNewline.endsWith("\n") &&
      ent3 === "row-target-0-1" &&
      !cleaned.endsWith("\n"),
    detail: `${ent1} -> ${ent2} -> ${ent3}`,
  });

  // Letzte Zeile eines Abschnitts: Enter legt eine neue Zeile an und springt hinein
  const rowsBefore = await page.evaluate(() => getAppState().sections[0].rows.length);
  await page.focus(`#row-tasks-0-${rowsBefore - 1}`);
  await page.keyboard.press("Control+Enter");
  const newRowFocus = await activeId();
  const rowsAfter = await page.evaluate(() => getAppState().sections[0].rows.length);
  // leere letzte Zeile: Enter erzeugt keine weitere, sondern geht zum nächsten Abschnitt
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  const leaveFocus = await activeId();
  const rowsFinal = await page.evaluate(() => getAppState().sections[0].rows.length);
  results.push({
    name: "Enter am Abschnittsende: neue Zeile, leere Zeile wird nicht vermehrt",
    ok:
      rowsAfter === rowsBefore + 1 &&
      newRowFocus === `row-target-0-${rowsBefore}` &&
      rowsFinal === rowsAfter &&
      leaveFocus === "sec-title-1",
    detail: `${rowsBefore} -> ${rowsAfter} -> ${rowsFinal}, Fokus ${newRowFocus} -> ${leaveFocus}`,
  });

  // Fokus bleibt nach Knopf-Aktionen im Editor
  await page.click("#sec-add-1");
  const addFocus = await activeId();
  await page.keyboard.type("Neu");
  await page.keyboard.press("Alt+ArrowUp");
  const moveFocus = await activeId();
  const movedValue = await page.evaluate(() => document.activeElement.value);
  await page.click("#row-warnbtn-1-0");
  const warnFocus = await activeId();
  await page.click("#row-done-1-1");
  const doneState = await page.evaluate(() => getAppState().sections[1].rows[1].done);
  results.push({
    name: "Fokus bleibt: Zeile hinzufügen, Alt+↑ verschieben, Warnhinweis",
    ok:
      /^row-target-1-\d+$/.test(addFocus) &&
      /^row-target-1-\d+$/.test(moveFocus) &&
      moveFocus !== addFocus &&
      movedValue === "Neu" &&
      warnFocus === "row-warn-1-0" &&
      doneState === true,
    detail: `${addFocus} -> ${moveFocus} (${movedValue}), Warnung: ${warnFocus}, erledigt: ${doneState}`,
  });

  // Strg+B setzt **fett**
  await page.focus("#row-tasks-2-1");
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+b");
  const bold = await page.inputValue("#row-tasks-2-1");
  const boldInPreview = await page.evaluate(
    () => document.querySelectorAll("#out-sections-wrapper strong").length
  );
  results.push({
    name: "Strg+B: fett",
    ok: bold === "**Check / leeren**" && boldInPreview >= 2,
    detail: `${bold}, <strong> in Vorschau: ${boldInPreview}`,
  });

  // Datum wird beim Verlassen einheitlich formatiert
  const year = new Date().getFullYear();
  const dateCases = await page.evaluate(() =>
    ["5.12.26", "05/12/2026", "051226", "2026-12-05", "5.12.", "KW 49", "32.13.2026", ""].map(
      (v) => normalizeDateText(v)
    )
  );
  await page.fill("#inp-datum", "5.12.26");
  await page.keyboard.press("Enter");
  const dateField = await page.inputValue("#inp-datum");
  const dateFocus = await activeId();
  const datePreview = await page.evaluate(
    () => document.getElementById("out-datum-container").textContent
  );
  results.push({
    name: "Datum: Eingaben werden zu TT.MM.JJJJ, Enter springt weiter",
    ok:
      JSON.stringify(dateCases) ===
        JSON.stringify([
          "05.12.2026",
          "05.12.2026",
          "05.12.2026",
          "05.12.2026",
          `05.12.${year}`,
          "KW 49",
          "32.13.2026",
          "",
        ]) &&
      dateField === "05.12.2026" &&
      datePreview === "05.12.2026" &&
      dateFocus === "inp-schicht",
    detail: `${JSON.stringify(dateCases)} Feld=${dateField} Fokus=${dateFocus}`,
  });

  // Import alter/unvollständiger Dateien: fehlende Felder werden ergänzt
  const lenient = await page.evaluate(() => {
    setAppStateForTest({ sections: [{ title: "A", rows: [{ target: "X" }] }] });
    const sec = getAppState().sections[0];
    return { title: sec.title, col1: sec.col1Header, row: sec.rows[0] };
  });
  results.push({
    name: "Import: unvollständige Zeilen werden ergänzt",
    ok:
      lenient.title === "A" &&
      lenient.col1 === "Station" &&
      lenient.row.target === "X" &&
      lenient.row.tasks === "" &&
      lenient.row.done === false,
    detail: JSON.stringify(lenient),
  });

  // Mobil: Seitenprüfung funktioniert auch, wenn die Vorschau ausgeblendet ist
  await page.setViewportSize({ width: 412, height: 900 });
  const mobileFit = await page.evaluate(() => {
    const st = getAppState();
    const many = [];
    for (let i = 0; i < 40; i++) many.push({ target: "S" + i, tasks: "a\nb\nc", warning: "", done: false });
    setAppStateForTest({ ...st, sections: [{ ...st.sections[0], rows: many }] });
    renderLeftEditor();
    renderA4Preview();
    const overflow = document.getElementById("page-fit-status").textContent.trim();
    const scrollW = document.documentElement.scrollWidth;
    return { overflow, scrollW, innerW: window.innerWidth };
  });
  results.push({
    name: "Mobil 412 px: Überlauf wird erkannt, kein Querscrollen",
    ok: /Zu viel/.test(mobileFit.overflow) && mobileFit.scrollW <= mobileFit.innerW,
    detail: JSON.stringify(mobileFit),
  });
  await page.setViewportSize({ width: 1280, height: 720 });

  results.push({
    name: "keine Console-Errors (gesamt)",
    ok: errors.length === 0,
    detail: errors.slice(0, 5).join(" | ") || "ok",
  });

  await browser.close();
  server.close();

  let failed = 0;
  for (const r of results) {
    const mark = r.ok ? "PASS" : "FAIL";
    if (!r.ok) failed++;
    console.log(`${mark}  ${r.name} — ${r.detail}`);
  }
  if (failed) {
    console.error(`\n${failed} Test(s) fehlgeschlagen.`);
    process.exit(1);
  }
  console.log(`\nAlle ${results.length} Tests bestanden.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
