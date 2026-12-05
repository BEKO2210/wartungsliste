/* Reinigungs- und Wartungsliste – Editor */
(function () {
  "use strict";

  const STORAGE_KEY = "wartungsliste-state";
  const STORAGE_VERSION = 1;

  const DEFAULT_FOOTER = "Reinigungs- und Wartungsliste";
  const LOGO_MAX_BYTES = 8 * 1024 * 1024; // Eingabedatei
  const LOGO_MAX_EDGE = 600; // px, Raster-Logos werden verkleinert
  const LOGO_SRC_RE = /^data:image\/(png|jpeg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/;

  // Farbschemata für den Ausdruck
  const THEMES = {
    slate: { label: "Schiefer", brand: "#2c3e50", brand2: "#34495e", accent: "#3498db" },
    anthracite: { label: "Anthrazit", brand: "#1f2937", brand2: "#374151", accent: "#f59e0b" },
    petrol: { label: "Petrol", brand: "#134e4a", brand2: "#1d5f5a", accent: "#2dd4bf" },
    bordeaux: { label: "Bordeaux", brand: "#5b1a24", brand2: "#74232f", accent: "#f87171" },
    forest: { label: "Wald", brand: "#1c4532", brand2: "#24573f", accent: "#4ade80" },
    eco: { label: "Tonersparend", brand: "#ffffff", brand2: "#f1f5f9", accent: "#1e293b" },
    custom: { label: "Eigene", brand: null, brand2: null, accent: null },
  };

  let currentZoom = null; // null = auto-fit
  let persistTimer = null;
  let undoSnapshot = null;
  const openColumnEditors = new Set();
  let pendingFocus = null; // Feld, das nach dem nächsten Neuaufbau des Editors den Fokus bekommt

  function formatDateDE(dateObj) {
    const d = String(dateObj.getDate()).padStart(2, "0");
    const m = String(dateObj.getMonth() + 1).padStart(2, "0");
    const y = dateObj.getFullYear();
    return `${d}.${m}.${y}`;
  }

  function escapeHtml(str) {
    if (!str) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatRichText(str) {
    const escaped = escapeHtml(str);
    return escaped.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  }

  function createDefaultState() {
    return {
      mainTitle: "REINIGUNGS- UND WARTUNGSLISTE",
      subTitle: "Täglicher / Periodischer Arbeitsplan",
      datum: formatDateDE(new Date()),
      schicht: "Produktion / Lackierung",
      sigLeft: "",
      sigRight: "",
      sigLabelLeft: "Ausgeführt von (Name / Unterschrift):",
      sigLabelRight: "Kontrolliert von (Schichtleiter):",
      footerText: DEFAULT_FOOTER,
      logo: null, // { src, height, position: "left"|"right", plate }
      theme: "slate",
      customColor: "#0f4c81",
      style: { padY: 4, minH: 26, fontSize: 8.5, checkSize: 12.5, secGap: 9 },
      sections: [
        {
          id: "sec-1",
          title: "1. HAND- & ROBOTER-ARBEITSPLÄTZE",
          col1Header: "Station",
          col2Header: "Auszuführende Arbeiten",
          col3Header: "Erledigt",
          rows: [
            {
              target: "Hand 1",
              tasks: "Links: Boden, Drehteller\nRechts: Boden, Drehteller, kompletter Filter\nAuswaschkasten putzen",
              warning: "",
              done: false,
            },
            {
              target: "Hand 2",
              tasks: "Links: Boden, Drehteller\nRechts: Boden, Drehteller",
              warning: "",
              done: false,
            },
            {
              target: "Roby 1",
              tasks: "Boden, Drehteller, kompletter Filter\nAuswaschkasten putzen",
              warning: "",
              done: false,
            },
            {
              target: "Roby 2",
              tasks: "Boden, Drehteller, kompletter Filter\nAuswaschkasten putzen",
              warning: "",
              done: false,
            },
          ],
        },
        {
          id: "sec-2",
          title: "2. LACKIERBEREICH",
          col1Header: "Bereich",
          col2Header: "Auszuführende Arbeiten",
          col3Header: "Erledigt",
          rows: [
            {
              target: "Füller",
              tasks: "Rechts: Komplette Filtermatten, Boden\nAuswaschkasten putzen\nFlurbereich - Boden staubsaugen",
              warning: "",
              done: false,
            },
            {
              target: "Lack 1",
              tasks: "Komplette Filtermatten, Boden\nAuswaschkasten putzen",
              warning: "",
              done: false,
            },
            {
              target: "Lack 2",
              tasks: "Komplette Filtermatten, Boden\nAuswaschkasten putzen",
              warning: "",
              done: false,
            },
            {
              target: "Lack 4",
              tasks: "Komplette Filtermatten, Boden\nAuswaschkasten putzen\nFlurbereich - Boden staubsaugen, nass wischen",
              warning: "",
              done: false,
            },
          ],
        },
        {
          id: "sec-3",
          title: "3. ZUSATZAUFGABEN & FILTERWARTUNG",
          col1Header: "Aufgabe",
          col2Header: "Beschreibung / Details",
          col3Header: "Erledigt",
          rows: [
            {
              target: "Patronenfilter Putzen",
              tasks: "Gehäuse Linie 4 - Kabinen: **3.12, 3.11, 2.11.A, 2.11.B**",
              warning: "Wichtig: Auch die Schubladen abstauben!",
              done: false,
            },
            {
              target: "3-Grams",
              tasks: "Check / leeren",
              warning: "",
              done: false,
            },
            {
              target: "Patronenfilter Staubsack",
              tasks: "Check / leeren",
              warning: "",
              done: false,
            },
          ],
        },
      ],
    };
  }

  let defaultState = createDefaultState();
  let appState = JSON.parse(JSON.stringify(defaultState));

  function showToast(message, kind, action) {
    const el = document.getElementById("app-toast");
    const msg = document.getElementById("app-toast-msg");
    const btn = document.getElementById("app-toast-action");
    if (!el || !msg || !btn) return;
    msg.textContent = message;
    el.className = "is-visible " + (kind === "error" ? "is-error" : "is-ok");
    if (action) {
      btn.textContent = action.label;
      btn.onclick = () => {
        hideToast();
        action.fn();
      };
      btn.hidden = false;
    } else {
      btn.onclick = null;
      btn.textContent = "";
      btn.hidden = true;
    }
    clearTimeout(showToast._t);
    showToast._t = setTimeout(hideToast, action ? 7000 : 4200);
  }

  function hideToast() {
    const el = document.getElementById("app-toast");
    if (!el) return;
    el.className = "";
    document.getElementById("app-toast-msg").textContent = "";
    document.getElementById("app-toast-action").hidden = true;
  }

  // Vor riskanten Aktionen Zustand merken, damit man sie rückgängig machen kann
  function rememberForUndo() {
    appState.style = readStyleFromSliders();
    undoSnapshot = JSON.parse(JSON.stringify(appState));
  }

  function offerUndo(message) {
    showToast(message, "ok", { label: "Rückgängig", fn: undoLastAction });
  }

  function undoLastAction() {
    if (!undoSnapshot) return;
    appState = undoSnapshot;
    undoSnapshot = null;
    refreshAll();
    persistState();
    showToast("Rückgängig gemacht.", "ok");
  }

  function refreshAll() {
    applyStyleFromState();
    syncMetaInputsFromState();
    renderLeftEditor();
    renderA4Preview();
  }

  function asText(v) {
    if (typeof v === "string") return v;
    if (typeof v === "number") return String(v);
    return "";
  }

  // Abschnitte aus Speicher/Import aufräumen: fehlende Felder ergänzen statt alles zu verwerfen.
  // Gibt null zurück, wenn die Struktur gar nicht passt.
  function sanitizeSections(raw) {
    if (!Array.isArray(raw) || raw.length === 0) return null;
    const ids = new Set();
    const out = [];
    for (const sec of raw) {
      if (!sec || typeof sec !== "object" || !Array.isArray(sec.rows)) return null;
      const rows = sec.rows
        .filter((r) => r && typeof r === "object")
        .map((r) => ({
          target: asText(r.target),
          tasks: asText(r.tasks),
          warning: asText(r.warning),
          done: r.done === true,
        }));
      if (rows.length === 0) rows.push(blankRow());
      let id = asText(sec.id) || "sec-" + (out.length + 1);
      while (ids.has(id)) id += "x";
      ids.add(id);
      out.push({
        id,
        title: asText(sec.title),
        col1Header: asText(sec.col1Header) || "Station",
        col2Header: asText(sec.col2Header) || "Auszuführende Arbeiten",
        col3Header: asText(sec.col3Header) || "Erledigt",
        rows,
      });
    }
    return out;
  }

  function normalizeState(raw) {
    if (!raw || typeof raw !== "object") return null;
    const base = createDefaultState();
    const merged = {
      mainTitle: typeof raw.mainTitle === "string" ? raw.mainTitle : base.mainTitle,
      subTitle: typeof raw.subTitle === "string" ? raw.subTitle : base.subTitle,
      datum: typeof raw.datum === "string" ? raw.datum : base.datum,
      schicht: typeof raw.schicht === "string" ? raw.schicht : base.schicht,
      sigLeft: typeof raw.sigLeft === "string" ? raw.sigLeft : "",
      sigRight: typeof raw.sigRight === "string" ? raw.sigRight : "",
      sigLabelLeft:
        typeof raw.sigLabelLeft === "string" ? raw.sigLabelLeft : base.sigLabelLeft,
      sigLabelRight:
        typeof raw.sigLabelRight === "string" ? raw.sigLabelRight : base.sigLabelRight,
      footerText: typeof raw.footerText === "string" ? raw.footerText : base.footerText,
      logo: normalizeLogo(raw.logo),
      theme: typeof raw.theme === "string" && THEMES[raw.theme] ? raw.theme : base.theme,
      customColor: isHexColor(raw.customColor) ? raw.customColor : base.customColor,
      style: {
        padY: Number(raw.style && raw.style.padY) || base.style.padY,
        minH: Number(raw.style && raw.style.minH) || base.style.minH,
        fontSize: Number(raw.style && raw.style.fontSize) || base.style.fontSize,
        checkSize: Number(raw.style && raw.style.checkSize) || base.style.checkSize,
        secGap: Number(raw.style && raw.style.secGap) || base.style.secGap,
      },
      sections: sanitizeSections(raw.sections) || base.sections,
    };
    return merged;
  }

  function isHexColor(v) {
    return typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v);
  }

  function normalizeLogo(raw) {
    if (!raw || typeof raw !== "object") return null;
    if (typeof raw.src !== "string" || !LOGO_SRC_RE.test(raw.src)) return null;
    const h = Number(raw.height);
    return {
      src: raw.src,
      height: h >= 20 && h <= 70 ? h : 40,
      position: raw.position === "right" ? "right" : "left",
      plate: raw.plate !== false,
    };
  }

  function readStyleFromSliders() {
    return {
      padY: Number(document.getElementById("slider-row-pad").value),
      minH: Number(document.getElementById("slider-row-minh").value),
      fontSize: Number(document.getElementById("slider-font-size").value),
      checkSize: Number(document.getElementById("slider-check-size").value),
      secGap: Number(document.getElementById("slider-sec-gap").value),
    };
  }

  function persistState() {
    try {
      appState.style = readStyleFromSliders();
      const payload = { version: STORAGE_VERSION, savedAt: new Date().toISOString(), data: appState };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch (e) {
      console.warn("Speichern fehlgeschlagen:", e);
      if (e && e.name === "QuotaExceededError") {
        showToast("Browser-Speicher voll – bitte ein kleineres Logo verwenden.", "error");
      }
    }
  }

  function schedulePersist() {
    clearTimeout(persistTimer);
    persistTimer = setTimeout(persistState, 200);
  }

  function loadStateFromStorage() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return false;
      if (parsed.version !== STORAGE_VERSION) return false;
      const normalized = normalizeState(parsed.data);
      if (!normalized) return false;
      appState = normalized;
      return true;
    } catch (e) {
      console.warn("Gespeicherter Zustand ungültig, verwende Standard:", e);
      try {
        localStorage.removeItem(STORAGE_KEY);
      } catch (_) {}
      return false;
    }
  }

  function exportStateJson() {
    appState.style = readStyleFromSliders();
    const payload = {
      version: STORAGE_VERSION,
      exportedAt: new Date().toISOString(),
      app: "wartungsliste",
      data: appState,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const d = new Date();
    const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    a.download = `wartungsliste-${stamp}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast("Datei gespeichert.", "ok");
  }

  function importStateJson(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onerror = () => showToast("Datei konnte nicht gelesen werden.", "error");
    reader.onload = () => {
      try {
        let parsed;
        try {
          parsed = JSON.parse(reader.result);
        } catch (_) {
          throw new Error("Das ist keine gültige Sicherungsdatei.");
        }
        if (!parsed || typeof parsed !== "object") throw new Error("Das ist keine gültige Sicherungsdatei.");
        const data = parsed.data || parsed;
        if (parsed.version != null && parsed.version !== STORAGE_VERSION) {
          throw new Error("Die Datei stammt aus einer anderen Version (" + parsed.version + ").");
        }
        if (!sanitizeSections(data.sections)) {
          throw new Error("Die Datei enthält keine Wartungsliste.");
        }
        const normalized = normalizeState(data);
        if (!normalized) throw new Error("Datenstruktur ungültig");
        rememberForUndo();
        appState = normalized;
        refreshAll();
        persistState();
        offerUndo("Datei geladen.");
      } catch (e) {
        showToast("Import fehlgeschlagen: " + (e.message || "ungültige Datei"), "error");
      }
    };
    reader.readAsText(file);
  }

  function applyStyleFromState() {
    const s = appState.style || createDefaultState().style;
    setSlidersValues(s.padY, s.minH, s.fontSize, s.checkSize, s.secGap, true);
  }

  window.addEventListener("DOMContentLoaded", () => {
    defaultState = createDefaultState();
    const loaded = loadStateFromStorage();
    if (!loaded) {
      appState = JSON.parse(JSON.stringify(defaultState));
    }
    renderThemeSwatches();
    refreshAll();
    handleViewportScaling();
    window.addEventListener("resize", handleViewportScaling);
    setupTabKeyboard();
    setupLogoInput();

    const scroller = document.getElementById("editor-scroll");
    if (scroller) scroller.addEventListener("keydown", onEditorKeydown);
    const dateInput = document.getElementById("inp-datum");
    if (dateInput) dateInput.addEventListener("change", applyDateFormat);

    // Logo lädt asynchron – danach Seitenpassung neu prüfen
    const outLogo = document.getElementById("out-logo");
    if (outLogo) outLogo.addEventListener("load", checkPageFit);

    const importInput = document.getElementById("inp-import-json");
    if (importInput) {
      importInput.addEventListener("change", (ev) => {
        const f = ev.target.files && ev.target.files[0];
        importStateJson(f);
        ev.target.value = "";
      });
    }
  });

  function switchTab(tabId) {
    const tabs = ["tab-tasks", "tab-meta", "tab-style"];
    tabs.forEach((id) => {
      const el = document.getElementById(id);
      const btn = document.getElementById("btn-" + id);
      if (!el || !btn) return;
      const selected = id === tabId;
      el.classList.toggle("hidden", !selected);
      el.toggleAttribute("hidden", !selected);
      btn.setAttribute("aria-selected", selected ? "true" : "false");
      btn.setAttribute("tabindex", selected ? "0" : "-1");
    });
    const scroller = document.getElementById("editor-scroll");
    if (scroller) scroller.scrollTop = 0;
    if (tabId === "tab-tasks") autosizeTextareas();
  }

  // Pfeiltasten-Navigation zwischen den Tabs (WAI-ARIA Tabs-Pattern)
  function setupTabKeyboard() {
    const ids = ["tab-tasks", "tab-meta", "tab-style"];
    ids.forEach((id, i) => {
      const btn = document.getElementById("btn-" + id);
      if (!btn) return;
      btn.addEventListener("keydown", (ev) => {
        let next = null;
        if (ev.key === "ArrowRight") next = ids[(i + 1) % ids.length];
        else if (ev.key === "ArrowLeft") next = ids[(i - 1 + ids.length) % ids.length];
        else if (ev.key === "Home") next = ids[0];
        else if (ev.key === "End") next = ids[ids.length - 1];
        if (!next) return;
        ev.preventDefault();
        switchTab(next);
        document.getElementById("btn-" + next).focus();
      });
    });
  }

  function setMobileView(view) {
    document.body.dataset.view = view;
    document.getElementById("view-btn-editor").setAttribute("aria-selected", view === "editor" ? "true" : "false");
    document.getElementById("view-btn-preview").setAttribute("aria-selected", view === "preview" ? "true" : "false");
    if (view === "preview") handleViewportScaling();
    else autosizeTextareas();
  }

  function syncMetaInputsFromState() {
    document.getElementById("inp-main-title").value = appState.mainTitle;
    document.getElementById("inp-sub-title").value = appState.subTitle;
    document.getElementById("inp-datum").value = appState.datum;
    document.getElementById("inp-schicht").value = appState.schicht;
    document.getElementById("inp-sig-left").value = appState.sigLeft;
    document.getElementById("inp-sig-right").value = appState.sigRight;
    document.getElementById("inp-sig-label-left").value = appState.sigLabelLeft;
    document.getElementById("inp-sig-label-right").value = appState.sigLabelRight;
    document.getElementById("inp-footer-text").value = appState.footerText;
    syncLogoControls();
    syncThemeSwatches();
  }

  function updateMetaFromInputs() {
    appState.mainTitle = document.getElementById("inp-main-title").value;
    appState.subTitle = document.getElementById("inp-sub-title").value;
    appState.datum = document.getElementById("inp-datum").value;
    appState.schicht = document.getElementById("inp-schicht").value;
    appState.sigLeft = document.getElementById("inp-sig-left").value;
    appState.sigRight = document.getElementById("inp-sig-right").value;
    appState.sigLabelLeft = document.getElementById("inp-sig-label-left").value;
    appState.sigLabelRight = document.getElementById("inp-sig-label-right").value;
    appState.footerText = document.getElementById("inp-footer-text").value;
    renderA4Preview();
    schedulePersist();
  }

  function setTodayDate() {
    appState.datum = formatDateDE(new Date());
    document.getElementById("inp-datum").value = appState.datum;
    renderA4Preview();
    schedulePersist();
  }

  function clearHeaderFields() {
    appState.datum = "";
    appState.schicht = "";
    document.getElementById("inp-datum").value = "";
    document.getElementById("inp-schicht").value = "";
    renderA4Preview();
    schedulePersist();
  }

  function clearSignatures() {
    appState.sigLeft = "";
    appState.sigRight = "";
    document.getElementById("inp-sig-left").value = "";
    document.getElementById("inp-sig-right").value = "";
    renderA4Preview();
    schedulePersist();
  }

  function blankRow() {
    return { target: "", tasks: "", warning: "", done: false };
  }

  // Fokus (und Cursor) merken, damit ein Neuaufbau des Editors die Tastatur nicht "verliert"
  function captureFocus(container) {
    const el = document.activeElement;
    if (!el || !el.id || !container.contains(el)) return null;
    const info = { id: el.id };
    if (typeof el.selectionStart === "number") {
      info.start = el.selectionStart;
      info.end = el.selectionEnd;
    }
    return info;
  }

  function restoreFocus(info) {
    if (!info) return;
    const el = document.getElementById(info.id);
    if (!el || el.disabled || el.offsetParent === null) return;
    el.focus({ preventScroll: true });
    if (typeof el.setSelectionRange === "function" && el.type !== "checkbox") {
      const len = el.value.length;
      if (info.select === "all") el.select();
      else if (info.select === "end" || info.start == null) el.setSelectionRange(len, len);
      else el.setSelectionRange(Math.min(info.start, len), Math.min(info.end, len));
    }
    if (info.scroll) el.scrollIntoView({ block: "nearest" });
  }

  function renderLeftEditor() {
    const container = document.getElementById("sections-editor-container");
    const scroller = document.getElementById("editor-scroll");
    const keepScroll = scroller ? scroller.scrollTop : 0;
    const focusInfo = pendingFocus || captureFocus(container);
    pendingFocus = null;
    container.innerHTML = "";
    const secCount = appState.sections.length;

    appState.sections.forEach((sec, sIdx) => {
      const secCard = document.createElement("div");
      secCard.className = "sec-card";
      secCard.setAttribute("role", "group");
      secCard.setAttribute("aria-label", sec.title || "Abschnitt");
      const colsOpen = openColumnEditors.has(sec.id);
      const col1 = escapeHtml(sec.col1Header || "Station");
      const col2 = escapeHtml(sec.col2Header || "Arbeiten");

      let rowsHtml = "";
      sec.rows.forEach((row, rIdx) => {
        const hasWarning = row.warning && row.warning.trim().length > 0;
        const k = `${sIdx}-${rIdx}`;
        const a = `${sIdx}, ${rIdx}`;
        rowsHtml += `
            <div class="row-card ${row.done ? "is-done" : ""}" data-s="${sIdx}" data-r="${rIdx}">
              <span class="row-num" aria-hidden="true">${rIdx + 1}</span>
              <div class="row-top">
                <input id="row-target-${k}" type="text" value="${escapeHtml(row.target)}" oninput="updateRowField(${a}, 'target', this.value)" placeholder="${col1}" class="field row-target" aria-label="${col1}, Zeile ${rIdx + 1}" autocomplete="off" enterkeyhint="next">
                <div class="row-tools">
                  <label class="done-check" title="Kästchen im Ausdruck schon abhaken">
                    <input type="checkbox" id="row-done-${k}" tabindex="-1" ${row.done ? "checked" : ""} onchange="toggleRowDone(${a})"> <span>erledigt</span>
                  </label>
                  <button type="button" id="row-warnbtn-${k}" tabindex="-1" onclick="toggleWarningField(${a})" class="mini-btn ${hasWarning ? "is-warn-on" : ""}" title="Roter Warnhinweis an/aus (Alt+W)" aria-label="Warnhinweis an/aus" aria-pressed="${hasWarning ? "true" : "false"}">
                    <i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
                  </button>
                  <button type="button" id="row-up-${k}" tabindex="-1" onclick="moveRow(${a}, -1)" ${rIdx === 0 ? "disabled" : ""} class="mini-btn" title="Nach oben (Alt+↑)" aria-label="Zeile nach oben">
                    <i class="fa-solid fa-arrow-up" aria-hidden="true"></i>
                  </button>
                  <button type="button" id="row-down-${k}" tabindex="-1" onclick="moveRow(${a}, 1)" ${rIdx === sec.rows.length - 1 ? "disabled" : ""} class="mini-btn" title="Nach unten (Alt+↓)" aria-label="Zeile nach unten">
                    <i class="fa-solid fa-arrow-down" aria-hidden="true"></i>
                  </button>
                  <button type="button" id="row-del-${k}" tabindex="-1" onclick="deleteRow(${a})" class="mini-btn is-danger" title="Zeile löschen (Alt+Entf)" aria-label="Zeile löschen">
                    <i class="fa-solid fa-trash-can" aria-hidden="true"></i>
                  </button>
                </div>
              </div>
              <div class="row-body">
                <textarea id="row-tasks-${k}" rows="1" oninput="updateRowField(${a}, 'tasks', this.value); autosizeTextarea(this)" placeholder="${col2} – eine Aufgabe pro Zeile" class="field" aria-label="${col2}, Zeile ${rIdx + 1}" enterkeyhint="enter">${escapeHtml(row.tasks)}</textarea>
                <div id="warn-wrap-${k}" class="warn-wrap" ${hasWarning ? "" : "hidden"}>
                  <i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
                  <input id="row-warn-${k}" type="text" value="${escapeHtml(row.warning)}" oninput="updateRowField(${a}, 'warning', this.value)" placeholder="Warnhinweis, z. B. Wichtig: Schubladen abstauben!" class="field" aria-label="Warnhinweis, Zeile ${rIdx + 1}" autocomplete="off" enterkeyhint="next">
                </div>
              </div>
            </div>
          `;
      });

      secCard.innerHTML = `
          <div class="sec-card-head">
            <input id="sec-title-${sIdx}" type="text" value="${escapeHtml(sec.title)}" oninput="updateSectionField(${sIdx}, 'title', this.value)" placeholder="Abschnittstitel" class="field field-title" aria-label="Abschnittstitel" autocomplete="off" enterkeyhint="next">
            <button type="button" id="sec-cols-${sIdx}" onclick="toggleColumnEditor(${sIdx})" class="mini-btn ${colsOpen ? "is-on" : ""}" title="Spaltenüberschriften ändern" aria-label="Spaltenüberschriften ändern" aria-expanded="${colsOpen ? "true" : "false"}">
              <i class="fa-solid fa-table-columns" aria-hidden="true"></i>
            </button>
            <button type="button" id="sec-up-${sIdx}" onclick="moveSection(${sIdx}, -1)" ${sIdx === 0 ? "disabled" : ""} class="mini-btn" title="Abschnitt nach oben" aria-label="Abschnitt nach oben">
              <i class="fa-solid fa-arrow-up" aria-hidden="true"></i>
            </button>
            <button type="button" id="sec-down-${sIdx}" onclick="moveSection(${sIdx}, 1)" ${sIdx === secCount - 1 ? "disabled" : ""} class="mini-btn" title="Abschnitt nach unten" aria-label="Abschnitt nach unten">
              <i class="fa-solid fa-arrow-down" aria-hidden="true"></i>
            </button>
            <button type="button" id="sec-del-${sIdx}" onclick="deleteSection(${sIdx})" ${secCount <= 1 ? "disabled" : ""} class="mini-btn is-danger" title="Abschnitt löschen" aria-label="Abschnitt löschen">
              <i class="fa-solid fa-trash-can" aria-hidden="true"></i>
            </button>
          </div>
          <div class="sec-cols" ${colsOpen ? "" : "hidden"}>
            <div>
              <label for="sec-col1-${sIdx}" class="field-label">Spalte 1</label>
              <input id="sec-col1-${sIdx}" type="text" value="${escapeHtml(sec.col1Header)}" oninput="updateSectionField(${sIdx}, 'col1Header', this.value)" class="field" autocomplete="off" enterkeyhint="next">
            </div>
            <div>
              <label for="sec-col2-${sIdx}" class="field-label">Spalte 2</label>
              <input id="sec-col2-${sIdx}" type="text" value="${escapeHtml(sec.col2Header)}" oninput="updateSectionField(${sIdx}, 'col2Header', this.value)" class="field" autocomplete="off" enterkeyhint="next">
            </div>
            <div>
              <label for="sec-col3-${sIdx}" class="field-label">Spalte 3</label>
              <input id="sec-col3-${sIdx}" type="text" value="${escapeHtml(sec.col3Header)}" oninput="updateSectionField(${sIdx}, 'col3Header', this.value)" class="field" autocomplete="off" enterkeyhint="next">
            </div>
          </div>
          <div class="sec-rows">
            ${rowsHtml}
            <button type="button" id="sec-add-${sIdx}" onclick="addRow(${sIdx})" class="add-row-btn" aria-label="Zeile zu ${escapeHtml(sec.title || "Abschnitt")} hinzufügen">
              <i class="fa-solid fa-plus" aria-hidden="true"></i> Zeile hinzufügen
            </button>
          </div>
        `;

      container.appendChild(secCard);
    });

    updateToggleAllButtonLabel();
    autosizeTextareas();
    if (scroller) scroller.scrollTop = keepScroll;
    restoreFocus(focusInfo);
  }

  /* ---------- Tastatur ---------- */

  // Alle sichtbaren Textfelder des Editors in Lesereihenfolge
  function navFields() {
    return Array.from(
      document.querySelectorAll('#editor-scroll input[type="text"], #editor-scroll textarea')
    ).filter((el) => el.offsetParent !== null && !el.disabled);
  }

  function focusField(el) {
    if (!el) return;
    el.focus({ preventScroll: true });
    if (el.tagName === "TEXTAREA") el.setSelectionRange(el.value.length, el.value.length);
    else el.select();
    el.scrollIntoView({ block: "nearest" });
  }

  function rowOf(el) {
    const card = el.closest(".row-card");
    if (!card) return null;
    return { card, s: Number(card.dataset.s), r: Number(card.dataset.r) };
  }

  // Zum nächsten/vorigen Feld. Am Ende eines Abschnitts entsteht automatisch eine neue Zeile.
  function goToField(el, dir) {
    const fields = navFields();
    const i = fields.indexOf(el);
    const next = fields[i + dir];
    const ctx = rowOf(el);
    if (dir > 0 && ctx && !(next && ctx.card.contains(next))) {
      const sec = appState.sections[ctx.s];
      const row = sec.rows[ctx.r];
      const isLastRow = ctx.r === sec.rows.length - 1;
      if (isLastRow && (row.target.trim() || row.tasks.trim())) {
        addRow(ctx.s);
        return;
      }
    }
    if (next) focusField(next);
  }

  // **fett** um die Markierung setzen oder wieder entfernen
  function toggleBold(el) {
    const v = el.value;
    let a = el.selectionStart;
    let b = el.selectionEnd;
    const sel = v.slice(a, b);
    if (a === b) {
      el.setRangeText("****", a, b, "end");
      el.setSelectionRange(a + 2, a + 2);
    } else if (sel.length >= 4 && sel.startsWith("**") && sel.endsWith("**")) {
      el.setRangeText(sel.slice(2, -2), a, b, "select");
    } else if (v.slice(a - 2, a) === "**" && v.slice(b, b + 2) === "**") {
      el.setRangeText(sel, a - 2, b + 2, "select");
    } else {
      el.setRangeText("**" + sel + "**", a, b, "end");
      el.setSelectionRange(a + 2, b + 2);
    }
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function onEditorKeydown(ev) {
    const el = ev.target;
    if (!el || ev.isComposing) return;
    const isInput = el.tagName === "INPUT" && el.type === "text";
    const isArea = el.tagName === "TEXTAREA";
    if (!isInput && !isArea) return;
    const mod = ev.ctrlKey || ev.metaKey;
    const ctx = rowOf(el);

    if (ctx && ev.altKey && !mod) {
      if (ev.key === "ArrowUp" || ev.key === "ArrowDown") {
        ev.preventDefault();
        moveRow(ctx.s, ctx.r, ev.key === "ArrowUp" ? -1 : 1);
        return;
      }
      if (ev.key === "Delete") {
        ev.preventDefault();
        deleteRow(ctx.s, ctx.r);
        return;
      }
      if (ev.key === "w" || ev.key === "W") {
        ev.preventDefault();
        toggleWarningField(ctx.s, ctx.r);
        return;
      }
    }

    if (isArea && mod && !ev.altKey && (ev.key === "b" || ev.key === "B")) {
      ev.preventDefault();
      toggleBold(el);
      return;
    }

    if (ev.key !== "Enter" || ev.altKey) return;

    if (isArea && !mod) {
      if (ev.shiftKey) return; // Umschalt+Enter: immer neue Zeile
      const v = el.value;
      const atEnd = el.selectionStart === v.length && el.selectionEnd === v.length;
      const onEmptyLine = v === "" || v.endsWith("\n");
      if (!(atEnd && onEmptyLine)) return; // normale neue Aufgabe
      if (v.endsWith("\n")) {
        el.value = v.replace(/\n+$/, "");
        el.dispatchEvent(new Event("input", { bubbles: true }));
      }
    }

    ev.preventDefault();
    if (el.id === "inp-datum") applyDateFormat();
    goToField(el, ev.shiftKey && isInput ? -1 : 1);
  }

  /* ---------- Datum ---------- */

  // "5.12.26", "05/12/2026", "051226", "2026-12-05", "5.12." -> "05.12.2026".
  // Alles andere (z. B. "KW 49") bleibt unverändert stehen.
  function normalizeDateText(text) {
    const s = String(text || "").trim();
    if (!s) return "";
    if (/^heute$/i.test(s)) return formatDateDE(new Date());
    let d, m, y, mt;
    if ((mt = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) {
      [, y, m, d] = mt;
    } else if ((mt = s.match(/^(\d{1,2})[.,\/\- ](\d{1,2})(?:[.,\/\- ](\d{4}|\d{2}))?\.?$/))) {
      [, d, m, y] = mt;
    } else if ((mt = s.match(/^(\d{2})(\d{2})(\d{4}|\d{2})?$/))) {
      [, d, m, y] = mt;
    } else {
      return text;
    }
    d = Number(d);
    m = Number(m);
    y = y == null ? new Date().getFullYear() : Number(y);
    if (y < 100) y += 2000;
    const date = new Date(y, m - 1, d);
    if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) return text;
    return formatDateDE(date);
  }

  function applyDateFormat() {
    const inp = document.getElementById("inp-datum");
    if (!inp) return;
    const fixed = normalizeDateText(inp.value);
    if (fixed === inp.value) return;
    inp.value = fixed;
    updateMetaFromInputs();
  }

  function autosizeTextarea(el) {
    if (!el || el.offsetParent === null) return;
    el.style.height = "auto";
    el.style.height = el.scrollHeight + 2 + "px";
  }

  function autosizeTextareas() {
    document
      .querySelectorAll("#sections-editor-container textarea")
      .forEach(autosizeTextarea);
  }

  function toggleColumnEditor(sIdx) {
    const id = appState.sections[sIdx].id;
    if (openColumnEditors.has(id)) openColumnEditors.delete(id);
    else openColumnEditors.add(id);
    renderLeftEditor();
  }

  function newSectionId() {
    let n = appState.sections.length + 1;
    const ids = new Set(appState.sections.map((s) => s.id));
    while (ids.has("sec-" + n)) n++;
    return "sec-" + n;
  }

  function addSection() {
    const nr = appState.sections.length + 1;
    appState.sections.push({
      id: newSectionId(),
      title: nr + ". NEUER ABSCHNITT",
      col1Header: "Station",
      col2Header: "Auszuführende Arbeiten",
      col3Header: "Erledigt",
      rows: [blankRow()],
    });
    renderLeftEditor();
    renderA4Preview();
    schedulePersist();
    const input = document.getElementById("sec-title-" + (appState.sections.length - 1));
    if (input) {
      input.focus({ preventScroll: true });
      input.select();
      input.scrollIntoView({ block: "center" });
    }
  }

  function deleteSection(sIdx) {
    if (appState.sections.length <= 1) return;
    rememberForUndo();
    const removed = appState.sections.splice(sIdx, 1)[0];
    openColumnEditors.delete(removed.id);
    renderLeftEditor();
    renderA4Preview();
    schedulePersist();
    offerUndo("Abschnitt gelöscht.");
  }

  function moveSection(sIdx, dir) {
    const secs = appState.sections;
    const newIdx = sIdx + dir;
    if (newIdx < 0 || newIdx >= secs.length) return;
    [secs[sIdx], secs[newIdx]] = [secs[newIdx], secs[sIdx]];
    const active = document.activeElement;
    const m = active && active.id ? active.id.match(/^sec-(up|down)-(\d+)$/) : null;
    if (m && Number(m[2]) === sIdx) pendingFocus = { id: `sec-${m[1]}-${newIdx}`, scroll: true };
    renderLeftEditor();
    if (m && document.activeElement === document.body) {
      const title = document.getElementById("sec-title-" + newIdx);
      if (title) title.focus({ preventScroll: true });
    }
    renderA4Preview();
    schedulePersist();
  }

  /* ---------- Logo ---------- */

  function setupLogoInput() {
    const input = document.getElementById("inp-logo");
    const drop = document.getElementById("logo-drop");
    if (!input || !drop) return;
    input.addEventListener("change", (ev) => {
      const f = ev.target.files && ev.target.files[0];
      handleLogoFile(f);
      ev.target.value = "";
    });
    ["dragenter", "dragover"].forEach((type) =>
      drop.addEventListener(type, (ev) => {
        ev.preventDefault();
        drop.classList.add("is-dragover");
      })
    );
    ["dragleave", "drop"].forEach((type) =>
      drop.addEventListener(type, () => drop.classList.remove("is-dragover"))
    );
    drop.addEventListener("drop", (ev) => {
      ev.preventDefault();
      const f = ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files[0];
      handleLogoFile(f);
    });
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error("Datei konnte nicht gelesen werden."));
      reader.readAsDataURL(file);
    });
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Bild konnte nicht geladen werden."));
      img.src = src;
    });
  }

  // Raster-Logos auf max. LOGO_MAX_EDGE verkleinern, damit localStorage nicht überläuft
  async function prepareLogoSrc(file) {
    const dataUrl = await readFileAsDataUrl(file);
    if (file.type === "image/svg+xml" || file.type === "image/gif") return dataUrl;
    const img = await loadImage(dataUrl);
    const scale = Math.min(1, LOGO_MAX_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
    if (scale === 1 && file.size < 300 * 1024) return dataUrl;
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
    const png = canvas.toDataURL("image/png");
    if (png.length < 500 * 1024) return png;
    return canvas.toDataURL("image/webp", 0.9);
  }

  async function handleLogoFile(file) {
    if (!file) return;
    if (!/^image\/(png|jpeg|webp|gif|svg\+xml)$/.test(file.type)) {
      showToast("Bitte ein Bild wählen (PNG, JPG, SVG oder WebP).", "error");
      return;
    }
    if (file.size > LOGO_MAX_BYTES) {
      showToast("Bild ist zu groß (max. 8 MB).", "error");
      return;
    }
    try {
      const src = await prepareLogoSrc(file);
      if (!LOGO_SRC_RE.test(src)) throw new Error("Bildformat wird nicht unterstützt.");
      const prev = appState.logo || {};
      appState.logo = {
        src,
        height: prev.height || 40,
        position: prev.position || "left",
        plate: prev.plate !== undefined ? prev.plate : true,
      };
      syncLogoControls();
      renderA4Preview();
      persistState();
      showToast("Logo hinzugefügt.", "ok");
    } catch (e) {
      showToast(e.message || "Logo konnte nicht geladen werden.", "error");
    }
  }

  function removeLogo() {
    if (!appState.logo) return;
    rememberForUndo();
    appState.logo = null;
    syncLogoControls();
    renderA4Preview();
    persistState();
    offerUndo("Logo entfernt.");
  }

  function updateLogoOptions() {
    if (!appState.logo) return;
    appState.logo.height = Number(document.getElementById("slider-logo-size").value);
    appState.logo.plate = document.getElementById("chk-logo-plate").checked;
    document.getElementById("val-logo-size").textContent = appState.logo.height + "px";
    renderA4Preview();
    schedulePersist();
  }

  function setLogoPosition(pos) {
    if (!appState.logo) return;
    appState.logo.position = pos === "right" ? "right" : "left";
    syncLogoControls();
    renderA4Preview();
    schedulePersist();
  }

  function syncLogoControls() {
    const logo = appState.logo;
    const thumb = document.getElementById("logo-thumb");
    const empty = document.getElementById("logo-drop-empty");
    const opts = document.getElementById("logo-options");
    const removeBtn = document.getElementById("btn-logo-remove");
    if (!thumb) return;
    if (logo) {
      thumb.src = logo.src;
      thumb.hidden = false;
      empty.hidden = true;
      opts.hidden = false;
      removeBtn.hidden = false;
      document.getElementById("slider-logo-size").value = logo.height;
      document.getElementById("val-logo-size").textContent = logo.height + "px";
      document.getElementById("chk-logo-plate").checked = logo.plate;
      document.getElementById("logo-pos-left").setAttribute("aria-checked", logo.position === "left" ? "true" : "false");
      document.getElementById("logo-pos-right").setAttribute("aria-checked", logo.position === "right" ? "true" : "false");
    } else {
      thumb.removeAttribute("src");
      thumb.hidden = true;
      empty.hidden = false;
      opts.hidden = true;
      removeBtn.hidden = true;
    }
  }

  function renderLogoPreview() {
    const wrap = document.getElementById("out-logo-wrap");
    const img = document.getElementById("out-logo");
    const banner = document.getElementById("out-banner");
    const logo = appState.logo;
    if (!wrap || !img || !banner) return;
    if (logo) {
      if (img.getAttribute("src") !== logo.src) img.src = logo.src;
      wrap.hidden = false;
      wrap.classList.toggle("has-plate", logo.plate);
      banner.classList.toggle("logo-right", logo.position === "right");
      document.documentElement.style.setProperty("--logo-h", logo.height + "px");
    } else {
      img.removeAttribute("src");
      wrap.hidden = true;
      banner.classList.remove("logo-right");
    }
  }

  /* ---------- Farbschema ---------- */

  function hexToRgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function isLightColor(hex) {
    const [r, g, b] = hexToRgb(hex).map((v) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.45;
  }

  function mixHex(hex, withHex, amount) {
    const a = hexToRgb(hex);
    const b = hexToRgb(withHex);
    const m = a.map((v, i) => Math.round(v + (b[i] - v) * amount));
    return "#" + m.map((v) => v.toString(16).padStart(2, "0")).join("");
  }

  function resolveTheme() {
    const key = THEMES[appState.theme] ? appState.theme : "slate";
    if (key === "custom") {
      const c = isHexColor(appState.customColor) ? appState.customColor : "#0f4c81";
      const light = isLightColor(c);
      return {
        brand: c,
        brand2: mixHex(c, light ? "#000000" : "#ffffff", 0.12),
        accent: mixHex(c, light ? "#000000" : "#ffffff", 0.5),
      };
    }
    return THEMES[key];
  }

  function applyTheme() {
    const sheet = document.getElementById("a4-sheet");
    if (!sheet) return;
    const t = resolveTheme();
    const light = isLightColor(t.brand);
    sheet.style.setProperty("--brand", t.brand);
    sheet.style.setProperty("--brand-2", t.brand2);
    sheet.style.setProperty("--accent", t.accent);
    sheet.style.setProperty("--brand-fg", light ? "#1e293b" : "#ffffff");
    sheet.style.setProperty("--brand-fg-muted", light ? "#475569" : "#cbd5e1");
    sheet.classList.toggle("theme-eco", appState.theme === "eco");
  }

  function renderThemeSwatches() {
    const host = document.getElementById("theme-swatches");
    if (!host) return;
    host.innerHTML = Object.keys(THEMES)
      .map((key) => {
        const t = THEMES[key];
        if (key === "custom") {
          return `
            <label class="swatch" role="radio" data-theme="custom" aria-checked="false" title="Eigene Farbe wählen" onclick="setTheme('custom')">
              <span class="swatch-dot" id="swatch-custom-dot" style="background:${appState.customColor}"><span class="flex items-center justify-center text-white/90 text-[11px]"><i class="fa-solid fa-eye-dropper" aria-hidden="true"></i></span></span>
              Eigene
              <input type="color" id="inp-custom-color" value="${appState.customColor}" oninput="setCustomColor(this.value)" aria-label="Eigene Farbe wählen">
            </label>`;
        }
        const dot =
          key === "eco"
            ? `<span style="background:#fff"></span><span style="background:#fff;box-shadow:inset 1px 0 0 #1e293b"></span>`
            : `<span style="background:${t.brand}"></span><span style="background:${t.accent}"></span>`;
        return `
          <button type="button" class="swatch" role="radio" data-theme="${key}" aria-checked="false" onclick="setTheme('${key}')">
            <span class="swatch-dot">${dot}</span>
            ${t.label}
          </button>`;
      })
      .join("");
  }

  function syncThemeSwatches() {
    document.querySelectorAll("#theme-swatches .swatch").forEach((el) => {
      el.setAttribute("aria-checked", el.dataset.theme === appState.theme ? "true" : "false");
    });
    const color = document.getElementById("inp-custom-color");
    const dot = document.getElementById("swatch-custom-dot");
    if (color) color.value = appState.customColor;
    if (dot) dot.style.background = appState.customColor;
  }

  function setTheme(key) {
    if (!THEMES[key]) return;
    appState.theme = key;
    syncThemeSwatches();
    renderA4Preview();
    schedulePersist();
  }

  function setCustomColor(hex) {
    if (!isHexColor(hex)) return;
    appState.customColor = hex;
    appState.theme = "custom";
    syncThemeSwatches();
    renderA4Preview();
    schedulePersist();
  }

  function updateSectionField(sIdx, field, val) {
    appState.sections[sIdx][field] = val;
    renderA4Preview();
    schedulePersist();
  }

  function updateRowField(sIdx, rIdx, field, val) {
    appState.sections[sIdx].rows[rIdx][field] = val;
    renderA4Preview();
    schedulePersist();
  }

  function toggleRowDone(sIdx, rIdx) {
    appState.sections[sIdx].rows[rIdx].done = !appState.sections[sIdx].rows[rIdx].done;
    renderLeftEditor();
    renderA4Preview();
    schedulePersist();
  }

  // Liegt der Fokus in dieser Zeile? Dann wandert er mit (z. B. beim Verschieben).
  function focusKindInRow(sIdx, rIdx) {
    const el = document.activeElement;
    const m = el && el.id ? el.id.match(/^row-([a-z]+)-(\d+)-(\d+)$/) : null;
    if (!m || Number(m[2]) !== sIdx || Number(m[3]) !== rIdx) return null;
    return m[1];
  }

  function toggleWarningField(sIdx, rIdx) {
    const row = appState.sections[sIdx].rows[rIdx];
    const isOn = row.warning.trim().length > 0;
    if (isOn) {
      row.warning = "";
      pendingFocus = { id: `row-tasks-${sIdx}-${rIdx}`, select: "end" };
    } else {
      row.warning = "Wichtig: ";
      pendingFocus = { id: `row-warn-${sIdx}-${rIdx}`, select: "end", scroll: true };
    }
    renderLeftEditor();
    renderA4Preview();
    schedulePersist();
  }

  function addRow(sIdx) {
    const rows = appState.sections[sIdx].rows;
    rows.push(blankRow());
    pendingFocus = { id: `row-target-${sIdx}-${rows.length - 1}`, scroll: true };
    renderLeftEditor();
    renderA4Preview();
    schedulePersist();
  }

  function deleteRow(sIdx, rIdx) {
    rememberForUndo();
    const rows = appState.sections[sIdx].rows;
    if (rows.length <= 1) rows[0] = blankRow();
    else rows.splice(rIdx, 1);
    pendingFocus = { id: `row-target-${sIdx}-${Math.min(rIdx, rows.length - 1)}`, select: "all", scroll: true };
    renderLeftEditor();
    renderA4Preview();
    schedulePersist();
    offerUndo("Zeile gelöscht.");
  }

  function moveRow(sIdx, rIdx, dir) {
    const rows = appState.sections[sIdx].rows;
    const newIdx = rIdx + dir;
    if (newIdx < 0 || newIdx >= rows.length) return;
    const kind = focusKindInRow(sIdx, rIdx);
    const active = document.activeElement;
    [rows[rIdx], rows[newIdx]] = [rows[newIdx], rows[rIdx]];
    if (kind) {
      pendingFocus = { id: `row-${kind}-${sIdx}-${newIdx}`, scroll: true };
      if (typeof active.selectionStart === "number") {
        pendingFocus.start = active.selectionStart;
        pendingFocus.end = active.selectionEnd;
      }
    }
    renderLeftEditor();
    // Knopf am Rand ist jetzt deaktiviert -> Fokus auf das Feld der Zeile legen
    if (kind && document.activeElement === document.body) {
      const fallback = document.getElementById(`row-target-${sIdx}-${newIdx}`);
      if (fallback) fallback.focus({ preventScroll: true });
    }
    renderA4Preview();
    schedulePersist();
  }

  // Branding (Logo, Farben, Fußzeile) bleibt beim Laden einer Vorlage erhalten
  function keepBranding(next, prev) {
    next.logo = prev.logo;
    next.theme = prev.theme;
    next.customColor = prev.customColor;
    next.footerText = prev.footerText;
    return next;
  }

  function loadStandardPreset() {
    rememberForUndo();
    defaultState = createDefaultState();
    appState = keepBranding(JSON.parse(JSON.stringify(defaultState)), appState);
    appState.datum = formatDateDE(new Date());
    setSlidersValues(4, 26, 8.5, 12.5, 9);
    syncMetaInputsFromState();
    renderLeftEditor();
    renderA4Preview();
    schedulePersist();
    offerUndo("Vorlage geladen.");
  }

  function loadBlankoPreset() {
    rememberForUndo();
    defaultState = createDefaultState();
    appState = keepBranding(JSON.parse(JSON.stringify(defaultState)), appState);
    appState.datum = "";
    appState.schicht = "";
    appState.sigLeft = "";
    appState.sigRight = "";
    appState.sections.forEach((sec) => {
      sec.rows = [blankRow(), blankRow(), blankRow(), blankRow()];
    });
    setSlidersValues(5, 32, 8.5, 12.5, 10);
    syncMetaInputsFromState();
    renderLeftEditor();
    renderA4Preview();
    schedulePersist();
    offerUndo("Leere Liste erstellt.");
  }

  function toggleAllCheckboxes() {
    const allDone = appState.sections.every((s) => s.rows.every((r) => r.done));
    const nextState = !allDone;
    appState.sections.forEach((s) => {
      s.rows.forEach((r) => {
        r.done = nextState;
      });
    });
    renderLeftEditor();
    renderA4Preview();
    schedulePersist();
  }

  function updateToggleAllButtonLabel() {
    const allDone = appState.sections.every((s) => s.rows.every((r) => r.done));
    const lbl = document.getElementById("toggle-all-label");
    if (lbl) {
      lbl.textContent = allDone ? "Alle wieder offen" : "Alle abhaken";
    }
  }

  function renderA4Preview() {
    document.getElementById("out-main-title").textContent =
      appState.mainTitle || "REINIGUNGS- UND WARTUNGSLISTE";
    document.getElementById("out-sub-title").textContent = appState.subTitle || "";

    const datumContainer = document.getElementById("out-datum-container");
    if (appState.datum && appState.datum.trim() !== "") {
      datumContainer.innerHTML = `<span class="pdf-info-val">${escapeHtml(appState.datum)}</span>`;
    } else {
      datumContainer.innerHTML = `<span class="pdf-info-line"></span>`;
    }

    const schichtContainer = document.getElementById("out-schicht-container");
    if (appState.schicht && appState.schicht.trim() !== "") {
      schichtContainer.innerHTML = `<span class="pdf-info-val">${escapeHtml(appState.schicht)}</span>`;
    } else {
      schichtContainer.innerHTML = `<span class="pdf-info-line"></span>`;
    }

    const wrapper = document.getElementById("out-sections-wrapper");
    const previewFocus = captureFocus(wrapper);
    wrapper.innerHTML = "";

    appState.sections.forEach((sec, sIdx) => {
      const secEl = document.createElement("div");
      secEl.className = "pdf-section-block";

      let tbodyHtml = "";
      sec.rows.forEach((row, rIdx) => {
        const lines = (row.tasks || "")
          .split("\n")
          // Aufzählungszeichen entfernen – aber "**fett**" am Zeilenanfang nicht anfassen
          .map((l) => l.trim().replace(/^(?:•\s*|[-*]\s+)/, "").trim())
          .filter(Boolean);

        let col2Content = "&nbsp;";
        if (lines.length > 1) {
          col2Content = `<ul class="pdf-task-list">${lines
            .map((l) => `<li>${formatRichText(l)}</li>`)
            .join("")}</ul>`;
        } else if (lines.length === 1) {
          col2Content = `<div>${formatRichText(lines[0])}</div>`;
        }

        if (row.warning && row.warning.trim() !== "") {
          col2Content += `<div class="pdf-warning-box">${escapeHtml(row.warning)}</div>`;
        }

        const col1Content =
          row.target && row.target.trim() !== "" ? escapeHtml(row.target) : "&nbsp;";
        const checkSymbol = row.done ? "☑" : "☐";

        tbodyHtml += `
            <tr>
              <td class="pdf-col-1">${col1Content}</td>
              <td class="pdf-col-2">${col2Content}</td>
              <td class="pdf-col-3 col-center">
                <button type="button" id="out-check-${sIdx}-${rIdx}" onclick="toggleRowDone(${sIdx}, ${rIdx})" class="pdf-checkbox-btn ${row.done ? "checked" : ""}" title="Klicken zum Umschalten" aria-pressed="${row.done ? "true" : "false"}" aria-label="${row.done ? "Erledigt, zum Öffnen klicken" : "Offen, zum Erledigen klicken"}">${checkSymbol}</button>
              </td>
            </tr>
          `;
      });

      secEl.innerHTML = `
          <div class="pdf-section-header">${escapeHtml(sec.title)}</div>
          <table class="pdf-table">
            <thead>
              <tr>
                <th class="pdf-col-1" scope="col">${escapeHtml(sec.col1Header)}</th>
                <th class="pdf-col-2" scope="col">${escapeHtml(sec.col2Header)}</th>
                <th class="pdf-col-3 col-center" scope="col">${escapeHtml(sec.col3Header)}</th>
              </tr>
            </thead>
            <tbody>
              ${tbodyHtml}
            </tbody>
          </table>
        `;

      wrapper.appendChild(secEl);
    });

    document.getElementById("out-sig-left").textContent = appState.sigLeft || "";
    document.getElementById("out-sig-right").textContent = appState.sigRight || "";
    document.getElementById("out-sig-label-left").textContent =
      appState.sigLabelLeft || "Ausgeführt von (Name / Unterschrift):";
    document.getElementById("out-sig-label-right").textContent =
      appState.sigLabelRight || "Kontrolliert von (Schichtleiter):";
    document.getElementById("out-footer-text").textContent = appState.footerText || "";

    renderLogoPreview();
    applyTheme();
    restoreFocus(previewFocus);

    checkPageFit();
  }

  function setSlidersValues(padY, minH, fontSize, checkSize, secGap, skipPersist) {
    document.getElementById("slider-row-pad").value = padY;
    document.getElementById("slider-row-minh").value = minH;
    document.getElementById("slider-font-size").value = fontSize;
    document.getElementById("slider-check-size").value = checkSize;
    document.getElementById("slider-sec-gap").value = secGap;
    updateStyleVariables(skipPersist);
  }

  function updateStyleVariables(skipPersist) {
    const padY = document.getElementById("slider-row-pad").value;
    const minH = document.getElementById("slider-row-minh").value;
    const fontSize = document.getElementById("slider-font-size").value;
    const checkSize = document.getElementById("slider-check-size").value;
    const secGap = document.getElementById("slider-sec-gap").value;

    document.getElementById("val-row-pad").textContent = padY + "px";
    document.getElementById("val-row-minh").textContent = minH + "px";
    document.getElementById("val-font-size").textContent = fontSize + "pt";
    document.getElementById("val-check-size").textContent = checkSize + "pt";
    document.getElementById("val-sec-gap").textContent = secGap + "px";

    const root = document.documentElement;
    root.style.setProperty("--row-pad-y", padY + "px");
    root.style.setProperty("--row-min-h", minH + "px");
    root.style.setProperty("--base-font-size", fontSize + "pt");
    root.style.setProperty("--check-size", checkSize + "pt");
    root.style.setProperty("--sec-gap", secGap + "px");

    appState.style = {
      padY: Number(padY),
      minH: Number(minH),
      fontSize: Number(fontSize),
      checkSize: Number(checkSize),
      secGap: Number(secGap),
    };

    checkPageFit();
    if (!skipPersist) schedulePersist();
  }

  function resetStyleSliders() {
    setSlidersValues(4, 26, 8.5, 12.5, 9);
  }

  function checkPageFit() {
    const inner = document.getElementById("a4-inner-content");
    const sheet = document.getElementById("a4-sheet");
    const statusEl = document.getElementById("page-fit-status");
    if (!inner || !sheet || !statusEl) return;

    const isOverflowing = inner.scrollHeight > inner.clientHeight + 2;
    if (isOverflowing) {
      sheet.classList.add("is-overflowing");
      statusEl.className = "fit-status is-bad";
      statusEl.innerHTML = `<i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i><span>Zu viel für eine Seite</span>`;
    } else {
      sheet.classList.remove("is-overflowing");
      statusEl.className = "fit-status is-ok";
      statusEl.innerHTML = `<i class="fa-solid fa-circle-check" aria-hidden="true"></i><span>Passt auf eine Seite</span>`;
    }
  }

  function autoFitPage() {
    const inner = document.getElementById("a4-inner-content");
    let padY = 5.5;
    let minH = 28;
    let fontSize = 8.75;
    let secGap = 10;
    const checkSize = Number(document.getElementById("slider-check-size").value) || 12.5;

    const apply = () => {
      setSlidersValues(padY, minH, fontSize, checkSize, secGap);
    };
    apply();

    let guard = 0;
    while (inner.scrollHeight > inner.clientHeight && guard < 25) {
      if (padY > 2) padY = Math.max(1.5, padY - 0.5);
      if (minH > 19) minH = Math.max(18, minH - 2);
      if (secGap > 5) secGap = Math.max(4, secGap - 1);
      else if (fontSize > 7.25) fontSize = Math.max(7, fontSize - 0.25);
      apply();
      guard++;
    }
    if (inner.scrollHeight > inner.clientHeight + 2) {
      showToast("Zu viel Inhalt für eine Seite – bitte Zeilen kürzen oder einen Abschnitt entfernen.", "error");
      return false;
    }
    return true;
  }

  // Zoomstufe, bei der die A4-Seite in den sichtbaren Vorschaubereich passt
  function computeAutoScale() {
    const wrapper = document.getElementById("preview-wrapper");
    const sheet = document.getElementById("a4-sheet");
    const toolbar = wrapper.firstElementChild;
    const toolbarH = toolbar ? toolbar.offsetHeight + 16 : 50;
    const padY = parseFloat(getComputedStyle(wrapper).paddingTop) * 2;
    const availW = wrapper.clientWidth - (window.innerWidth < 640 ? 36 : 40);
    const availH = wrapper.clientHeight - toolbarH - padY;
    const scaleW = availW / sheet.offsetWidth;
    const scaleH = availH / sheet.offsetHeight;
    // Auf schmalen Bildschirmen auf Breite einpassen und vertikal scrollen
    const scale = window.innerWidth < 1024 ? Math.min(scaleW, 1.15) : Math.min(scaleW, scaleH, 1.15);
    return Math.max(scale, 0.38);
  }

  function handleViewportScaling() {
    const wrapper = document.getElementById("preview-wrapper");
    const scaleContainer = document.getElementById("a4-scale-container");
    const sheet = document.getElementById("a4-sheet");
    if (!wrapper || !scaleContainer || !sheet) return;

    const scale = currentZoom === null ? computeAutoScale() : currentZoom;
    document.getElementById("zoom-label").textContent = Math.round(scale * 100) + "%";

    scaleContainer.style.transform = `scale(${scale})`;
    scaleContainer.style.height = `${Math.ceil(sheet.offsetHeight * scale + 24)}px`;
  }

  function adjustZoom(delta) {
    if (currentZoom === null) currentZoom = computeAutoScale();
    currentZoom = Math.min(1.5, Math.max(0.4, currentZoom + delta));
    handleViewportScaling();
  }

  function resetZoom() {
    currentZoom = null;
    handleViewportScaling();
  }

  function triggerPrint() {
    const inner = document.getElementById("a4-inner-content");
    if (inner && inner.scrollHeight > inner.clientHeight + 2) {
      autoFitPage();
    }
    window.print();
  }

  // Expose for inline handlers / tests
  Object.assign(window, {
    switchTab,
    setMobileView,
    updateMetaFromInputs,
    setTodayDate,
    clearHeaderFields,
    clearSignatures,
    updateSectionField,
    updateRowField,
    toggleRowDone,
    toggleWarningField,
    addRow,
    deleteRow,
    moveRow,
    loadStandardPreset,
    loadBlankoPreset,
    toggleAllCheckboxes,
    updateStyleVariables,
    resetStyleSliders,
    autoFitPage,
    adjustZoom,
    resetZoom,
    triggerPrint,
    exportStateJson,
    importStateJson,
    addSection,
    deleteSection,
    moveSection,
    toggleColumnEditor,
    autosizeTextarea,
    handleLogoFile,
    removeLogo,
    updateLogoOptions,
    setLogoPosition,
    setTheme,
    setCustomColor,
    undoLastAction,
    persistState,
    normalizeDateText,
    // for tests / screenshots
    getAppState: () => appState,
    setAppStateForTest: (s) => {
      appState = normalizeState(s) || appState;
    },
    STORAGE_KEY,
    STORAGE_VERSION,
    renderA4Preview,
    syncMetaInputsFromState,
    renderLeftEditor,
    appState, // note: reference may go stale; prefer getAppState
  });

  // Keep window.appState as live getter for screenshot scripts
  Object.defineProperty(window, "appState", {
    get() {
      return appState;
    },
    set(v) {
      appState = v;
    },
    configurable: true,
  });
})();
