(() => {
  'use strict';

  const STORAGE_KEYS = {
    notes: 'englishNotesApp.notes',
    apiKey: 'englishNotesApp.apiKey',
    model: 'englishNotesApp.model',
    currentId: 'englishNotesApp.currentId',
  };

  const DEFAULT_MODEL = 'gemini-3.6-flash';
  const VALID_MODELS = ['gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-2.5-flash-lite'];
  const WEEKDAY_JA = ['日', '月', '火', '水', '木', '金', '土'];

  // ---------- Date helpers ----------
  function dateKey(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }
  function todayKey() { return dateKey(new Date()); }
  function parseDateKey(key) {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  function formatDateLabel(key) {
    const d = parseDateKey(key);
    return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日（${WEEKDAY_JA[d.getDay()]}）`;
  }
  function formatDateShort(key) {
    const d = parseDateKey(key);
    return `${d.getMonth() + 1}/${d.getDate()}（${WEEKDAY_JA[d.getDay()]}）`;
  }

  // ---------- Storage helpers ----------
  function loadNotes() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.notes);
      const arr = raw ? JSON.parse(raw) : [];
      let changed = false;
      arr.forEach(n => {
        if (!n.date) { n.date = (n.createdAt || new Date().toISOString()).slice(0, 10); changed = true; }
        if (!Array.isArray(n.tags)) { n.tags = []; changed = true; }
      });
      if (changed) localStorage.setItem(STORAGE_KEYS.notes, JSON.stringify(arr));
      return arr;
    } catch {
      return [];
    }
  }

  function persistNotes() {
    localStorage.setItem(STORAGE_KEYS.notes, JSON.stringify(notes));
  }

  function uid() {
    return 'n' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  }

  // ---------- State ----------
  let notes = loadNotes();
  let currentId = localStorage.getItem(STORAGE_KEYS.currentId) || (notes[0] && notes[0].id) || null;
  let calendarView = initCalendarView();
  let activeTagFilter = null;
  let translatorMode = 'translate';
  let saveTimer = null;

  function initCalendarView() {
    const note = notes.find(n => n.id === currentId);
    const base = note ? parseDateKey(note.date) : new Date();
    return { year: base.getFullYear(), month: base.getMonth() };
  }

  // ---------- Elements ----------
  const notesListEl = document.getElementById('notesList');
  const searchInput = document.getElementById('searchInput');
  const newNoteBtn = document.getElementById('newNoteBtn');
  const titleInput = document.getElementById('titleInput');
  const entryDateLabel = document.getElementById('entryDateLabel');
  const editor = document.getElementById('editor');
  const savedIndicator = document.getElementById('savedIndicator');
  const toolbar = document.getElementById('toolbar');

  const calendarGrid = document.getElementById('calendarGrid');
  const calLabel = document.getElementById('calLabel');
  const calPrevBtn = document.getElementById('calPrevBtn');
  const calNextBtn = document.getElementById('calNextBtn');
  const tagFilterEl = document.getElementById('tagFilter');
  const tagChipsEl = document.getElementById('tagChips');
  const tagInput = document.getElementById('tagInput');

  const modeTranslateBtn = document.getElementById('modeTranslateBtn');
  const modeProofreadBtn = document.getElementById('modeProofreadBtn');
  const translateModeBox = document.getElementById('translateModeBox');
  const proofreadModeBox = document.getElementById('proofreadModeBox');
  const jaInput = document.getElementById('jaInput');
  const translateBtn = document.getElementById('translateBtn');
  const proofreadBtn = document.getElementById('proofreadBtn');
  const translatorStatus = document.getElementById('translatorStatus');
  const resultsEl = document.getElementById('results');

  const settingsBtn = document.getElementById('settingsBtn');
  const settingsModal = document.getElementById('settingsModal');
  const settingsCancel = document.getElementById('settingsCancel');
  const settingsSave = document.getElementById('settingsSave');
  const apiKeyInput = document.getElementById('apiKeyInput');
  const modelSelect = document.getElementById('modelSelect');

  // ---------- Notes CRUD ----------
  function findNoteByDate(key) {
    return notes.find(n => n.date === key) || null;
  }

  function createNote(dateKeyStr) {
    const key = (typeof dateKeyStr === 'string' && dateKeyStr) ? dateKeyStr : todayKey();
    const existing = findNoteByDate(key);
    if (existing) {
      currentId = existing.id;
      localStorage.setItem(STORAGE_KEYS.currentId, currentId);
      calendarView = { year: parseDateKey(key).getFullYear(), month: parseDateKey(key).getMonth() };
      renderAll();
      return;
    }
    const note = {
      id: uid(),
      date: key,
      title: '',
      content: '',
      tags: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    notes.unshift(note);
    persistNotes();
    currentId = note.id;
    localStorage.setItem(STORAGE_KEYS.currentId, currentId);
    calendarView = { year: parseDateKey(key).getFullYear(), month: parseDateKey(key).getMonth() };
    renderAll();
    titleInput.focus();
  }

  function deleteNote(id, evt) {
    evt.stopPropagation();
    if (!confirm('この日記を削除しますか？この操作は取り消せません。')) return;
    notes = notes.filter(n => n.id !== id);
    persistNotes();
    if (currentId === id) {
      currentId = notes[0] ? notes[0].id : null;
      localStorage.setItem(STORAGE_KEYS.currentId, currentId || '');
    }
    renderAll();
  }

  function getCurrentNote() {
    return notes.find(n => n.id === currentId) || null;
  }

  function selectNote(id) {
    currentId = id;
    localStorage.setItem(STORAGE_KEYS.currentId, id);
    const note = getCurrentNote();
    if (note) calendarView = { year: parseDateKey(note.date).getFullYear(), month: parseDateKey(note.date).getMonth() };
    renderAll();
  }

  function scheduleSave() {
    savedIndicator.textContent = '保存中…';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      const note = getCurrentNote();
      if (!note) return;
      note.title = titleInput.value.trim();
      note.content = editor.innerHTML;
      note.updatedAt = new Date().toISOString();
      persistNotes();
      renderNotesList();
      savedIndicator.textContent = '保存済み';
    }, 400);
  }

  function renderAll() {
    renderNotesList();
    renderEditor();
    renderCalendar();
    renderTagFilter();
  }

  // ---------- Rendering: shared helpers ----------
  function stripHtml(html) {
    const tmp = document.createElement('div');
    tmp.innerHTML = html;
    return (tmp.textContent || '').trim();
  }

  // ---------- Rendering: notes list ----------
  function renderNotesList() {
    const query = searchInput.value.trim().toLowerCase();
    notesListEl.innerHTML = '';

    const filtered = notes
      .filter(n => {
        if (activeTagFilter && !n.tags.includes(activeTagFilter)) return false;
        if (!query) return true;
        return (n.title || '').toLowerCase().includes(query) ||
          stripHtml(n.content).toLowerCase().includes(query) ||
          n.tags.some(t => t.toLowerCase().includes(query));
      })
      .sort((a, b) => (b.date < a.date ? -1 : b.date > a.date ? 1 : new Date(b.updatedAt) - new Date(a.updatedAt)));

    if (filtered.length === 0) {
      notesListEl.innerHTML = '<li class="empty-state">日記がありません</li>';
      return;
    }

    for (const note of filtered) {
      const li = document.createElement('li');
      li.className = 'note-item' + (note.id === currentId ? ' active' : '');
      li.dataset.id = note.id;

      const date = document.createElement('div');
      date.className = 'note-date';
      date.textContent = formatDateShort(note.date);

      const title = document.createElement('div');
      title.className = 'note-title';
      title.textContent = note.title || '(タイトルなし)';

      const preview = document.createElement('div');
      preview.className = 'note-preview';
      preview.textContent = stripHtml(note.content) || '内容なし';

      li.appendChild(date);
      li.appendChild(title);
      li.appendChild(preview);

      if (note.tags.length) {
        const tagsRow = document.createElement('div');
        tagsRow.className = 'note-tags';
        note.tags.forEach(t => {
          const chip = document.createElement('span');
          chip.className = 'mini-tag';
          chip.textContent = t;
          tagsRow.appendChild(chip);
        });
        li.appendChild(tagsRow);
      }

      const del = document.createElement('button');
      del.className = 'delete-btn';
      del.textContent = '✕';
      del.title = '削除';
      del.addEventListener('click', (e) => deleteNote(note.id, e));
      li.appendChild(del);

      li.addEventListener('click', () => selectNote(note.id));
      notesListEl.appendChild(li);
    }
  }

  // ---------- Rendering: editor ----------
  function renderEditor() {
    const note = getCurrentNote();
    if (!note) {
      titleInput.value = '';
      entryDateLabel.textContent = '';
      editor.innerHTML = '';
      editor.contentEditable = 'false';
      savedIndicator.textContent = '';
      renderTagsForCurrentNote();
      return;
    }
    editor.contentEditable = 'true';
    entryDateLabel.textContent = formatDateLabel(note.date);
    titleInput.value = note.title || '';
    editor.innerHTML = note.content || '';
    savedIndicator.textContent = '保存済み';
    renderTagsForCurrentNote();
  }

  // ---------- Rendering: calendar ----------
  function renderCalendar() {
    const { year, month } = calendarView;
    calLabel.textContent = `${year}年${month + 1}月`;

    const firstOfMonth = new Date(year, month, 1);
    const startOffset = firstOfMonth.getDay();
    const gridStart = new Date(year, month, 1 - startOffset);

    const entryDates = new Set(notes.map(n => n.date));
    const currentNote = getCurrentNote();
    const selectedKey = currentNote ? currentNote.date : null;
    const todK = todayKey();

    calendarGrid.innerHTML = '';
    for (let i = 0; i < 42; i++) {
      const cellDate = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
      const key = dateKey(cellDate);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cal-day';
      if (cellDate.getMonth() !== month) btn.classList.add('other-month');
      if (key === todK) btn.classList.add('today');
      if (key === selectedKey) btn.classList.add('selected');
      btn.textContent = String(cellDate.getDate());

      if (entryDates.has(key)) {
        const dot = document.createElement('span');
        dot.className = 'cal-dot';
        btn.appendChild(dot);
      }

      btn.addEventListener('click', () => createNote(key));
      calendarGrid.appendChild(btn);
    }
  }

  calPrevBtn.addEventListener('click', () => {
    calendarView.month--;
    if (calendarView.month < 0) { calendarView.month = 11; calendarView.year--; }
    renderCalendar();
  });
  calNextBtn.addEventListener('click', () => {
    calendarView.month++;
    if (calendarView.month > 11) { calendarView.month = 0; calendarView.year++; }
    renderCalendar();
  });

  // ---------- Tags ----------
  function renderTagsForCurrentNote() {
    tagChipsEl.innerHTML = '';
    const note = getCurrentNote();
    tagInput.disabled = !note;
    if (!note) return;
    note.tags.forEach(tag => {
      const chip = document.createElement('span');
      chip.className = 'tag-chip';
      const label = document.createElement('span');
      label.textContent = tag;
      const remove = document.createElement('button');
      remove.className = 'tag-remove';
      remove.textContent = '✕';
      remove.title = 'タグを削除';
      remove.addEventListener('click', () => removeTag(tag));
      chip.appendChild(label);
      chip.appendChild(remove);
      tagChipsEl.appendChild(chip);
    });
  }

  function addTag(rawTag) {
    const note = getCurrentNote();
    if (!note) return;
    const tag = rawTag.trim();
    if (!tag || note.tags.includes(tag)) return;
    note.tags.push(tag);
    note.updatedAt = new Date().toISOString();
    persistNotes();
    renderTagsForCurrentNote();
    renderTagFilter();
    renderNotesList();
  }

  function removeTag(tag) {
    const note = getCurrentNote();
    if (!note) return;
    note.tags = note.tags.filter(t => t !== tag);
    note.updatedAt = new Date().toISOString();
    persistNotes();
    if (activeTagFilter === tag && !notes.some(n => n.tags.includes(tag))) activeTagFilter = null;
    renderTagsForCurrentNote();
    renderTagFilter();
    renderNotesList();
  }

  tagInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addTag(tagInput.value);
      tagInput.value = '';
    }
  });

  function renderTagFilter() {
    const allTags = Array.from(new Set(notes.flatMap(n => n.tags))).sort((a, b) => a.localeCompare(b, 'ja'));
    tagFilterEl.innerHTML = '';
    if (!allTags.length) return;
    allTags.forEach(tag => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'tag-filter-chip' + (activeTagFilter === tag ? ' active' : '');
      chip.textContent = tag;
      chip.addEventListener('click', () => {
        activeTagFilter = activeTagFilter === tag ? null : tag;
        renderTagFilter();
        renderNotesList();
      });
      tagFilterEl.appendChild(chip);
    });
  }

  // ---------- Toolbar ----------
  toolbar.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    editor.focus();

    if (btn.dataset.cmd) {
      const value = btn.dataset.value || null;
      document.execCommand(btn.dataset.cmd, false, value);
    } else if (btn.dataset.block) {
      document.execCommand('formatBlock', false, btn.dataset.block);
    } else if (btn.dataset.action === 'link') {
      const url = prompt('リンク先のURLを入力してください:', 'https://');
      if (url) document.execCommand('createLink', false, url);
    }
    scheduleSave();
    updateToolbarState();
  });

  function updateToolbarState() {
    toolbar.querySelectorAll('button[data-cmd]').forEach(btn => {
      try {
        btn.classList.toggle('active', document.queryCommandState(btn.dataset.cmd));
      } catch { /* ignore */ }
    });
  }

  document.addEventListener('selectionchange', () => {
    if (document.activeElement === editor) updateToolbarState();
  });

  titleInput.addEventListener('input', scheduleSave);
  editor.addEventListener('input', scheduleSave);
  editor.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') { e.preventDefault(); document.execCommand('bold'); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'i') { e.preventDefault(); document.execCommand('italic'); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'u') { e.preventDefault(); document.execCommand('underline'); }
  });

  newNoteBtn.addEventListener('click', () => createNote());
  searchInput.addEventListener('input', renderNotesList);

  // ---------- Settings modal ----------
  function openSettings() {
    apiKeyInput.value = localStorage.getItem(STORAGE_KEYS.apiKey) || '';
    modelSelect.value = localStorage.getItem(STORAGE_KEYS.model) || DEFAULT_MODEL;
    settingsModal.classList.remove('hidden');
  }
  function closeSettings() { settingsModal.classList.add('hidden'); }

  settingsBtn.addEventListener('click', openSettings);
  settingsCancel.addEventListener('click', closeSettings);
  settingsModal.addEventListener('click', (e) => { if (e.target === settingsModal) closeSettings(); });
  settingsSave.addEventListener('click', () => {
    localStorage.setItem(STORAGE_KEYS.apiKey, apiKeyInput.value.trim());
    localStorage.setItem(STORAGE_KEYS.model, modelSelect.value);
    closeSettings();
  });

  function getApiKey() { return localStorage.getItem(STORAGE_KEYS.apiKey) || ''; }
  function getModel() {
    const stored = localStorage.getItem(STORAGE_KEYS.model);
    if (stored && VALID_MODELS.includes(stored)) return stored;
    return DEFAULT_MODEL;
  }

  // ---------- Mode tabs (translate / proofread) ----------
  function setMode(mode) {
    translatorMode = mode;
    modeTranslateBtn.classList.toggle('active', mode === 'translate');
    modeProofreadBtn.classList.toggle('active', mode === 'proofread');
    translateModeBox.classList.toggle('hidden', mode !== 'translate');
    proofreadModeBox.classList.toggle('hidden', mode !== 'proofread');
    resultsEl.innerHTML = '';
    translatorStatus.textContent = '';
    translatorStatus.classList.remove('error');
  }
  modeTranslateBtn.addEventListener('click', () => setMode('translate'));
  modeProofreadBtn.addEventListener('click', () => setMode('proofread'));

  // ---------- Gemini API (shared) ----------
  function extractJson(text) {
    const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const candidate = fenceMatch ? fenceMatch[1] : text;
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start === -1 || end === -1) throw new Error('JSONが見つかりませんでした');
    return JSON.parse(candidate.slice(start, end + 1));
  }

  async function callGemini(userText, systemPrompt, schema) {
    const apiKey = getApiKey();
    if (!apiKey) {
      const err = new Error('APIキーが未設定です。左下の「設定」からGemini APIキーを入力してください。');
      err.needsSettings = true;
      throw err;
    }

    const model = getModel();
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const generationConfig = {
      temperature: 0.7,
      maxOutputTokens: 8192,
      responseMimeType: 'application/json',
      responseSchema: schema,
    };
    // Gemini 3.x uses thinkingLevel; Gemini 2.5 uses thinkingBudget. They are not interchangeable.
    if (model.startsWith('gemini-3')) {
      generationConfig.thinkingConfig = { thinkingLevel: 'minimal' };
    } else if (model === 'gemini-2.5-flash') {
      generationConfig.thinkingConfig = { thinkingBudget: 0 };
    }
    // gemini-2.5-flash-lite already defaults to no thinking, so thinkingConfig is left unset.

    const requestBody = JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: userText }] }],
      systemInstruction: { parts: [{ text: systemPrompt }] },
      generationConfig,
    });

    const maxAttempts = 3;
    let res;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: requestBody,
      });

      if (res.ok || (res.status !== 503 && res.status !== 429) || attempt === maxAttempts) break;

      const waitMs = 1500 * attempt;
      translatorStatus.textContent = `サーバーが混雑しています。再試行中…（${attempt}/${maxAttempts - 1}）`;
      await new Promise(r => setTimeout(r, waitMs));
    }

    if (!res.ok) {
      const errBody = await res.text();
      let msg = `APIエラー (HTTP ${res.status})`;
      try { msg += ': ' + JSON.parse(errBody).error.message; } catch { /* ignore */ }
      if (res.status === 503) msg += '\nGoogle側のサーバーが混雑しています。しばらく待って再試行してください。';
      throw new Error(msg);
    }

    const data = await res.json();
    const candidate = data.candidates && data.candidates[0];
    const finishReason = candidate && candidate.finishReason;
    if (finishReason === 'MAX_TOKENS') {
      throw new Error('出力が長すぎてトークン上限に達しました。文章を短くするか、もう一度お試しください。');
    }
    if (['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT'].includes(finishReason)) {
      throw new Error(`安全フィルタ等によりブロックされました（理由: ${finishReason}）。内容を変えてお試しください。`);
    }
    if (finishReason && finishReason !== 'STOP') {
      throw new Error(`終了理由: ${finishReason}`);
    }
    const parts = (candidate && candidate.content && candidate.content.parts) || [];
    const rawText = parts.map(p => p.text || '').join('');
    if (!rawText) throw new Error('応答が空でした');
    return extractJson(rawText);
  }

  // ---------- Translation ----------
  const SYSTEM_PROMPT = `あなたは日本語から英語への翻訳と英文法解説を専門とする、初学者にもやさしい英語の先生です。
ユーザーが入力した日本語の文章に対し、英訳のバリエーションを3つ作成してください。
3つは以下のように、ニュアンスや文体が異なるようにしてください:
1つ目は「カジュアル・口語的」、2つ目は「標準的・一般的」、3つ目は「フォーマル・丁寧、または文構造が異なる言い換え」。

各バリエーションについて、英文を意味のまとまり（チャンク、2〜5語程度）に分割し、それぞれについて次を示してください:
- text: 英語のチャンク
- meaning: そのチャンクの日本語の意味（直訳でよい。中学生でもわかる平易な言葉で）
- role: 役割の日本語ラベル（例: "主語 (S)", "動詞 (V)", "目的語 (O)", "補語 (C)", "修飾語 (M)"）
- roleType: 役割の種類を必ず次のいずれか1つで返す: "S", "V", "O", "C", "M", "OTHER"

また文型（例: SV, SVO, SVC, SVOO, SVOC など）を示し、文法・語法上のポイントやニュアンスの違いを「points」として2〜4個の短い箇条書き（1つ20〜40文字程度、専門用語は避け中学生にもわかる平易な日本語）で解説してください。

出力は必ず次のJSON形式のみを返してください。前後に説明文や\`\`\`などのコードフェンスは一切付けないでください。

{
  "variations": [
    {
      "label": "カジュアル",
      "english": "英訳文",
      "pattern": "SVO",
      "breakdown": [
        {"text": "I", "meaning": "私は", "role": "主語 (S)", "roleType": "S"},
        {"text": "am going to watch", "meaning": "見るつもりだ", "role": "動詞 (V)", "roleType": "V"},
        {"text": "a movie", "meaning": "映画を", "role": "目的語 (O)", "roleType": "O"}
      ],
      "points": ["be going to は「〜する予定だ」という近い未来の予定を表す", "カジュアルな会話でよく使う言い方"]
    },
    { "label": "標準", "english": "...", "pattern": "...", "breakdown": [...], "points": ["...", "..."] },
    { "label": "フォーマル", "english": "...", "pattern": "...", "breakdown": [...], "points": ["...", "..."] }
  ]
}`;

  const RESPONSE_SCHEMA = {
    type: 'object',
    properties: {
      variations: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            label: { type: 'string' },
            english: { type: 'string' },
            pattern: { type: 'string' },
            breakdown: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  text: { type: 'string' },
                  meaning: { type: 'string' },
                  role: { type: 'string' },
                  roleType: { type: 'string', enum: ['S', 'V', 'O', 'C', 'M', 'OTHER'] },
                },
                required: ['text', 'meaning', 'role', 'roleType'],
              },
            },
            points: { type: 'array', items: { type: 'string' } },
          },
          required: ['label', 'english', 'pattern', 'breakdown', 'points'],
        },
      },
    },
    required: ['variations'],
  };

  async function translate() {
    const text = jaInput.value.trim();
    if (!text) return;

    translateBtn.disabled = true;
    translatorStatus.classList.remove('error');
    translatorStatus.textContent = '翻訳中…（数秒お待ちください）';
    resultsEl.innerHTML = '';

    try {
      const parsed = await callGemini(text, SYSTEM_PROMPT, RESPONSE_SCHEMA);
      renderResults(parsed.variations || []);
      translatorStatus.textContent = '';
    } catch (err) {
      console.error(err);
      translatorStatus.textContent = '翻訳に失敗しました: ' + err.message;
      translatorStatus.classList.add('error');
      if (err.needsSettings) openSettings();
    } finally {
      translateBtn.disabled = false;
    }
  }

  function renderResults(variations) {
    resultsEl.innerHTML = '';
    if (!variations.length) {
      resultsEl.innerHTML = '<div class="translator-status">結果が取得できませんでした。もう一度お試しください。</div>';
      return;
    }

    variations.forEach((v, idx) => {
      const card = document.createElement('div');
      card.className = 'result-card';

      const head = document.createElement('div');
      head.className = 'result-head';
      const badge = document.createElement('span');
      badge.className = 'result-badge';
      badge.textContent = v.label || `パターン ${idx + 1}`;
      head.appendChild(badge);
      card.appendChild(head);

      const eng = document.createElement('div');
      eng.className = 'result-english';
      eng.textContent = v.english || '';
      card.appendChild(eng);

      if (v.pattern) {
        const pattern = document.createElement('div');
        pattern.className = 'result-pattern';
        pattern.textContent = '文型: ' + v.pattern;
        card.appendChild(pattern);
      }

      if (Array.isArray(v.breakdown) && v.breakdown.length) {
        const breakdown = document.createElement('div');
        breakdown.className = 'breakdown';
        v.breakdown.forEach(chunk => {
          const roleType = (chunk.roleType || 'OTHER').toUpperCase();
          const el = document.createElement('div');
          el.className = 'chunk role-' + (['S', 'V', 'O', 'C', 'M'].includes(roleType) ? roleType : 'OTHER');
          const t = document.createElement('span');
          t.className = 'chunk-text';
          t.textContent = chunk.text || '';
          const m = document.createElement('span');
          m.className = 'chunk-meaning';
          m.textContent = chunk.meaning || '';
          const r = document.createElement('span');
          r.className = 'chunk-role';
          r.textContent = chunk.role || '';
          el.appendChild(t);
          el.appendChild(m);
          el.appendChild(r);
          breakdown.appendChild(el);
        });
        card.appendChild(breakdown);

        const legend = document.createElement('div');
        legend.className = 'chunk-legend';
        legend.innerHTML =
          '<span class="role-S">S 主語</span>' +
          '<span class="role-V">V 動詞</span>' +
          '<span class="role-O">O 目的語</span>' +
          '<span class="role-C">C 補語</span>' +
          '<span class="role-M">M 修飾語</span>';
        card.appendChild(legend);
      }

      const points = Array.isArray(v.points) ? v.points : (v.notes ? [v.notes] : []);
      if (points.length) {
        const notesList = document.createElement('ul');
        notesList.className = 'result-notes';
        points.forEach(p => {
          const li = document.createElement('li');
          li.textContent = p;
          notesList.appendChild(li);
        });
        card.appendChild(notesList);
      }

      const actions = document.createElement('div');
      actions.className = 'result-actions';

      const insertBtn = document.createElement('button');
      insertBtn.textContent = 'ノートに挿入';
      insertBtn.addEventListener('click', () => insertIntoNote(v));

      const copyBtn = document.createElement('button');
      copyBtn.textContent = 'コピー';
      copyBtn.addEventListener('click', () => {
        navigator.clipboard.writeText(v.english || '').then(() => {
          copyBtn.textContent = 'コピーしました';
          setTimeout(() => (copyBtn.textContent = 'コピー'), 1200);
        });
      });

      actions.appendChild(insertBtn);
      actions.appendChild(copyBtn);
      card.appendChild(actions);

      resultsEl.appendChild(card);
    });
  }

  const ROLE_COLORS = { S: '#2563eb', V: '#16a34a', O: '#ea580c', C: '#9333ea', M: '#6b7280' };

  function insertIntoNote(variation) {
    if (!getCurrentNote()) createNote();
    editor.focus();

    const patternHtml = variation.pattern
      ? ` <span style="color:#6b7280;font-size:12px;font-weight:600;">［文型: ${escapeHtml(variation.pattern)}］</span>`
      : '';

    const breakdown = Array.isArray(variation.breakdown) ? variation.breakdown : [];
    const breakdownHtml = breakdown.length
      ? `<ul style="margin:6px 0 6px;padding-left:18px;font-size:13px;line-height:1.7;">${breakdown.map(chunk => {
          const roleType = (chunk.roleType || 'OTHER').toUpperCase();
          const color = ROLE_COLORS[roleType] || '#6b7280';
          return `<li><strong>${escapeHtml(chunk.text || '')}</strong> `
            + `<span style="color:${color};font-weight:600;font-size:11.5px;">[${escapeHtml(chunk.role || '')}]</span>`
            + (chunk.meaning ? ` — ${escapeHtml(chunk.meaning)}` : '')
            + `</li>`;
        }).join('')}</ul>`
      : '';

    const points = Array.isArray(variation.points) ? variation.points : (variation.notes ? [variation.notes] : []);
    const pointsHtml = points.length
      ? `<ul style="color:#6b7280;font-size:12.5px;margin:0;padding-left:18px;">${points.map(p => `<li>${escapeHtml(p)}</li>`).join('')}</ul>`
      : '';

    const html = `<div style="border-left:3px solid #4f46e5;background:#eef0ff;border-radius:0 6px 6px 0;padding:8px 12px;margin:10px 0;">`
      + `<p style="margin:0;"><strong>${escapeHtml(variation.english || '')}</strong>${patternHtml}</p>`
      + breakdownHtml
      + pointsHtml
      + `</div><p></p>`;

    document.execCommand('insertHTML', false, html);
    scheduleSave();
  }

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  translateBtn.addEventListener('click', translate);
  jaInput.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') translate();
  });

  // ---------- Proofreading ----------
  const PROOFREAD_SYSTEM_PROMPT = `あなたは日本人の英語学習者を励ましながら指導する、やさしい英語の先生です。
ユーザーが英語日記として書いた英文を読み、文法・スペル・語彙選択・不自然な表現の誤りを見つけて添削してください。

各指摘について次を示してください:
- original: 誤りや不自然な箇所の元の表現（英文の一部を、短く引用）
- corrected: 修正後の表現
- explanation: なぜそう直すべきかの説明（日本語で1〜2文、専門用語を避けて中学生にもわかる言葉で）

誤りが見当たらない場合はissuesを空配列にしてください。
また、overallCorrected として日記全文の修正済みバージョンを作成してください（誤りがなければ元の文章のままでよい）。
goodPoint として、よく書けている点を日本語で1文、優しく褒めてください。

出力は必ず次のJSON形式のみを返してください。前後に説明文や\`\`\`などのコードフェンスは一切付けないでください。

{
  "issues": [
    {"original": "I go to school yesterday", "corrected": "I went to school yesterday", "explanation": "過去のことを話しているので、動詞は過去形の went を使います。"}
  ],
  "overallCorrected": "修正済みの日記全文",
  "goodPoint": "褒めコメント"
}`;

  const PROOFREAD_SCHEMA = {
    type: 'object',
    properties: {
      issues: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            original: { type: 'string' },
            corrected: { type: 'string' },
            explanation: { type: 'string' },
          },
          required: ['original', 'corrected', 'explanation'],
        },
      },
      overallCorrected: { type: 'string' },
      goodPoint: { type: 'string' },
    },
    required: ['issues', 'overallCorrected', 'goodPoint'],
  };

  async function proofread() {
    const note = getCurrentNote();
    const text = note ? stripHtml(note.content) : '';
    if (!text.trim()) {
      translatorStatus.classList.add('error');
      translatorStatus.textContent = 'チェックする英文がありません。日記に英語を書いてから実行してください。';
      return;
    }

    proofreadBtn.disabled = true;
    translatorStatus.classList.remove('error');
    translatorStatus.textContent = 'チェック中…（数秒お待ちください）';
    resultsEl.innerHTML = '';

    try {
      const parsed = await callGemini(text, PROOFREAD_SYSTEM_PROMPT, PROOFREAD_SCHEMA);
      renderProofreadResults(parsed);
      translatorStatus.textContent = '';
    } catch (err) {
      console.error(err);
      translatorStatus.textContent = 'チェックに失敗しました: ' + err.message;
      translatorStatus.classList.add('error');
      if (err.needsSettings) openSettings();
    } finally {
      proofreadBtn.disabled = false;
    }
  }

  function renderProofreadResults(data) {
    resultsEl.innerHTML = '';
    const issues = Array.isArray(data.issues) ? data.issues : [];

    if (data.goodPoint) {
      const good = document.createElement('div');
      good.className = 'proof-good';
      good.textContent = '👍 ' + data.goodPoint;
      resultsEl.appendChild(good);
    }

    if (!issues.length) {
      const ok = document.createElement('div');
      ok.className = 'proof-good';
      ok.textContent = '✅ 大きな誤りは見つかりませんでした！';
      resultsEl.appendChild(ok);
    } else {
      issues.forEach(issue => {
        const card = document.createElement('div');
        card.className = 'proof-card';

        const orig = document.createElement('div');
        orig.className = 'proof-original';
        orig.textContent = issue.original || '';

        const corr = document.createElement('div');
        corr.className = 'proof-corrected';
        corr.textContent = issue.corrected || '';

        const exp = document.createElement('div');
        exp.className = 'proof-explanation';
        exp.textContent = issue.explanation || '';

        card.appendChild(orig);
        card.appendChild(corr);
        card.appendChild(exp);
        resultsEl.appendChild(card);
      });
    }

    if (data.overallCorrected) {
      const details = document.createElement('details');
      details.className = 'proof-summary';
      const summary = document.createElement('summary');
      summary.textContent = '修正済みの全文を見る';
      const textDiv = document.createElement('div');
      textDiv.className = 'proof-summary-text';
      textDiv.textContent = data.overallCorrected;
      details.appendChild(summary);
      details.appendChild(textDiv);
      resultsEl.appendChild(details);
    }
  }

  proofreadBtn.addEventListener('click', proofread);

  // ---------- Init ----------
  if (!getApiKey()) {
    // First-run hint, non-blocking.
    setTimeout(() => {
      translatorStatus.textContent = 'ヒント: 「設定」からGemini APIキー（無料）を登録すると翻訳・添削機能が使えます。';
    }, 300);
  }
  if (notes.length === 0) createNote(todayKey());
  renderAll();
})();
