(() => {
  "use strict";

  const THEME_KEY = "financas.theme";
  const MONTHS = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
  const MONTHS_FULL = [
    "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
    "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro",
  ];
  const WEEKDAYS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
  const METHODS = ["Pix", "Débito", "Crédito", "Dinheiro", "Transferência", "Boleto"];
  const TYPES = { income: "Receita", expense: "Despesa", investment: "Investimento" };
  const RATES = { BRL: 1, USD: 5.45, EUR: 6.12 };
  const PERIODS = ["month", "quarter", "year", "custom"];

  const BUILTIN_CATEGORIES = [
    { id: "moradia", name: "Moradia", type: "expense", color: "#0f766e", builtin: true },
    { id: "alimentacao", name: "Alimentação", type: "expense", color: "#c2410c", builtin: true },
    { id: "transporte", name: "Transporte", type: "expense", color: "#1d4ed8", builtin: true },
    { id: "saude", name: "Saúde", type: "expense", color: "#be185d", builtin: true },
    { id: "lazer", name: "Lazer", type: "expense", color: "#6d28d9", builtin: true },
    { id: "assinaturas", name: "Assinaturas", type: "expense", color: "#0e7490", builtin: true },
    { id: "educacao", name: "Educação", type: "expense", color: "#4338ca", builtin: true },
    { id: "salario", name: "Salário", type: "income", color: "#047857", builtin: true },
    { id: "freelance", name: "Freelance", type: "income", color: "#059669", builtin: true },
    { id: "investimentos", name: "Investimentos", type: "investment", color: "#3730a3", builtin: true },
    { id: "outros", name: "Outros", type: "expense", color: "#64748b", builtin: true },
  ];

  const DEFAULT_BUDGETS = {
    moradia: 2800,
    alimentacao: 1400,
    transporte: 650,
    saude: 420,
    lazer: 480,
    assinaturas: 260,
    educacao: 350,
    outros: 300,
  };

  const state = {
    view: "overview",
    year: new Date().getFullYear(),
    month: new Date().getMonth(),
    periodMode: "month",
    rangeStart: "",
    rangeEnd: "",
    search: "",
    typeFilter: "all",
    statusFilter: "all",
    categoryFilter: "all",
    currency: "BRL",
    categories: BUILTIN_CATEGORIES.map((category) => ({ ...category })),
    budgets: { ...DEFAULT_BUDGETS },
    transactions: [],
  };

  let pickerYear = state.year;
  let editingId = null;
  let undoPayload = null;
  let undoTimer = 0;
  let saveTimer = 0;
  let saveChain = Promise.resolve();
  let ledgerReady = false;
  let authMode = "login";
  let eventsBound = false;

  const $ = (id) => document.getElementById(id);

  function uid() {
    return `tx_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[ch]));
  }

  function pad(n) {
    return String(n).padStart(2, "0");
  }

  function isoDate(year, monthIndex, day) {
    const last = new Date(year, monthIndex + 1, 0).getDate();
    return `${year}-${pad(monthIndex + 1)}-${pad(Math.min(day, last))}`;
  }

  function parseISO(iso) {
    const [year, month, day] = String(iso || "").split("-").map(Number);
    return { year, month: month - 1, day };
  }

  function todayISO() {
    const now = new Date();
    return isoDate(now.getFullYear(), now.getMonth(), now.getDate());
  }

  function formatBR(iso) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || "")) return "DD/MM/AAAA";
    const { year, month, day } = parseISO(iso);
    return `${pad(day)}/${pad(month + 1)}/${year}`;
  }

  function addDays(iso, days) {
    const { year, month, day } = parseISO(iso);
    const date = new Date(year, month, day);
    date.setDate(date.getDate() + days);
    return isoDate(date.getFullYear(), date.getMonth(), date.getDate());
  }

  function monthBounds(year, month) {
    const last = new Date(year, month + 1, 0).getDate();
    return { start: isoDate(year, month, 1), end: isoDate(year, month, last) };
  }

  function periodBounds() {
    if (state.periodMode === "custom" && state.rangeStart && state.rangeEnd) {
      return { start: state.rangeStart, end: state.rangeEnd };
    }
    if (state.periodMode === "year") return { start: `${state.year}-01-01`, end: `${state.year}-12-31` };
    if (state.periodMode === "quarter") {
      const startMonth = Math.floor(state.month / 3) * 3;
      return { start: monthBounds(state.year, startMonth).start, end: monthBounds(state.year, startMonth + 2).end };
    }
    return monthBounds(state.year, state.month);
  }

  function previousBounds() {
    if (state.periodMode === "quarter") {
      const startMonth = Math.floor(state.month / 3) * 3;
      const start = new Date(state.year, startMonth - 3, 1);
      return {
        start: monthBounds(start.getFullYear(), start.getMonth()).start,
        end: monthBounds(start.getFullYear(), start.getMonth() + 2).end,
      };
    }
    if (state.periodMode === "year") return { start: `${state.year - 1}-01-01`, end: `${state.year - 1}-12-31` };
    if (state.periodMode === "custom") {
      const { start, end } = periodBounds();
      const a = parseISO(start);
      const b = parseISO(end);
      const days = Math.round((Date.UTC(b.year, b.month, b.day) - Date.UTC(a.year, a.month, a.day)) / 86400000) + 1;
      return { start: addDays(start, -days), end: addDays(start, -1) };
    }
    const previous = new Date(state.year, state.month - 1, 1);
    return monthBounds(previous.getFullYear(), previous.getMonth());
  }

  function periodTitle() {
    if (state.periodMode === "year") return String(state.year);
    if (state.periodMode === "quarter") {
      const start = Math.floor(state.month / 3) * 3;
      return `${MONTHS_FULL[start]} – ${MONTHS_FULL[start + 2]}`;
    }
    if (state.periodMode === "custom") return `${formatBR(state.rangeStart)} – ${formatBR(state.rangeEnd)}`;
    return `${MONTHS_FULL[state.month]} ${state.year}`;
  }

  function periodHint() {
    if (state.periodMode === "year") return "Ano inteiro";
    if (state.periodMode === "quarter") return `${Math.floor(state.month / 3) + 1}º trimestre de ${state.year}`;
    if (state.periodMode === "custom") return "Período personalizado";
    return "Toque para escolher o mês";
  }

  function categoryById(id) {
    return state.categories.find((category) => category.id === id) || state.categories.find((category) => category.id === "outros");
  }

  function categoriesForType(type) {
    return state.categories.filter((category) => category.type === type);
  }

  function round2(n) {
    return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
  }

  function toDisplayAmount(brl) {
    return round2(Number(brl) / RATES[state.currency]);
  }

  function toStoredAmount(display) {
    return round2(Number(display) * RATES[state.currency]);
  }

  function parseAmount(raw) {
    if (typeof raw === "number") return Number.isFinite(raw) ? raw : NaN;
    let text = String(raw ?? "").trim();
    if (!text) return NaN;
    text = text.replace(/[R$\s€]/g, "").replace(/USD|EUR|BRL/gi, "");
    if (text.includes(",") && text.includes(".")) text = text.replace(/\./g, "").replace(",", ".");
    else if (text.includes(",")) text = text.replace(",", ".");
    const value = Number(text);
    return Number.isFinite(value) ? value : NaN;
  }

  function formatMoney(brl, { signed = false, type = null } = {}) {
    const value = toDisplayAmount(brl);
    const locale = state.currency === "USD" ? "en-US" : "pt-BR";
    const formatted = new Intl.NumberFormat(locale, {
      style: "currency",
      currency: state.currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(Math.abs(value));
    if (signed) {
      if (type === "income") return `+ ${formatted}`;
      if (type === "expense" || type === "investment") return `− ${formatted}`;
    }
    return value < 0 ? `− ${formatted}` : formatted;
  }

  function formatPlainAmount(brl) {
    const locale = state.currency === "USD" ? "en-US" : "pt-BR";
    return new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(toDisplayAmount(brl));
  }

  function rowsInBounds(bounds) {
    return state.transactions.filter((tx) => tx.date >= bounds.start && tx.date <= bounds.end);
  }

  function summarize(list) {
    const income = list.filter((tx) => tx.type === "income").reduce((sum, tx) => sum + tx.amount, 0);
    const expense = list.filter((tx) => tx.type === "expense").reduce((sum, tx) => sum + tx.amount, 0);
    const investment = list.filter((tx) => tx.type === "investment").reduce((sum, tx) => sum + tx.amount, 0);
    const balance = income - expense - investment;
    const savings = income > 0 ? ((income - expense) / income) * 100 : 0;
    return { income, expense, investment, balance, savings, count: list.length };
  }

  function deltaText(current, previous, { invert = false, suffix = "vs. período anterior" } = {}) {
    if (!previous && previous !== 0) return { text: "Sem base anterior", cls: "" };
    if (previous === 0 && current === 0) return { text: "Sem variação", cls: "" };
    if (previous === 0) return { text: `Novo ${suffix}`, cls: "" };
    const pct = ((current - previous) / Math.abs(previous)) * 100;
    const up = pct >= 0;
    const good = invert ? !up : up;
    const sign = up ? "+" : "−";
    return {
      text: `${sign}${Math.abs(pct).toFixed(1).replace(".", ",")}% ${suffix}`,
      cls: Math.abs(pct) < 0.05 ? "" : good ? "up" : "down",
    };
  }

  function setSync(status) {
    const labels = { idle: "Salvo", saving: "Salvando…", saved: "Salvo", error: "Erro ao salvar" };
    document.querySelectorAll(".sync-status").forEach((el) => {
      el.dataset.state = status;
      el.textContent = labels[status] || "Salvo";
    });
  }

  function ledgerPayload() {
    return {
      version: 1,
      categories: state.categories,
      budgets: state.budgets,
      transactions: state.transactions,
      preferences: {
        currency: state.currency,
        theme: document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light",
        year: state.year,
        month: state.month,
        annual: state.periodMode === "year",
        period: state.periodMode,
        rangeStart: state.rangeStart,
        rangeEnd: state.rangeEnd,
      },
    };
  }

  async function api(path, options = {}) {
    const response = await fetch(path, {
      ...options,
      credentials: "same-origin",
      headers: {
        ...(options.body ? { "content-type": "application/json" } : {}),
        ...(options.headers || {}),
      },
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(data.error || "request_failed");
      error.status = response.status;
      throw error;
    }
    return data;
  }

  async function saveNow() {
    if (!ledgerReady) return;
    setSync("saving");
    await api("/api/ledger", { method: "PUT", body: JSON.stringify({ ledger: ledgerPayload() }) });
    setSync("saved");
  }

  function persist() {
    if (!ledgerReady) return;
    setSync("saving");
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      saveChain = saveChain.then(saveNow).catch(() => {
        setSync("error");
        toast("Não foi possível salvar a planilha");
      });
    }, 220);
  }

  function applyTheme(theme) {
    const next = theme === "dark" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem(THEME_KEY, next);
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute("data-theme");
    applyTheme(current === "dark" ? "light" : "dark");
    if (ledgerReady) {
      persist();
      renderCharts();
    }
  }

  function applyPreferences(prefs = {}) {
    if (prefs.currency && RATES[prefs.currency]) state.currency = prefs.currency;
    if (prefs.theme) applyTheme(prefs.theme);
    const year = Number(prefs.year);
    const month = Number(prefs.month);
    if (Number.isInteger(year) && year >= 2000 && year <= 2100) state.year = year;
    if (Number.isInteger(month) && month >= 0 && month <= 11) state.month = month;
    state.periodMode = PERIODS.includes(prefs.period) ? prefs.period : prefs.annual ? "year" : "month";
    state.rangeStart = /^\d{4}-\d{2}-\d{2}$/.test(prefs.rangeStart) ? prefs.rangeStart : "";
    state.rangeEnd = /^\d{4}-\d{2}-\d{2}$/.test(prefs.rangeEnd) ? prefs.rangeEnd : "";
    if (state.periodMode === "custom" && (!state.rangeStart || !state.rangeEnd)) state.periodMode = "month";
  }

  function normalizeTx(tx) {
    if (!tx || !tx.date || !tx.description) return null;
    const amount = Number(tx.amount);
    if (!Number.isFinite(amount)) return null;
    const type = TYPES[tx.type] ? tx.type : "expense";
    return {
      id: tx.id ? String(tx.id) : uid(),
      date: String(tx.date).slice(0, 10),
      description: String(tx.description).slice(0, 80),
      categoryId: String(tx.categoryId || "outros"),
      type,
      amount: round2(Math.abs(amount)),
      method: METHODS.includes(tx.method) ? tx.method : "Pix",
      status: tx.status === "pending" ? "pending" : "paid",
      recurring: Boolean(tx.recurring),
      notes: String(tx.notes || "").slice(0, 240),
    };
  }

  function applyImported(data, { persist: shouldPersist = true } = {}) {
    if (!data || !Array.isArray(data.transactions)) throw new Error("JSON inválido");
    const cats = Array.isArray(data.categories) && data.categories.length ? data.categories : BUILTIN_CATEGORIES.map((category) => ({ ...category }));
    state.categories = cats.map((category) => ({
      id: String(category.id),
      name: String(category.name || "Categoria"),
      type: TYPES[category.type] ? category.type : "expense",
      color: /^#[0-9a-fA-F]{6}$/.test(category.color) ? category.color : "#64748b",
      builtin: Boolean(category.builtin),
    }));
    for (const builtin of BUILTIN_CATEGORIES) {
      if (!state.categories.some((category) => category.id === builtin.id)) state.categories.push({ ...builtin });
    }
    state.budgets = { ...DEFAULT_BUDGETS, ...(data.budgets || {}) };
    state.transactions = data.transactions.map(normalizeTx).filter(Boolean);
    const prefs = data.preferences && typeof data.preferences === "object" ? data.preferences : {};
    applyPreferences({
      ...prefs,
      year: Number.isInteger(data.year) ? data.year : prefs.year,
      month: Number.isInteger(data.month) ? data.month : prefs.month,
      annual: typeof data.annual === "boolean" ? data.annual : prefs.annual,
      currency: data.currencyDisplay || prefs.currency,
    });
    if (shouldPersist) persist();
  }

  function applyLedger(ledger) {
    applyImported({
      categories: ledger.categories,
      budgets: ledger.budgets,
      transactions: ledger.transactions,
      preferences: ledger.preferences,
    }, { persist: false });
  }

  function filtersActive() {
    return Boolean(state.search.trim() || state.typeFilter !== "all" || state.statusFilter !== "all" || state.categoryFilter !== "all");
  }

  function filteredRows() {
    const query = state.search.trim().toLowerCase();
    const compact = query.replace(/\s/g, "").replace(/\./g, "").replace(",", ".");
    return rowsInBounds(periodBounds())
      .filter((tx) => state.typeFilter === "all" || tx.type === state.typeFilter)
      .filter((tx) => state.statusFilter === "all" || tx.status === state.statusFilter)
      .filter((tx) => state.categoryFilter === "all" || tx.categoryId === state.categoryFilter)
      .filter((tx) => {
        if (!query) return true;
        const category = categoryById(tx.categoryId);
        const haystack = [
          tx.description,
          tx.notes,
          tx.method,
          category?.name,
          TYPES[tx.type],
          tx.status === "paid" ? "pago" : "pendente",
          formatPlainAmount(tx.amount),
          formatMoney(tx.amount),
          String(tx.amount),
        ].join(" ").toLowerCase();
        return haystack.includes(query) || (compact && String(tx.amount).includes(compact));
      })
      .sort((a, b) => b.date.localeCompare(a.date) || a.description.localeCompare(b.description, "pt"));
  }

  function moneyClass(type) {
    if (type === "income") return "in";
    if (type === "investment") return "invest";
    return "out";
  }

  function categoryPill(category) {
    const color = /^#[0-9a-fA-F]{6}$/.test(category?.color) ? category.color : "#64748b";
    const name = category?.name || "Categoria";
    return `<span class="cat-pill" style="--cat:${escapeHtml(color)}"><span class="cat-mark" style="background:${escapeHtml(color)}" aria-hidden="true"></span><span class="cat-name">${escapeHtml(name)}</span></span>`;
  }

  function dayHeading(iso) {
    const { year, month, day } = parseISO(iso);
    const weekday = WEEKDAYS[new Date(Date.UTC(year, month, day)).getUTCDay()];
    const base = `${day} de ${MONTHS_FULL[month].toLowerCase()}`;
    const label = state.periodMode === "month" ? base : `${base} de ${year}`;
    return `${label} · ${weekday}`;
  }

  function txArticle(tx) {
    const category = categoryById(tx.categoryId);
    const meta = [tx.method, tx.status === "paid" ? "Pago" : "Pendente", tx.recurring ? "Recorrente" : "", tx.notes].filter(Boolean).join(" · ");
    return `
      <article class="tx${tx.status === "pending" ? " is-pending" : ""}" data-id="${escapeHtml(tx.id)}">
        <div class="tx-main">
          ${categoryPill(category)}
          <div class="tx-copy">
            <strong>${escapeHtml(tx.description)}</strong>
            <span>${escapeHtml(meta)}</span>
          </div>
        </div>
        <div class="tx-side">
          <strong class="money ${moneyClass(tx.type)}">${escapeHtml(formatMoney(tx.amount, { signed: true, type: tx.type }))}</strong>
          <div class="tx-actions">
            <button type="button" data-action="edit">Editar</button>
            <button type="button" data-action="delete">Excluir</button>
          </div>
        </div>
      </article>`;
  }

  function groupedList(rows) {
    if (!rows.length) return "";
    let html = "";
    let current = "";
    for (const tx of rows) {
      if (tx.date !== current) {
        if (current) html += "</section>";
        current = tx.date;
        html += `<section class="day-group"><h3 class="day-heading">${escapeHtml(dayHeading(tx.date))}</h3>`;
      }
      html += txArticle(tx);
    }
    return `${html}</section>`;
  }

  function fillCategorySelect(select, type, selected) {
    const list = categoriesForType(type);
    select.innerHTML = list.map((category) => `<option value="${escapeHtml(category.id)}">${escapeHtml(category.name)}</option>`).join("");
    if (selected && list.some((category) => category.id === selected)) select.value = selected;
    else if (list[0]) select.value = list[0].id;
  }

  function syncDateLabel(inputId, labelId) {
    $(labelId).textContent = formatBR($(inputId).value);
  }

  function syncEntryType() {
    const type = $("entry-type").value;
    document.querySelectorAll("[data-entry-type]").forEach((button) => {
      button.classList.toggle("is-active", button.dataset.entryType === type);
    });
  }

  function setView(view) {
    state.view = view;
    document.querySelectorAll("[data-view-panel]").forEach((panel) => {
      panel.hidden = panel.dataset.viewPanel !== view;
    });
    document.querySelectorAll(".tab[data-view-tab]").forEach((tab) => {
      const active = tab.dataset.viewTab === view;
      tab.classList.toggle("is-active", active);
      tab.setAttribute("aria-selected", String(active));
    });
    if (view === "overview") requestAnimationFrame(renderCharts);
  }

  function renderCurrency() {
    document.querySelectorAll(".currency-btn").forEach((button) => {
      const active = button.dataset.currency === state.currency;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    });
    $("currency-select").value = state.currency;
  }

  function renderPeriod() {
    $("period-title").textContent = periodTitle();
    $("period-hint").textContent = periodHint();
    $("sheet-subtitle").textContent = periodTitle();
    $("period-label").setAttribute("aria-expanded", String(!$("month-picker").hidden));
    const now = new Date();
    const last = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const activeQuick = {
      this: state.periodMode === "month" && state.year === now.getFullYear() && state.month === now.getMonth(),
      last: state.periodMode === "month" && state.year === last.getFullYear() && state.month === last.getMonth(),
      quarter: state.periodMode === "quarter",
      year: state.periodMode === "year",
      custom: state.periodMode === "custom",
    };
    document.querySelectorAll("[data-quick]").forEach((button) => {
      const active = Boolean(activeQuick[button.dataset.quick]);
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    });
    $("custom-range").hidden = state.periodMode !== "custom";
    if (state.periodMode === "custom") {
      $("range-start").value = state.rangeStart;
      $("range-end").value = state.rangeEnd;
      syncDateLabel("range-start", "range-start-label");
      syncDateLabel("range-end", "range-end-label");
    }
    renderPicker();
  }

  function renderPicker() {
    $("picker-year").textContent = String(pickerYear);
    $("picker-months").innerHTML = MONTHS.map((label, index) => {
      const active = state.periodMode === "month" && pickerYear === state.year && state.month === index;
      return `<button type="button" class="${active ? "is-active" : ""}" data-pick-month="${index}" aria-pressed="${active}">${label}</button>`;
    }).join("");
  }

  function closePicker() {
    $("month-picker").hidden = true;
    $("period-label").setAttribute("aria-expanded", "false");
  }

  function togglePicker() {
    if ($("month-picker").hidden) {
      pickerYear = state.year;
      $("month-picker").hidden = false;
      $("period-label").setAttribute("aria-expanded", "true");
      renderPicker();
    } else closePicker();
  }

  function renderKpis() {
    const current = summarize(rowsInBounds(periodBounds()));
    const previousRows = rowsInBounds(previousBounds());
    const previous = previousRows.length ? summarize(previousRows) : null;
    const suffix = {
      month: "vs. mês anterior",
      quarter: "vs. trimestre anterior",
      year: "vs. ano anterior",
      custom: "vs. período anterior",
    }[state.periodMode];
    const balanceDelta = previous ? deltaText(current.balance, previous.balance, { suffix }) : { text: "Sem base anterior", cls: "" };
    const incomeDelta = previous ? deltaText(current.income, previous.income, { suffix }) : { text: "Sem base anterior", cls: "" };
    const expenseDelta = previous ? deltaText(current.expense, previous.expense, { invert: true, suffix }) : { text: "Sem base anterior", cls: "" };
    const savingsDelta = previous ? deltaText(current.savings, previous.savings, { suffix }) : { text: current.income ? "Sem base anterior" : "Sem receitas no período", cls: "" };
    const savings = `${current.savings.toFixed(1).replace(".", ",")}%`;
    const card = (label, value, cls, delta) => `
      <article class="stat ${cls}">
        <div class="stat-label">${label}</div>
        <div class="stat-value">${escapeHtml(value)}</div>
        <p class="stat-delta ${delta.cls}">${escapeHtml(delta.text)}</p>
      </article>`;
    $("kpi-strip").innerHTML = `
      <article class="hero-balance">
        <div class="kpi-label"><span>Saldo do período</span></div>
        <div class="kpi-value">${escapeHtml(formatMoney(current.balance))}</div>
        <p class="kpi-delta ${balanceDelta.cls}">${escapeHtml(balanceDelta.text)}</p>
        <p class="hero-note">Investido ${escapeHtml(formatMoney(current.investment))}</p>
      </article>
      <div class="stat-grid">
        ${card("Receitas", formatMoney(current.income), "income", incomeDelta)}
        ${card("Despesas", formatMoney(current.expense), "expense", expenseDelta)}
        ${card("Economia", savings, current.savings < 10 ? "warn" : "income", savingsDelta)}
      </div>`;
  }

  function renderFilters() {
    document.querySelectorAll("[data-type-filter]").forEach((button) => {
      const active = button.dataset.typeFilter === state.typeFilter;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    });
    document.querySelectorAll("[data-status-filter]").forEach((button) => {
      const active = button.dataset.statusFilter === state.statusFilter;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    });
    const chips = [`<button type="button" class="cat-chip${state.categoryFilter === "all" ? " is-active" : ""}" data-category="all" aria-pressed="${state.categoryFilter === "all"}">Todas</button>`];
    for (const category of state.categories) {
      const active = state.categoryFilter === category.id;
      chips.push(`<button type="button" class="cat-chip${active ? " is-active" : ""}" data-category="${escapeHtml(category.id)}" aria-pressed="${active}"><span class="cat-mark" style="background:${escapeHtml(category.color)}" aria-hidden="true"></span><span>${escapeHtml(category.name)}</span></button>`);
    }
    $("category-filter").innerHTML = chips.join("");
    if ($("search-input").value !== state.search) $("search-input").value = state.search;
    $("search-clear").hidden = !state.search;
  }

  function renderResult(rows) {
    const signed = rows.reduce((sum, tx) => sum + (tx.type === "income" ? tx.amount : -tx.amount), 0);
    const noun = rows.length === 1 ? "lançamento" : "lançamentos";
    $("result-meta").innerHTML = `${rows.length} ${noun} · subtotal <strong class="money ${signed < 0 ? "out" : "in"}">${escapeHtml(formatMoney(signed))}</strong>`;
    $("clear-filters").hidden = !filtersActive();
  }

  function renderTransactions() {
    const rows = filteredRows();
    renderResult(rows);
    const empty = !rows.length
      ? `<p class="empty-list">${state.transactions.length ? "Nenhum lançamento neste recorte. Ajuste o período ou os filtros." : "Nenhum lançamento ainda. Use o botão de novo lançamento para começar."}</p>`
      : groupedList(rows);
    $("tx-list").innerHTML = empty;
    const recent = rows.slice(0, 5);
    $("recent-list").innerHTML = recent.length ? groupedList(recent) : `<p class="empty-list">Nenhum lançamento neste período.</p>`;
  }

  function budgetMultiplier() {
    if (state.periodMode === "year") return 12;
    if (state.periodMode === "quarter") return 3;
    if (state.periodMode === "custom") {
      const { start, end } = periodBounds();
      const a = parseISO(start);
      const b = parseISO(end);
      const days = Math.round((Date.UTC(b.year, b.month, b.day) - Date.UTC(a.year, a.month, a.day)) / 86400000) + 1;
      return Math.max(days / 30, 1 / 30);
    }
    return 1;
  }

  function renderBudgets() {
    const factor = budgetMultiplier();
    $("budget-subtitle").textContent = state.periodMode === "year"
      ? "O limite do ano é a meta mensal × 12"
      : state.periodMode === "quarter"
        ? "O limite do trimestre é a meta mensal × 3"
        : state.periodMode === "custom"
          ? "O limite acompanha os dias deste período"
          : "Limite de cada categoria de despesa";
    const spentById = new Map();
    for (const tx of rowsInBounds(periodBounds())) {
      if (tx.type !== "expense") continue;
      spentById.set(tx.categoryId, (spentById.get(tx.categoryId) || 0) + tx.amount);
    }
    $("budget-list").innerHTML = state.categories
      .filter((category) => category.type === "expense")
      .map((category) => {
        const spent = spentById.get(category.id) || 0;
        const monthly = Number(state.budgets[category.id] || 0);
        const limit = monthly * factor;
        const ratio = limit > 0 ? spent / limit : 0;
        const cls = ratio > 1 ? "is-over" : ratio >= 0.85 ? "is-warn" : "is-ok";
        const width = Math.min(ratio * 100, 100);
        const percent = limit > 0 ? `${Math.round(ratio * 100)}%` : "Sem meta";
        const status = ratio > 1 ? "Acima da meta" : ratio >= 0.85 ? "Perto do limite" : "Dentro da meta";
        return `
          <article class="goal ${limit > 0 ? cls : ""}">
            <div class="goal-head">
              ${categoryPill(category)}
              <strong class="goal-pct">${escapeHtml(percent)}</strong>
            </div>
            <div class="goal-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(ratio * 100)}" aria-label="Uso da meta de ${escapeHtml(category.name)}">
              <span style="width:${width.toFixed(1)}%"></span>
            </div>
            <p class="goal-meta"><span>${escapeHtml(formatMoney(spent))} de ${escapeHtml(formatMoney(limit || 0))}</span><span>${limit > 0 ? status : ""}</span></p>
            <label class="goal-edit">
              <span>Meta mensal</span>
              <input data-budget-input="${escapeHtml(category.id)}" inputmode="decimal" value="${escapeHtml(formatPlainAmount(monthly))}" aria-label="Meta mensal de ${escapeHtml(category.name)}" />
            </label>
          </article>`;
      })
      .join("");
  }

  function renderCategoryManager() {
    $("category-manage").innerHTML = state.categories.map((category) => {
      const used = state.transactions.filter((tx) => tx.categoryId === category.id).length;
      return `
        <li>
          ${categoryPill(category)}
          <span class="cat-meta">${escapeHtml(TYPES[category.type])} · ${used}</span>
          ${category.builtin ? '<span class="cat-fixed">Padrão</span>' : `<button type="button" class="btn btn-ghost" data-del-cat="${escapeHtml(category.id)}">Excluir</button>`}
        </li>`;
    }).join("");
  }

  function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  function setupCanvas(canvas, options = {}) {
    const ratio = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const width = Math.floor(rect.width || canvas.clientWidth || 0);
    if (width < 40) return null;
    const height = options.height || Math.floor(Math.min(190, Math.max(150, width * 0.42)));
    canvas.width = Math.floor(width * ratio);
    canvas.height = Math.floor(height * ratio);
    canvas.style.height = `${height}px`;
    const ctx = canvas.getContext("2d");
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    return { ctx, width, height };
  }

  function renderDonut() {
    const canvas = $("donut-chart");
    const setup = setupCanvas(canvas);
    const legend = $("donut-legend");
    if (!setup) return;
    const { ctx, width, height } = setup;
    ctx.clearRect(0, 0, width, height);
    const totals = new Map();
    for (const tx of rowsInBounds(periodBounds())) {
      if (tx.type !== "expense") continue;
      totals.set(tx.categoryId, (totals.get(tx.categoryId) || 0) + tx.amount);
    }
    const slices = [...totals.entries()].map(([id, amount]) => ({ category: categoryById(id), amount })).sort((a, b) => b.amount - a.amount);
    const total = slices.reduce((sum, slice) => sum + slice.amount, 0);
    if (!total) {
      ctx.fillStyle = cssVar("--ink-3");
      ctx.font = "600 14px Manrope, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("Sem despesas neste período", width / 2, height / 2);
      legend.innerHTML = `<li class="chart-empty">Quando houver despesas, a divisão aparece aqui com o nome de cada categoria.</li>`;
      return;
    }
    const cx = width * 0.5;
    const cy = height * 0.48;
    const radius = Math.min(width, height) * 0.34;
    const inner = radius * 0.68;
    let angle = -Math.PI / 2;
    for (const slice of slices) {
      const sweep = (slice.amount / total) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, radius, angle, angle + sweep);
      ctx.closePath();
      ctx.fillStyle = slice.category.color;
      ctx.fill();
      angle += sweep;
    }
    ctx.globalCompositeOperation = "destination-out";
    ctx.beginPath();
    ctx.arc(cx, cy, inner, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = cssVar("--ink");
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = '600 12px "IBM Plex Mono", monospace';
    ctx.fillText(formatMoney(total), cx, cy);
    ctx.textBaseline = "alphabetic";
    legend.innerHTML = slices.map((slice) => {
      const pct = (slice.amount / total) * 100;
      const color = escapeHtml(slice.category.color);
      return `
        <li>
          <div class="break-top">
            <span class="break-name"><span class="mark" style="background:${color}" aria-hidden="true"></span><span>${escapeHtml(slice.category.name)}</span></span>
            <span class="break-amt">${escapeHtml(formatMoney(slice.amount))} · ${pct.toFixed(0)}%</span>
          </div>
          <div class="break-track"><span style="width:${pct.toFixed(1)}%;background:${color}"></span></div>
        </li>`;
    }).join("");
  }

  function monthActive(index) {
    if (state.periodMode === "year") return true;
    if (state.periodMode === "quarter") return Math.floor(index / 3) === Math.floor(state.month / 3);
    if (state.periodMode === "custom") {
      const start = isoDate(state.year, index, 1);
      const end = monthBounds(state.year, index).end;
      return end >= state.rangeStart && start <= state.rangeEnd;
    }
    return index === state.month;
  }

  function formatAxis(brl) {
    const value = toDisplayAmount(brl);
    const symbol = state.currency === "EUR" ? "€" : state.currency === "USD" ? "US$" : "R$";
    const abs = Math.abs(value);
    const sign = value < 0 ? "−" : "";
    if (abs >= 1000) {
      const compact = abs / 1000;
      const digits = compact >= 10 ? 0 : 1;
      const text = state.currency === "USD"
        ? compact.toFixed(digits)
        : compact.toFixed(digits).replace(".", ",");
      return `${sign}${symbol} ${text}k`;
    }
    return `${sign}${symbol} ${Math.round(abs)}`;
  }

  function niceMax(value) {
    const padded = Math.max(value, 1) * 1.12;
    const pow = 10 ** Math.floor(Math.log10(padded));
    const fraction = padded / pow;
    const nice = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10;
    return nice * pow;
  }

  function roundTopBar(ctx, x, y, w, h, radius) {
    if (h <= 0.5) return;
    const r = Math.min(radius, w / 2, h);
    ctx.beginPath();
    ctx.moveTo(x, y + h);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h);
    ctx.closePath();
    ctx.fill();
  }

  function renderCashflowSummary(series) {
    const year = series.reduce((sum, item) => ({
      income: sum.income + item.income,
      expense: sum.expense + item.expense,
      investment: sum.investment + item.investment,
    }), { income: 0, expense: 0, investment: 0 });
    const balance = year.income - year.expense - year.investment;
    const cells = [
      ["Receitas do ano", year.income, "in"],
      ["Despesas do ano", year.expense, "out"],
      ["Saldo do ano", balance, balance < 0 ? "out" : "in"],
    ];
    $("cashflow-summary").innerHTML = cells.map(([label, amount, tone]) => `
      <div>
        <span>${label}</span>
        <strong class="money ${tone}">${escapeHtml(formatMoney(amount))}</strong>
      </div>`).join("");
  }

  function renderCashflow() {
    $("cashflow-subtitle").textContent = `Receitas e despesas em ${state.year}`;
    const canvas = $("cashflow-chart");
    const series = MONTHS.map((_, month) => {
      const rows = state.transactions.filter((tx) => {
        const date = parseISO(tx.date);
        return date.year === state.year && date.month === month;
      });
      return summarize(rows);
    });
    renderCashflowSummary(series);
    const desktop = window.matchMedia("(min-width: 768px)").matches;
    let plotHeight = null;
    if (desktop) {
      const block = canvas.parentElement;
      const legend = block.querySelector(".cashflow-legend");
      const style = getComputedStyle(block);
      const pad = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
      const legendSpace = legend ? legend.offsetHeight + 8 : 0;
      plotHeight = Math.max(240, Math.floor(block.clientHeight - pad - legendSpace));
    }
    const setup = setupCanvas(canvas, plotHeight ? { height: plotHeight } : {});
    if (!setup) return;
    const { ctx, width, height } = setup;
    ctx.clearRect(0, 0, width, height);
    const max = niceMax(Math.max(1, ...series.flatMap((item) => [item.income, item.expense])));
    const levels = 4;
    const padL = desktop ? 58 : 8;
    const padR = 8;
    const padT = 16;
    const padB = 28;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;
    const groupW = plotW / 12;
    const barW = Math.max(5, Math.min(14, groupW * 0.3));
    const baseY = padT + plotH;
    ctx.font = "600 11px Manrope, sans-serif";
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (let level = 0; level < levels; level += 1) {
      const ratio = level / (levels - 1);
      const y = baseY - ratio * plotH;
      const amount = max * ratio;
      ctx.strokeStyle = cssVar("--line");
      ctx.lineWidth = 1;
      ctx.setLineDash(level === 0 ? [] : [3, 4]);
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(width - padR, y);
      ctx.stroke();
      if (desktop) {
        ctx.setLineDash([]);
        ctx.fillStyle = cssVar("--ink-3");
        ctx.fillText(formatAxis(amount), padL - 8, y);
      }
    }
    ctx.setLineDash([]);
    ctx.textBaseline = "alphabetic";
    series.forEach((item, index) => {
      const x = padL + index * groupW + groupW / 2;
      const active = monthActive(index);
      const incomeH = (item.income / max) * plotH;
      const expenseH = (item.expense / max) * plotH;
      ctx.globalAlpha = active ? 1 : 0.38;
      ctx.fillStyle = cssVar("--income");
      roundTopBar(ctx, x - barW - 1.5, baseY - incomeH, barW, incomeH, 5);
      ctx.fillStyle = cssVar("--expense");
      roundTopBar(ctx, x + 1.5, baseY - expenseH, barW, expenseH, 5);
      ctx.globalAlpha = 1;
      ctx.fillStyle = active ? cssVar("--ink") : cssVar("--ink-3");
      ctx.font = active ? "800 11px Manrope, sans-serif" : "700 10px Manrope, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(MONTHS[index], x, height - 8);
    });
    canvas._cashflow = { series, padL, groupW };
  }

  function moveCashflowTip(event) {
    const canvas = $("cashflow-chart");
    const tip = $("cashflow-tip");
    const layout = canvas._cashflow;
    if (!layout || !window.matchMedia("(min-width: 768px)").matches) {
      tip.hidden = true;
      return;
    }
    const rect = canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const index = Math.floor((x - layout.padL) / layout.groupW);
    const item = layout.series[index];
    if (!item) {
      tip.hidden = true;
      return;
    }
    const balance = item.income - item.expense - item.investment;
    tip.hidden = false;
    tip.innerHTML = `
      <strong>${MONTHS_FULL[index]}</strong>
      <span>Receitas ${escapeHtml(formatMoney(item.income))}</span>
      <span>Despesas ${escapeHtml(formatMoney(item.expense))}</span>
      <span>Saldo ${escapeHtml(formatMoney(balance))}</span>`;
    const host = canvas.parentElement.getBoundingClientRect();
    const left = event.clientX - host.left + 12;
    const top = event.clientY - host.top - 12;
    tip.style.left = `${Math.min(left, host.width - tip.offsetWidth - 8)}px`;
    tip.style.top = `${Math.max(8, top)}px`;
  }

  function renderCharts() {
    if ($("view-overview").hidden) return;
    renderDonut();
    renderCashflow();
  }

  function renderEmpty() {
    $("empty-banner").hidden = state.transactions.length > 0;
  }

  function renderAll() {
    renderCurrency();
    renderPeriod();
    renderKpis();
    renderFilters();
    renderTransactions();
    renderBudgets();
    renderCategoryManager();
    renderEmpty();
    renderCharts();
  }

  function toast(message, { undo = false } = {}) {
    const el = document.createElement("div");
    el.className = "toast";
    el.innerHTML = `<span>${escapeHtml(message)}</span>${undo ? '<button type="button" data-undo>Desfazer</button>' : ""}`;
    $("toast-stack").appendChild(el);
    const close = () => el.remove();
    if (undo) el.querySelector("[data-undo]").addEventListener("click", () => { restoreUndo(); close(); });
    window.setTimeout(close, undo ? 7000 : 3200);
  }

  function restoreUndo() {
    if (!undoPayload) return;
    state.transactions.splice(undoPayload.index, 0, undoPayload.tx);
    undoPayload = null;
    persist();
    renderAll();
    toast("Lançamento restaurado");
  }

  function findTx(id) {
    return state.transactions.find((tx) => tx.id === id);
  }

  function deleteTx(id) {
    const index = state.transactions.findIndex((tx) => tx.id === id);
    if (index < 0) return;
    undoPayload = { tx: state.transactions[index], index };
    state.transactions.splice(index, 1);
    persist();
    renderAll();
    toast("Lançamento excluído", { undo: true });
    window.clearTimeout(undoTimer);
    undoTimer = window.setTimeout(() => { undoPayload = null; }, 7000);
  }

  function ensureDateVisible(iso) {
    const bounds = periodBounds();
    if (iso >= bounds.start && iso <= bounds.end) return;
    const date = parseISO(iso);
    state.periodMode = "month";
    state.year = date.year;
    state.month = date.month;
  }

  function openEntry(tx) {
    editingId = tx ? tx.id : null;
    $("entry-title").textContent = tx ? "Editar lançamento" : "Novo lançamento";
    $("entry-type").value = tx ? tx.type : "expense";
    syncEntryType();
    fillCategorySelect($("entry-category"), $("entry-type").value, tx ? tx.categoryId : undefined);
    $("entry-date").value = tx ? tx.date : todayISO();
    syncDateLabel("entry-date", "entry-date-label");
    $("entry-desc").value = tx ? tx.description : "";
    $("entry-amount").value = tx ? formatPlainAmount(tx.amount) : "";
    $("entry-method").value = tx ? tx.method : "Pix";
    $("entry-status").value = tx ? tx.status : "paid";
    $("entry-recurring").checked = Boolean(tx && tx.recurring);
    $("entry-notes").value = tx ? tx.notes : "";
    const detailed = Boolean(tx && (tx.notes || tx.recurring || tx.status === "pending" || tx.method !== "Pix"));
    $("entry-more").open = detailed;
    $("duplicate-entry").hidden = !tx;
    $("delete-entry").hidden = !tx;
    clearEntryErrors();
    if (!$("entry-dialog").open) $("entry-dialog").showModal();
    const touchSheet = window.matchMedia("(pointer: coarse)").matches || window.innerWidth < 768;
    if (touchSheet) {
      const active = document.activeElement;
      if (active && active !== $("entry-dialog") && $("entry-dialog").contains(active)) active.blur();
      $("entry-dialog").focus({ preventScroll: true });
    } else {
      $("entry-amount").focus();
    }
  }

  function closeEntry() {
    if ($("entry-dialog").open) $("entry-dialog").close();
    editingId = null;
  }

  const ENTRY_ERRORS = {
    "entry-amount": "Informe um valor maior que zero.",
    "entry-desc": "Informe a descrição.",
    "entry-date": "Informe a data.",
  };

  function clearEntryError(id) {
    const error = $(`${id}-error`);
    error.hidden = true;
    error.textContent = "";
    $(id).removeAttribute("aria-invalid");
  }

  function clearEntryErrors() {
    Object.keys(ENTRY_ERRORS).forEach(clearEntryError);
  }

  function showEntryError(id) {
    const error = $(`${id}-error`);
    error.hidden = false;
    error.textContent = ENTRY_ERRORS[id];
    $(id).setAttribute("aria-invalid", "true");
  }

  function saveEntry(event) {
    event.preventDefault();
    clearEntryErrors();
    const amountDisplay = parseAmount($("entry-amount").value);
    const description = $("entry-desc").value.trim();
    const date = $("entry-date").value;
    let invalid = false;
    if (!Number.isFinite(amountDisplay) || amountDisplay <= 0) {
      showEntryError("entry-amount");
      invalid = true;
    }
    if (!description) {
      showEntryError("entry-desc");
      invalid = true;
    }
    if (!date) {
      showEntryError("entry-date");
      invalid = true;
    }
    if (invalid) return;
    const payload = {
      date,
      description,
      categoryId: $("entry-category").value,
      type: $("entry-type").value,
      amount: toStoredAmount(amountDisplay),
      method: $("entry-method").value,
      status: $("entry-status").value,
      recurring: $("entry-recurring").checked,
      notes: $("entry-notes").value.trim(),
    };
    if (editingId) {
      const tx = findTx(editingId);
      if (tx) Object.assign(tx, payload);
      toast("Lançamento atualizado");
    } else {
      state.transactions.push({ id: uid(), ...payload });
      toast("Lançamento adicionado");
    }
    ensureDateVisible(date);
    persist();
    closeEntry();
    renderAll();
  }

  function shiftPeriod(delta) {
    if (state.periodMode === "year") state.year += delta;
    else if (state.periodMode === "quarter") {
      const moved = new Date(state.year, Math.floor(state.month / 3) * 3 + delta * 3, 1);
      state.year = moved.getFullYear();
      state.month = moved.getMonth();
    } else if (state.periodMode === "custom") {
      const { start, end } = periodBounds();
      const a = parseISO(start);
      const b = parseISO(end);
      const days = Math.round((Date.UTC(b.year, b.month, b.day) - Date.UTC(a.year, a.month, a.day)) / 86400000) + 1;
      if (delta > 0) {
        state.rangeStart = addDays(end, 1);
        state.rangeEnd = addDays(state.rangeStart, days - 1);
      } else {
        state.rangeEnd = addDays(start, -1);
        state.rangeStart = addDays(state.rangeEnd, -(days - 1));
      }
      const anchor = parseISO(state.rangeStart);
      state.year = anchor.year;
      state.month = anchor.month;
    } else {
      const moved = new Date(state.year, state.month + delta, 1);
      state.year = moved.getFullYear();
      state.month = moved.getMonth();
      state.periodMode = "month";
    }
    closePicker();
    persist();
    renderAll();
  }

  function setQuick(kind) {
    const now = new Date();
    if (kind === "this" || kind === "last") {
      const date = kind === "this" ? now : new Date(now.getFullYear(), now.getMonth() - 1, 1);
      state.periodMode = "month";
      state.year = date.getFullYear();
      state.month = date.getMonth();
    } else if (kind === "quarter") {
      state.periodMode = "quarter";
      state.year = now.getFullYear();
      state.month = Math.floor(now.getMonth() / 3) * 3;
    } else if (kind === "year") {
      state.periodMode = "year";
      state.year = now.getFullYear();
    } else if (kind === "custom") {
      if (state.periodMode !== "custom" || !state.rangeStart || !state.rangeEnd) {
        const bounds = periodBounds();
        state.rangeStart = bounds.start;
        state.rangeEnd = bounds.end;
      }
      state.periodMode = "custom";
    }
    closePicker();
    persist();
    renderAll();
  }

  function commitCustomRange(event) {
    let start = $("range-start").value;
    let end = $("range-end").value;
    if (!start || !end) return;
    if (end < start) {
      if (event?.target?.id === "range-end") start = end;
      else end = start;
    }
    state.rangeStart = start;
    state.rangeEnd = end;
    state.periodMode = "custom";
    const anchor = parseISO(start);
    state.year = anchor.year;
    state.month = anchor.month;
    persist();
    renderAll();
  }

  function setCurrency(code) {
    if (!RATES[code] || code === state.currency) return;
    state.currency = code;
    persist();
    renderAll();
  }

  function clearFilters() {
    state.search = "";
    state.typeFilter = "all";
    state.statusFilter = "all";
    state.categoryFilter = "all";
    renderFilters();
    renderTransactions();
  }

  function exportCsv() {
    const header = ["Data", "Descrição", "Tipo", "Categoria", "Valor", "Moeda", "Pagamento", "Status", "Recorrente", "Notas"];
    const lines = [header.join(";")];
    const rows = [...state.transactions].sort((a, b) => a.date.localeCompare(b.date));
    for (const tx of rows) {
      const cells = [
        tx.date.split("-").reverse().join("/"),
        tx.description,
        TYPES[tx.type],
        categoryById(tx.categoryId)?.name || "",
        formatPlainAmount(tx.amount).replace(/\s/g, ""),
        state.currency,
        tx.method,
        tx.status === "paid" ? "Pago" : "Pendente",
        tx.recurring ? "Sim" : "Não",
        tx.notes,
      ].map((cell) => `"${String(cell).replace(/"/g, '""')}"`);
      lines.push(cells.join(";"));
    }
    downloadBlob(new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8" }), `financas-${state.year}.csv`);
    toast("CSV exportado");
  }

  function exportJson() {
    const payload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      currencyDisplay: state.currency,
      categories: state.categories,
      budgets: state.budgets,
      transactions: state.transactions,
      preferences: ledgerPayload().preferences,
    };
    downloadBlob(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }), `financas-backup-${state.year}.json`);
    toast("Backup JSON exportado");
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  function handleListClick(event) {
    const button = event.target.closest("[data-action]");
    const article = event.target.closest("article[data-id]");
    if (!button || !article) return;
    const tx = findTx(article.dataset.id);
    if (!tx) return;
    if (button.dataset.action === "edit") openEntry(tx);
    if (button.dataset.action === "delete") deleteTx(tx.id);
  }

  function closeMenu() {
    $("data-menu").hidden = true;
    $("data-menu-btn").setAttribute("aria-expanded", "false");
    $("nav-toggle").setAttribute("aria-expanded", "false");
  }

  function toggleMenu(event) {
    event.stopPropagation();
    const open = $("data-menu").hidden;
    $("data-menu").hidden = !open;
    const expanded = String(open);
    $("data-menu-btn").setAttribute("aria-expanded", expanded);
    $("nav-toggle").setAttribute("aria-expanded", expanded);
  }

  function bindEvents() {
    document.querySelectorAll("[data-theme-toggle]").forEach((button) => {
      button.addEventListener("click", toggleTheme);
    });
    $("auth-theme-toggle").addEventListener("click", toggleTheme);
    document.querySelectorAll(".currency-btn").forEach((button) => {
      button.addEventListener("click", () => setCurrency(button.dataset.currency));
    });
    $("currency-select").addEventListener("change", (event) => setCurrency(event.target.value));
    $("period-prev").addEventListener("click", () => shiftPeriod(-1));
    $("period-next").addEventListener("click", () => shiftPeriod(1));
    $("period-label").addEventListener("click", (event) => {
      event.stopPropagation();
      togglePicker();
    });
    $("picker-year-prev").addEventListener("click", (event) => {
      event.stopPropagation();
      pickerYear -= 1;
      renderPicker();
    });
    $("picker-year-next").addEventListener("click", (event) => {
      event.stopPropagation();
      pickerYear += 1;
      renderPicker();
    });
    $("picker-months").addEventListener("click", (event) => {
      const button = event.target.closest("[data-pick-month]");
      if (!button) return;
      state.periodMode = "month";
      state.year = pickerYear;
      state.month = Number(button.dataset.pickMonth);
      closePicker();
      persist();
      renderAll();
    });
    $("jump-today").addEventListener("click", () => setQuick("this"));
    document.querySelectorAll("[data-quick]").forEach((button) => {
      button.addEventListener("click", () => setQuick(button.dataset.quick));
    });
    $("range-start").addEventListener("change", commitCustomRange);
    $("range-end").addEventListener("change", commitCustomRange);
    document.querySelectorAll("[data-view-tab]").forEach((button) => {
      button.addEventListener("click", () => setView(button.dataset.viewTab));
    });
    $("search-input").addEventListener("input", (event) => {
      state.search = event.target.value;
      $("search-clear").hidden = !state.search;
      renderTransactions();
    });
    $("search-clear").addEventListener("click", () => {
      state.search = "";
      renderFilters();
      renderTransactions();
      $("search-input").focus();
    });
    document.querySelectorAll("[data-type-filter]").forEach((button) => {
      button.addEventListener("click", () => {
        state.typeFilter = button.dataset.typeFilter;
        renderFilters();
        renderTransactions();
      });
    });
    document.querySelectorAll("[data-status-filter]").forEach((button) => {
      button.addEventListener("click", () => {
        state.statusFilter = button.dataset.statusFilter;
        renderFilters();
        renderTransactions();
      });
    });
    $("category-filter").addEventListener("click", (event) => {
      const button = event.target.closest("[data-category]");
      if (!button) return;
      state.categoryFilter = button.dataset.category;
      renderFilters();
      renderTransactions();
    });
    $("clear-filters").addEventListener("click", clearFilters);
    $("tx-list").addEventListener("click", handleListClick);
    $("recent-list").addEventListener("click", handleListClick);
    $("open-entry").addEventListener("click", () => openEntry(null));
    $("fab-add").addEventListener("click", () => openEntry(null));
    $("close-entry").addEventListener("click", closeEntry);
    $("cancel-entry").addEventListener("click", closeEntry);
    $("entry-form").addEventListener("submit", saveEntry);
    Object.keys(ENTRY_ERRORS).forEach((id) => {
      $(id).addEventListener("input", () => clearEntryError(id));
      $(id).addEventListener("change", () => clearEntryError(id));
    });
    document.querySelectorAll("[data-entry-type]").forEach((button) => {
      button.addEventListener("click", () => {
        $("entry-type").value = button.dataset.entryType;
        syncEntryType();
        fillCategorySelect($("entry-category"), button.dataset.entryType);
      });
    });
    $("entry-date").addEventListener("change", () => syncDateLabel("entry-date", "entry-date-label"));
    $("duplicate-entry").addEventListener("click", () => {
      const tx = findTx(editingId);
      if (!tx) return;
      const copy = { ...tx, id: uid(), description: `${tx.description} (cópia)`.slice(0, 80) };
      state.transactions.push(copy);
      ensureDateVisible(copy.date);
      persist();
      closeEntry();
      renderAll();
      toast("Lançamento duplicado");
    });
    $("delete-entry").addEventListener("click", () => {
      const id = editingId;
      closeEntry();
      deleteTx(id);
    });
    $("budget-list").addEventListener("change", (event) => {
      const input = event.target.closest("[data-budget-input]");
      if (!input) return;
      const parsed = parseAmount(input.value);
      if (!Number.isFinite(parsed) || parsed < 0) {
        toast("Meta inválida");
        renderBudgets();
        return;
      }
      state.budgets[input.dataset.budgetInput] = toStoredAmount(parsed);
      persist();
      renderBudgets();
    });
    $("category-form").addEventListener("submit", (event) => {
      event.preventDefault();
      const name = $("cat-name").value.trim();
      if (!name) return;
      state.categories.push({
        id: `custom_${Date.now().toString(36)}`,
        name: name.slice(0, 28),
        type: $("cat-type").value,
        color: $("cat-color").value,
        builtin: false,
      });
      $("cat-name").value = "";
      persist();
      renderAll();
      toast("Categoria criada");
    });
    $("category-manage").addEventListener("click", (event) => {
      const button = event.target.closest("[data-del-cat]");
      if (!button) return;
      if (state.transactions.some((tx) => tx.categoryId === button.dataset.delCat)) {
        toast("Remova ou recategorize os lançamentos antes de excluir");
        return;
      }
      state.categories = state.categories.filter((category) => category.id !== button.dataset.delCat);
      delete state.budgets[button.dataset.delCat];
      if (state.categoryFilter === button.dataset.delCat) state.categoryFilter = "all";
      persist();
      renderAll();
    });
    $("data-menu-btn").addEventListener("click", toggleMenu);
    $("nav-toggle").addEventListener("click", toggleMenu);
    document.addEventListener("click", (event) => {
      if (!event.target.closest(".period-anchor")) closePicker();
      if (!event.target.closest(".menu-wrap")) closeMenu();
    });
    $("data-menu").addEventListener("click", (event) => {
      const button = event.target.closest("[data-action]");
      if (!button) return;
      closeMenu();
      const action = button.dataset.action;
      if (action === "export-csv") exportCsv();
      if (action === "export-json") exportJson();
      if (action === "import-json") $("import-file").click();
      if (action === "restore-sample") loadSample();
      if (action === "clear-data") {
        if (!window.confirm("Limpar todos os lançamentos? Esta ação pode ser desfeita só com um backup.")) return;
        state.transactions = [];
        persist();
        renderAll();
        toast("Dados limpos");
      }
    });
    $("import-file").addEventListener("change", async (event) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (!file) return;
      try {
        applyImported(JSON.parse(await file.text()));
        renderAll();
        toast("Backup importado");
      } catch (error) {
        toast("Não foi possível importar este JSON");
      }
    });
    $("load-sample").addEventListener("click", () => loadSample());
    document.addEventListener("keydown", (event) => {
      const tag = event.target.tagName;
      const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || event.target.isContentEditable;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z" && undoPayload && !typing) {
        event.preventDefault();
        restoreUndo();
        return;
      }
      if (event.key === "Escape") {
        closePicker();
        closeMenu();
        if ($("entry-dialog").open) closeEntry();
      }
      if (typing || $("app-shell").hidden || $("entry-dialog").open) return;
      if (event.key === "/") {
        event.preventDefault();
        setView("entries");
        $("search-input").focus();
      } else if (event.key.toLowerCase() === "n") {
        event.preventDefault();
        openEntry(null);
      } else if (event.key.toLowerCase() === "t") {
        toggleTheme();
      } else if (event.key === "ArrowLeft") {
        shiftPeriod(-1);
      } else if (event.key === "ArrowRight") {
        shiftPeriod(1);
      }
    });
    window.addEventListener("resize", () => {
      window.clearTimeout(renderCharts._timer);
      renderCharts._timer = window.setTimeout(renderCharts, 120);
    });
    const cashflow = $("cashflow-chart");
    cashflow.addEventListener("mousemove", moveCashflowTip);
    cashflow.addEventListener("mouseleave", () => { $("cashflow-tip").hidden = true; });
  }

  async function loadSample() {
    if (state.transactions.length && !window.confirm("Carregar os dados de exemplo? Os lançamentos atuais serão substituídos.")) return;
    try {
      setSync("saving");
      const data = await api("/api/sample", { method: "POST" });
      applyLedger(data.ledger);
      setSync("saved");
      renderAll();
      toast("Exemplo carregado");
    } catch (error) {
      setSync("error");
      toast("Não foi possível carregar o exemplo");
    }
  }

  function showAuth(message) {
    ledgerReady = false;
    $("app-shell").hidden = true;
    $("auth-screen").hidden = false;
    if (message) {
      $("auth-error").hidden = false;
      $("auth-error").textContent = message;
    }
  }

  function showApp() {
    $("auth-screen").hidden = true;
    $("app-shell").hidden = false;
  }

  function setAuthMode(mode) {
    authMode = mode;
    const register = mode === "register";
    $("tab-login").classList.toggle("is-active", !register);
    $("tab-register").classList.toggle("is-active", register);
    $("tab-login").setAttribute("aria-selected", String(!register));
    $("tab-register").setAttribute("aria-selected", String(register));
    $("auth-name-wrap").hidden = !register;
    $("auth-name").required = register;
    $("auth-password").autocomplete = register ? "new-password" : "current-password";
    $("auth-submit").textContent = register ? "Criar conta" : "Entrar";
    $("auth-error").hidden = true;
  }

  function renderIdentity(me) {
    $("identity-name").textContent = me.name || "Conta";
    $("identity-email").textContent = me.email || "";
    $("identity-badge").hidden = false;
  }

  async function enterApp(me) {
    renderIdentity(me);
    const stored = await api("/api/ledger");
    applyLedger(stored.ledger);
    ledgerReady = true;
    setSync("saved");
    showApp();
    setView("overview");
    renderAll();
  }

  function bindAuth() {
    $("tab-login").addEventListener("click", () => setAuthMode("login"));
    $("tab-register").addEventListener("click", () => setAuthMode("register"));
    $("auth-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      $("auth-error").hidden = true;
      const payload = { email: $("auth-email").value.trim(), password: $("auth-password").value };
      if (authMode === "register") payload.name = $("auth-name").value.trim();
      try {
        const me = await api(authMode === "register" ? "/api/auth/register" : "/api/auth/login", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        $("auth-password").value = "";
        await enterApp(me);
      } catch (error) {
        $("auth-error").hidden = false;
        $("auth-error").textContent = !error.message || error.message === "request_failed" || error.message === "unauthorized"
          ? "Não foi possível concluir. Tente de novo."
          : error.message;
      }
    });
    document.querySelectorAll("[data-logout]").forEach((button) => {
      button.addEventListener("click", async () => {
        closeMenu();
        try {
          await api("/api/auth/logout", { method: "POST" });
        } catch (error) {
          // A tela de acesso volta mesmo se a saída remota falhar.
        }
        ledgerReady = false;
        state.transactions = [];
        state.categories = BUILTIN_CATEGORIES.map((category) => ({ ...category }));
        state.budgets = { ...DEFAULT_BUDGETS };
        state.search = "";
        state.typeFilter = "all";
        state.statusFilter = "all";
        state.categoryFilter = "all";
        $("identity-badge").hidden = true;
        $("auth-name").value = "";
        $("auth-email").value = "";
        $("auth-password").value = "";
        setAuthMode("login");
        showAuth();
      });
    });
  }

  async function boot() {
    const theme = localStorage.getItem(THEME_KEY);
    applyTheme(theme === "dark" ? "dark" : "light");
    if (!eventsBound) {
      bindEvents();
      bindAuth();
      eventsBound = true;
    }
    try {
      const me = await api("/api/me");
      if (me && me.authenticated && me.id) await enterApp(me);
      else showAuth();
    } catch (error) {
      showAuth("Não foi possível iniciar o acesso.");
    }
  }

  boot();
})();
