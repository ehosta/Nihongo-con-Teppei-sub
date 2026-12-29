// Timestamped study notes.
// When the page is served by serve.py, notes are saved to a JSON file on disk
// (via /api/notes). localStorage is always kept as a cache / fallback.
// Relies on globals from app.js: currentEpisode, episodeCatalog, getMediaPlayerEl,
// loadEpisode, applyFilter, setStatus, subtitleRowEls.

(() => {
  const STORAGE_KEY = "study-player-notes-v1";
  const API_URL = "./api/notes";

  const drawerEl = document.getElementById("notes-drawer");
  const toggleEl = document.getElementById("notes-toggle");
  const closeEl = document.getElementById("notes-close");
  const formEl = document.getElementById("note-form");
  const formTimeEl = document.getElementById("note-form-time");
  const formModeEl = document.getElementById("note-form-mode");
  const formLineEl = document.getElementById("note-form-line");
  const captureEl = document.getElementById("note-capture");
  const textEl = document.getElementById("note-text");
  const cancelEl = document.getElementById("note-cancel");
  const searchEl = document.getElementById("notes-search");
  const tagsEl = document.getElementById("notes-tags");
  const listEl = document.getElementById("notes-list");
  const scopeButtons = [...document.querySelectorAll(".notes-scope [data-scope]")];
  const exportJsonEl = document.getElementById("notes-export-json");
  const exportMdEl = document.getElementById("notes-export-md");
  const importButtonEl = document.getElementById("notes-import-button");
  const importEl = document.getElementById("notes-import");
  const storageEl = document.getElementById("notes-storage");

  let notes = loadNotes();
  let scope = "episode";
  let editingId = null;
  let draftTime = 0;
  let resumeAfterSave = false;
  let fileMode = false;
  let notesFile = "";
  let saveTimer = null;
  let saveInFlight = Promise.resolve();

  // ---------- storage ----------

  function loadNotes() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
      return Array.isArray(raw.notes) ? raw.notes.filter(isValidNote) : [];
    } catch (error) {
      console.error("Could not read notes", error);
      return [];
    }
  }

  function saveNotes() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, notes }));
    if (fileMode) {
      setStorageStatus("saving", "Saving…");
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        saveInFlight = saveInFlight.then(saveToFile);
      }, 300);
    }
  }

  async function saveToFile() {
    try {
      const response = await fetch(API_URL, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version: 1, notes }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(result.error || `HTTP ${response.status}`);
      }
      setStorageStatus("ok", `Saved to file · ${new Date().toLocaleTimeString()}`);
    } catch (error) {
      console.error("Could not save notes to file", error);
      setStorageStatus("error", `⚠ Not saved to file (${error.message}). Kept in browser.`);
    }
  }

  function setStorageStatus(state, text) {
    storageEl.dataset.state = state;
    storageEl.textContent = text;
    storageEl.title = fileMode ? notesFile : "Run `python3 serve.py` to save notes to a file on disk.";
  }

  function mergeNotes(a, b) {
    const byId = new Map(a.map((note) => [note.id, note]));
    for (const note of b) {
      const existing = byId.get(note.id);
      if (!existing || (note.updatedAt || "") > (existing.updatedAt || "")) {
        byId.set(note.id, note);
      }
    }
    return [...byId.values()];
  }

  async function connectFile() {
    try {
      const response = await fetch(API_URL, { cache: "no-store" });
      if (!response.ok || !(response.headers.get("Content-Type") || "").includes("application/json")) {
        throw new Error("no notes API");
      }
      const payload = await response.json();
      const fileNotes = Array.isArray(payload.notes) ? payload.notes.filter(isValidNote) : [];
      const merged = mergeNotes(fileNotes, notes);
      const changed = JSON.stringify(merged) !== JSON.stringify(fileNotes);
      fileMode = true;
      notesFile = payload.file || "";
      notes = merged;
      setStorageStatus("ok", `Saved to file · ${notes.length} notes`);
      if (changed) {
        saveNotes();
      } else {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, notes }));
      }
      renderAll();
    } catch (error) {
      fileMode = false;
      setStorageStatus("browser", "Browser only — start serve.py to save to a file");
    }
  }

  function isValidNote(note) {
    return (
      note &&
      typeof note.id === "string" &&
      typeof note.episodeId === "string" &&
      typeof note.text === "string" &&
      Number.isFinite(note.time)
    );
  }

  function newId() {
    if (window.crypto && crypto.randomUUID) {
      return crypto.randomUUID();
    }
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }

  // ---------- helpers ----------

  function formatTime(seconds) {
    const total = Math.max(0, Math.floor(seconds));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const mm = String(m).padStart(h ? 2 : 1, "0");
    const ss = String(s).padStart(2, "0");
    return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
  }

  function formatDate(iso) {
    const date = new Date(iso);
    return Number.isNaN(date.getTime())
      ? ""
      : date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  }

  function extractTags(text) {
    const tags = new Set();
    for (const match of text.matchAll(/#([\p{L}\p{N}_-]+)/gu)) {
      tags.add(match[1].toLowerCase());
    }
    return [...tags];
  }

  function findEntryIndex(time) {
    if (!currentEpisode) {
      return -1;
    }
    const entries = currentEpisode.entries;
    let found = -1;
    for (let index = 0; index < entries.length; index += 1) {
      if (entries[index].start <= time + 0.001) {
        found = index;
      } else {
        break;
      }
    }
    return found;
  }

  function lineAt(time) {
    const index = findEntryIndex(time);
    if (index < 0) {
      return "";
    }
    const entry = currentEpisode.entries[index];
    return entry.end >= time ? entry.jp : "";
  }

  function currentTime() {
    return currentEpisode ? getMediaPlayerEl().currentTime || 0 : 0;
  }

  function isTypingTarget(target) {
    return (
      target instanceof HTMLElement &&
      (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
    );
  }

  function download(filename, content, type) {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function today() {
    return new Date().toISOString().slice(0, 10);
  }

  // ---------- drawer ----------

  function setDrawerOpen(open) {
    document.body.classList.toggle("notes-open", open);
    drawerEl.setAttribute("aria-hidden", String(!open));
    toggleEl.setAttribute("aria-expanded", String(open));
    if (open) {
      renderNotes();
    }
  }

  function isDrawerOpen() {
    return document.body.classList.contains("notes-open");
  }

  // ---------- form ----------

  function setDraftTime(time) {
    draftTime = time;
    formTimeEl.textContent = formatTime(time);
    formLineEl.textContent = lineAt(time);
  }

  function startNewNote(time, { pause = true } = {}) {
    if (!currentEpisode) {
      return;
    }
    const player = getMediaPlayerEl();
    resumeAfterSave = pause && !player.paused;
    if (resumeAfterSave) {
      player.pause();
    }
    editingId = null;
    formModeEl.textContent = "New note";
    cancelEl.hidden = true;
    textEl.value = "";
    setDraftTime(time);
    setDrawerOpen(true);
    textEl.focus();
  }

  function startEdit(note) {
    if (!currentEpisode || note.episodeId !== currentEpisode.id) {
      return;
    }
    editingId = note.id;
    resumeAfterSave = false;
    formModeEl.textContent = "Editing";
    cancelEl.hidden = false;
    textEl.value = note.text;
    setDraftTime(note.time);
    formLineEl.textContent = note.line || lineAt(note.time);
    textEl.focus();
  }

  function resetForm() {
    editingId = null;
    formModeEl.textContent = "New note";
    cancelEl.hidden = true;
    textEl.value = "";
    setDraftTime(currentTime());
  }

  function finishForm() {
    resetForm();
    if (resumeAfterSave) {
      resumeAfterSave = false;
      getMediaPlayerEl().play().catch(() => {});
    }
  }

  function submitNote() {
    const text = textEl.value.trim();
    if (!text || !currentEpisode) {
      return;
    }
    const now = new Date().toISOString();
    if (editingId) {
      const note = notes.find((item) => item.id === editingId);
      if (note) {
        note.text = text;
        note.time = draftTime;
        note.line = lineAt(draftTime) || note.line || "";
        note.updatedAt = now;
      }
    } else {
      notes.push({
        id: newId(),
        episodeId: currentEpisode.id,
        episodeTitle: currentEpisode.title,
        seriesTitle: currentEpisode.series_title,
        time: Math.round(draftTime * 10) / 10,
        line: lineAt(draftTime),
        text,
        createdAt: now,
        updatedAt: now,
      });
    }
    saveNotes();
    finishForm();
    renderAll();
  }

  function deleteNote(note) {
    if (!window.confirm(`Delete this note at ${formatTime(note.time)}?`)) {
      return;
    }
    notes = notes.filter((item) => item.id !== note.id);
    if (editingId === note.id) {
      resetForm();
    }
    saveNotes();
    renderAll();
  }

  // ---------- navigation ----------

  function seekTo(time) {
    const player = getMediaPlayerEl();
    if (player.readyState >= 1) {
      player.currentTime = time;
    } else {
      player.addEventListener("loadedmetadata", () => { player.currentTime = time; }, { once: true });
    }
  }

  async function jumpToNote(note) {
    if (!currentEpisode || currentEpisode.id !== note.episodeId) {
      const meta = episodeCatalog.find((episode) => episode.id === note.episodeId);
      if (!meta) {
        setStatus(`Episode ${note.episodeId} is not in the library anymore.`);
        return;
      }
      if (!filteredCatalog.some((episode) => episode.id === meta.id)) {
        applyFilter("all");
      }
      await loadEpisode(meta);
    }
    seekTo(note.time);
  }

  // ---------- rendering ----------

  function notesForEpisode(episodeId) {
    return notes.filter((note) => note.episodeId === episodeId);
  }

  function visibleNotes() {
    const query = searchEl.value.trim().toLowerCase();
    let list = scope === "episode"
      ? (currentEpisode ? notesForEpisode(currentEpisode.id) : [])
      : [...notes];

    if (query) {
      const terms = query.split(/\s+/);
      list = list.filter((note) => {
        const haystack = `${note.text} ${note.line || ""} ${note.episodeTitle || ""} ${note.episodeId}`.toLowerCase();
        return terms.every((term) => haystack.includes(term));
      });
    }

    if (scope === "episode") {
      list.sort((a, b) => a.time - b.time);
    } else {
      list.sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
    }
    return list;
  }

  function renderTextWithTags(container, text) {
    const parts = text.split(/(#[\p{L}\p{N}_-]+)/gu);
    for (const part of parts) {
      if (/^#[\p{L}\p{N}_-]+$/u.test(part)) {
        const tag = document.createElement("button");
        tag.type = "button";
        tag.className = "note-tag";
        tag.textContent = part;
        tag.addEventListener("click", () => {
          searchEl.value = part;
          renderNotes();
        });
        container.appendChild(tag);
      } else if (part) {
        container.appendChild(document.createTextNode(part));
      }
    }
  }

  function renderTagCloud() {
    const pool = scope === "episode" && currentEpisode ? notesForEpisode(currentEpisode.id) : notes;
    const counts = new Map();
    for (const note of pool) {
      for (const tag of extractTags(note.text)) {
        counts.set(tag, (counts.get(tag) || 0) + 1);
      }
    }
    tagsEl.innerHTML = "";
    [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 20)
      .forEach(([tag, count]) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "note-tag";
        button.textContent = `#${tag} ${count}`;
        button.addEventListener("click", () => {
          searchEl.value = searchEl.value.trim() === `#${tag}` ? "" : `#${tag}`;
          renderNotes();
        });
        tagsEl.appendChild(button);
      });
  }

  function renderNotes() {
    scopeButtons.forEach((button) => button.classList.toggle("active", button.dataset.scope === scope));
    renderTagCloud();
    listEl.innerHTML = "";
    const list = visibleNotes();

    if (!list.length) {
      const empty = document.createElement("div");
      empty.className = "notes-empty";
      empty.textContent = searchEl.value.trim()
        ? "No matching notes."
        : "No notes yet. Press N while listening, or click ✎ on a line.";
      listEl.appendChild(empty);
    }

    for (const note of list) {
      const item = document.createElement("article");
      item.className = "note-item";
      if (note.id === editingId) {
        item.classList.add("editing");
      }

      const head = document.createElement("div");
      head.className = "note-item-head";

      const time = document.createElement("button");
      time.type = "button";
      time.className = "note-time";
      time.textContent = formatTime(note.time);
      time.title = "Jump to this moment";
      time.addEventListener("click", () => {
        jumpToNote(note).catch((error) => {
          console.error(error);
          setStatus(error.message);
        });
      });
      head.appendChild(time);

      if (scope === "all") {
        const episode = document.createElement("span");
        episode.className = "note-episode";
        episode.textContent = note.episodeTitle || note.episodeId;
        head.appendChild(episode);
      }

      const date = document.createElement("span");
      date.className = "note-date";
      date.textContent = formatDate(note.createdAt);
      head.appendChild(date);
      item.appendChild(head);

      if (note.line) {
        const line = document.createElement("div");
        line.className = "note-line";
        line.textContent = note.line;
        item.appendChild(line);
      }

      const body = document.createElement("div");
      body.className = "note-body";
      renderTextWithTags(body, note.text);
      item.appendChild(body);

      const actions = document.createElement("div");
      actions.className = "note-item-actions";
      if (currentEpisode && note.episodeId === currentEpisode.id) {
        const edit = document.createElement("button");
        edit.type = "button";
        edit.className = "note-link-button";
        edit.textContent = "Edit";
        edit.addEventListener("click", () => {
          startEdit(note);
          renderNotes();
        });
        actions.appendChild(edit);
      }
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "note-link-button danger";
      remove.textContent = "Delete";
      remove.addEventListener("click", () => deleteNote(note));
      actions.appendChild(remove);
      item.appendChild(actions);

      listEl.appendChild(item);
    }
  }

  function renderRowMarkers() {
    if (!currentEpisode) {
      return;
    }
    const counts = new Map();
    for (const note of notesForEpisode(currentEpisode.id)) {
      const index = findEntryIndex(note.time);
      if (index >= 0) {
        counts.set(index, (counts.get(index) || 0) + 1);
      }
    }
    subtitleRowEls.forEach((rowEl, index) => {
      const count = counts.get(index) || 0;
      rowEl.classList.toggle("has-note", count > 0);
      const badge = rowEl.querySelector(".subtitle-note-count");
      if (badge) {
        badge.hidden = count === 0;
        badge.textContent = count > 1 ? `${count} notes` : "note";
      }
    });
  }

  function updateToggleLabel() {
    const count = currentEpisode ? notesForEpisode(currentEpisode.id).length : 0;
    toggleEl.textContent = count ? `Notes (${count})` : "Notes";
  }

  function renderAll() {
    updateToggleLabel();
    renderRowMarkers();
    if (isDrawerOpen()) {
      renderNotes();
    }
  }

  // ---------- export / import ----------

  function exportJson() {
    const payload = { version: 1, exportedAt: new Date().toISOString(), notes };
    download(`study-notes-${today()}.json`, JSON.stringify(payload, null, 2), "application/json");
  }

  function exportMarkdown() {
    const byEpisode = new Map();
    for (const note of notes) {
      if (!byEpisode.has(note.episodeId)) {
        byEpisode.set(note.episodeId, []);
      }
      byEpisode.get(note.episodeId).push(note);
    }
    const lines = [`# Study notes`, ``, `Exported ${new Date().toLocaleString()}`, ``];
    for (const [episodeId, episodeNotes] of byEpisode) {
      const first = episodeNotes[0];
      lines.push(`## ${first.episodeTitle || episodeId}`);
      if (first.seriesTitle) {
        lines.push(`_${first.seriesTitle}_`);
      }
      lines.push("");
      for (const note of [...episodeNotes].sort((a, b) => a.time - b.time)) {
        lines.push(`- **${formatTime(note.time)}** — ${note.text.replace(/\n/g, "\n  ")}`);
        if (note.line) {
          lines.push(`  > ${note.line}`);
        }
        lines.push(`  <sub>${formatDate(note.createdAt)}</sub>`);
      }
      lines.push("");
    }
    download(`study-notes-${today()}.md`, lines.join("\n"), "text/markdown");
  }

  async function importJson(file) {
    try {
      const payload = JSON.parse(await file.text());
      const incoming = (Array.isArray(payload) ? payload : payload.notes || []).filter(isValidNote);
      const byId = new Map(notes.map((note) => [note.id, note]));
      let added = 0;
      let updated = 0;
      for (const note of incoming) {
        const clean = {
          id: note.id,
          episodeId: String(note.episodeId),
          episodeTitle: String(note.episodeTitle || ""),
          seriesTitle: String(note.seriesTitle || ""),
          time: Number(note.time),
          line: String(note.line || ""),
          text: String(note.text),
          createdAt: String(note.createdAt || new Date().toISOString()),
          updatedAt: String(note.updatedAt || note.createdAt || new Date().toISOString()),
        };
        const existing = byId.get(clean.id);
        if (!existing) {
          byId.set(clean.id, clean);
          added += 1;
        } else if ((clean.updatedAt || "") > (existing.updatedAt || "")) {
          byId.set(clean.id, clean);
          updated += 1;
        }
      }
      notes = [...byId.values()];
      saveNotes();
      renderAll();
      window.alert(`Import done: ${added} added, ${updated} updated.`);
    } catch (error) {
      console.error(error);
      window.alert(`Import failed: ${error.message}`);
    } finally {
      importEl.value = "";
    }
  }

  // ---------- events ----------

  toggleEl.addEventListener("click", () => {
    const open = !isDrawerOpen();
    setDrawerOpen(open);
    if (open && !editingId && !textEl.value) {
      setDraftTime(currentTime());
    }
  });
  closeEl.addEventListener("click", () => setDrawerOpen(false));

  formEl.addEventListener("submit", (event) => {
    event.preventDefault();
    submitNote();
  });
  formTimeEl.addEventListener("click", () => seekTo(draftTime));
  captureEl.addEventListener("click", () => setDraftTime(currentTime()));
  cancelEl.addEventListener("click", () => {
    finishForm();
    renderNotes();
  });

  textEl.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      submitNote();
    } else if (event.key === "Escape") {
      event.preventDefault();
      finishForm();
      textEl.blur();
      renderNotes();
    }
  });

  searchEl.addEventListener("input", renderNotes);
  scopeButtons.forEach((button) => {
    button.addEventListener("click", () => {
      scope = button.dataset.scope;
      renderNotes();
    });
  });

  exportJsonEl.addEventListener("click", exportJson);
  exportMdEl.addEventListener("click", exportMarkdown);
  importButtonEl.addEventListener("click", () => importEl.click());
  importEl.addEventListener("change", () => {
    if (importEl.files && importEl.files[0]) {
      importJson(importEl.files[0]);
    }
  });

  // Subtitle rows: click timestamp to seek, ✎ to annotate that line.
  subtitleListEl.addEventListener("click", (event) => {
    const rowEl = event.target.closest(".subtitle-row");
    if (!rowEl) {
      return;
    }
    const start = Number(rowEl.dataset.start);
    if (event.target.closest(".subtitle-note-button")) {
      startNewNote(start);
    } else if (event.target.closest(".subtitle-ts") || event.target.closest(".subtitle-note-count")) {
      seekTo(start);
      if (event.target.closest(".subtitle-note-count")) {
        scope = "episode";
        searchEl.value = "";
        setDrawerOpen(true);
      }
    }
  });

  // Keyboard: N = new note at current time.
  document.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    if (isTypingTarget(event.target)) {
      return;
    }
    if (event.key === "n" || event.key === "N") {
      event.preventDefault();
      startNewNote(currentTime());
    } else if (event.key === "Escape" && isDrawerOpen()) {
      setDrawerOpen(false);
    }
  });

  document.addEventListener("episode-loaded", () => {
    if (editingId) {
      resetForm();
    } else if (!textEl.value) {
      setDraftTime(0);
    }
    renderAll();
  });

  connectFile();

  // Keep notes in sync if another tab edits them.
  window.addEventListener("storage", (event) => {
    if (event.key === STORAGE_KEY) {
      notes = loadNotes();
      renderAll();
    }
  });
})();
