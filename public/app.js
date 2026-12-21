(() => {
  "use strict";

  const THEME_KEY = "financas.theme";

  const MONTHS = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
  const MONTHS_FULL = [
    "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
    "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro",
  ];
  const METHODS = ["Pix", "Débito", "Crédito", "Dinheiro", "Transferência", "Boleto"];
  const TYPES = {
    income: "Receita",
    expense: "Despesa",
    investment: "Investimento",
  };

  // 1 unidade da moeda = X reais. Valores são armazenados em BRL.
  const RATES = { BRL: 1, USD: 5.45, EUR: 6.12 };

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
    year: 2026,
    month: 11,
    annual: false,
    search: "",
    typeFilter: "all",
    statusFilter: "all",
    categoryFilter: "all",
    sortKey: "date",
    sortDir: "desc",
    currency: "BRL",
    categories: BUILTIN_CATEGORIES.map((c) => ({ ...c })),
    budgets: { ...DEFAULT_BUDGETS },
    transactions: [],
  };

  let editingId = null;
  let undoPayload = null;
  let undoTimer = 0;
  let cellEdit = null;
  let saveTimer = 0;
  let saveChain = Promise.resolve();
  let ledgerReady = false;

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
    const [y, m, d] = String(iso).split("-").map(Number);
    return { year: y, month: m - 1, day: d };
  }

  function todayISO() {
    const now = new Date();
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  }

  function defaultDateForPeriod() {
    const today = parseISO(todayISO());
    if (!state.annual && today.year === state.year && today.month === state.month) {
      return todayISO();
    }
    const month = state.annual ? today.month : state.month;
    return isoDate(state.year, month, 1);
  }

  function categoryById(id) {
    return state.categories.find((c) => c.id === id) || state.categories.find((c) => c.id === "outros");
  }

  function categoriesForType(type) {
    return state.categories.filter((c) => c.type === type);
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
    if (text.includes(",") && text.includes(".")) {
      text = text.replace(/\./g, "").replace(",", ".");
    } else if (text.includes(",")) {
      text = text.replace(",", ".");
    }
    const n = Number(text);
    return Number.isFinite(n) ? n : NaN;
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
    if (!signed) return value < 0 ? `−${formatted}` : formatted;
    if (type === "income") return `+${formatted}`;
    if (type === "expense" || type === "investment") return `−${formatted}`;
    return value < 0 ? `−${formatted}` : formatted;
  }

  function formatPlainAmount(brl) {
    const value = toDisplayAmount(brl);
    const locale = state.currency === "USD" ? "en-US" : "pt-BR";
    return new Intl.NumberFormat(locale, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value);
  }

  function formatDate(iso) {
    const { day, month } = parseISO(iso);
    return `${pad(day)}/${pad(month + 1)}`;
  }

  function periodLabel() {
    return state.annual ? `Visão anual ${state.year}` : `${MONTHS_FULL[state.month]} ${state.year}`;
  }

  function inPeriod(tx, year, month, annual) {
    const d = parseISO(tx.date);
    if (d.year !== year) return false;
    return annual || d.month === month;
  }

  function periodTransactions(year = state.year, month = state.month, annual = state.annual) {
    return state.transactions.filter((tx) => inPeriod(tx, year, month, annual));
  }

  function previousPeriod() {
    if (state.annual) return { year: state.year - 1, month: 0, annual: true };
    if (state.month === 0) return { year: state.year - 1, month: 11, annual: false };
    return { year: state.year, month: state.month - 1, annual: false };
  }

  function summarize(list) {
    const income = list.filter((t) => t.type === "income").reduce((s, t) => s + t.amount, 0);
    const expense = list.filter((t) => t.type === "expense").reduce((s, t) => s + t.amount, 0);
    const investment = list.filter((t) => t.type === "investment").reduce((s, t) => s + t.amount, 0);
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
    const el = $("sync-status");
    const labels = {
      idle: "Salvo",
      saving: "Salvando…",
      saved: "Salvo",
      error: "Erro ao salvar",
    };
    el.dataset.state = status;
    el.textContent = labels[status] || "Salvo";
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
        annual: state.annual,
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
    await api("/api/ledger", {
      method: "PUT",
      body: JSON.stringify({ ledger: ledgerPayload() }),
    });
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

  function applyLedger(ledger) {
    applyImported(
      {
        categories: ledger.categories,
        budgets: ledger.budgets,
        transactions: ledger.transactions,
        year: ledger.preferences?.year,
        month: ledger.preferences?.month,
        annual: ledger.preferences?.annual,
      },
      { persist: false },
    );
    if (ledger.preferences?.currency && RATES[ledger.preferences.currency]) {
      state.currency = ledger.preferences.currency;
    }
    if (ledger.preferences?.theme) applyTheme(ledger.preferences.theme);
  }

  function renderIdentity(me) {
    const badge = $("identity-badge");
    $("identity-name").textContent = me.name || "Conta";
    $("identity-email").textContent = me.email || "";
    badge.hidden = false;
  }

  function renderEmptyBanner() {
    $("empty-banner").hidden = state.transactions.length > 0;
  }

  function applyImported(data, { persist: shouldPersist = true } = {}) {
    if (!data || !Array.isArray(data.transactions)) {
      throw new Error("JSON inválido");
    }
    const cats = Array.isArray(data.categories) && data.categories.length
      ? data.categories
      : BUILTIN_CATEGORIES.map((c) => ({ ...c }));
    state.categories = cats.map((c) => ({
      id: String(c.id),
      name: String(c.name || "Categoria"),
      type: TYPES[c.type] ? c.type : "expense",
      color: /^#[0-9a-fA-F]{6}$/.test(c.color) ? c.color : "#64748b",
      builtin: Boolean(c.builtin),
    }));
    for (const builtin of BUILTIN_CATEGORIES) {
      if (!state.categories.some((c) => c.id === builtin.id)) {
        state.categories.push({ ...builtin });
      }
    }
    state.budgets = { ...DEFAULT_BUDGETS, ...(data.budgets || {}) };
    state.transactions = data.transactions.map(normalizeTx).filter(Boolean);
    if (Number.isInteger(data.year)) state.year = data.year;
    if (Number.isInteger(data.month) && data.month >= 0 && data.month <= 11) state.month = data.month;
    if (typeof data.annual === "boolean") state.annual = data.annual;
    if (shouldPersist) persist();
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

  function filteredRows() {
    const q = state.search.trim().toLowerCase();
    let rows = periodTransactions();
    if (state.typeFilter !== "all") rows = rows.filter((t) => t.type === state.typeFilter);
    if (state.statusFilter !== "all") rows = rows.filter((t) => t.status === state.statusFilter);
    if (state.categoryFilter !== "all") rows = rows.filter((t) => t.categoryId === state.categoryFilter);
    if (q) {
      rows = rows.filter((t) => {
        const cat = categoryById(t.categoryId);
        return [t.description, t.notes, t.method, cat?.name, TYPES[t.type]]
          .join(" ")
          .toLowerCase()
          .includes(q);
      });
    }
    const dir = state.sortDir === "asc" ? 1 : -1;
    rows.sort((a, b) => {
      let av;
      let bv;
      switch (state.sortKey) {
        case "description":
          av = a.description.toLowerCase();
          bv = b.description.toLowerCase();
          break;
        case "category":
          av = categoryById(a.categoryId)?.name || "";
          bv = categoryById(b.categoryId)?.name || "";
          break;
        case "amount":
          av = a.amount;
          bv = b.amount;
          break;
        case "method":
          av = a.method;
          bv = b.method;
          break;
        case "status":
          av = a.status;
          bv = b.status;
          break;
        case "date":
        default:
          av = a.date;
          bv = b.date;
          break;
      }
      if (av < bv) return -1 * dir;
      if (av > bv) return 1 * dir;
      return 0;
    });
    return rows;
  }

  function fillCategorySelect(select, type, selected) {
    const list = categoriesForType(type);
    select.innerHTML = list
      .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`)
      .join("");
    if (selected && list.some((c) => c.id === selected)) select.value = selected;
    else if (list[0]) select.value = list[0].id;
  }

  function renderMonths() {
    $("year-label").textContent = String(state.year);
    const nav = $("month-nav");
    const chips = MONTHS.map((label, index) => {
      const active = !state.annual && state.month === index ? " is-active" : "";
      return `<button type="button" class="month-chip${active}" role="tab" aria-selected="${!state.annual && state.month === index}" data-month="${index}">${label}</button>`;
    });
    chips.push(
      `<button type="button" class="month-chip${state.annual ? " is-active" : ""}" role="tab" aria-selected="${state.annual}" data-month="annual">Visão Anual</button>`
    );
    nav.innerHTML = chips.join("");
    const active = nav.querySelector(".month-chip.is-active");
    if (active) {
      const target = active.offsetLeft - (nav.clientWidth - active.offsetWidth) / 2;
      nav.scrollLeft = Math.max(0, target);
    }
  }

  function renderKpis() {
    const current = summarize(periodTransactions());
    const prev = previousPeriod();
    const previousRows = periodTransactions(prev.year, prev.month, prev.annual);
    const previous = previousRows.length ? summarize(previousRows) : null;
    const suffix = state.annual ? "vs. ano anterior" : "vs. mês anterior";

    const items = [
      {
        key: "balance",
        label: "Saldo líquido",
        value: formatMoney(current.balance),
        cls: current.balance < 0 ? "expense" : "",
        delta: previous ? deltaText(current.balance, previous.balance, { suffix }) : { text: "Sem base anterior", cls: "" },
      },
      {
        key: "income",
        label: "Total de receitas",
        value: formatMoney(current.income),
        cls: "income",
        delta: previous ? deltaText(current.income, previous.income, { suffix }) : { text: "Sem base anterior", cls: "" },
      },
      {
        key: "expense",
        label: "Total de despesas",
        value: formatMoney(current.expense),
        cls: "expense",
        delta: previous ? deltaText(current.expense, previous.expense, { invert: true, suffix }) : { text: "Sem base anterior", cls: "" },
      },
      {
        key: "invest",
        label: "Investimentos",
        value: formatMoney(current.investment),
        cls: "invest",
        delta: previous ? deltaText(current.investment, previous.investment, { suffix }) : { text: "Sem base anterior", cls: "" },
      },
      {
        key: "savings",
        label: "Taxa de poupança",
        value: `${current.savings.toFixed(1).replace(".", ",")}%`,
        cls: current.savings < 10 ? "warn" : "income",
        delta: previous
          ? deltaText(current.savings, previous.savings, { suffix })
          : { text: "Sem base anterior", cls: "" },
      },
    ];

    $("kpi-strip").innerHTML = items
      .map(
        (item) => `
        <article class="kpi ${item.cls}">
          <div class="kpi-label"><span>${item.label}</span></div>
          <div class="kpi-value">${escapeHtml(item.value)}</div>
          <div class="kpi-delta ${item.delta.cls}">${escapeHtml(item.delta.text)}</div>
        </article>`
      )
      .join("");
  }

  function renderFilters() {
    const typeChips = [
      ["all", "Todos"],
      ["income", "Receitas"],
      ["expense", "Despesas"],
      ["investment", "Investimentos"],
    ];
    const statusChips = [
      ["all", "Qualquer status"],
      ["paid", "Pago"],
      ["pending", "Pendente"],
    ];
    const breakChip = `<span class="filter-break" aria-hidden="true"></span>`;
    const usedCats = [...new Set(periodTransactions().map((t) => t.categoryId))]
      .map((id) => categoryById(id))
      .filter(Boolean);

    const html = [
      ...typeChips.map(
        ([id, label]) =>
          `<button type="button" class="chip${state.typeFilter === id ? " is-active" : ""}" data-filter="type" data-value="${id}">${label}</button>`
      ),
      ...statusChips.map(
        ([id, label]) =>
          `<button type="button" class="chip${state.statusFilter === id ? " is-active" : ""}" data-filter="status" data-value="${id}">${label}</button>`
      ),
      breakChip,
      `<button type="button" class="chip${state.categoryFilter === "all" ? " is-active" : ""}" data-filter="category" data-value="all">Todas as categorias</button>`,
      ...usedCats.map(
        (c) =>
          `<button type="button" class="chip${state.categoryFilter === c.id ? " is-active" : ""}" data-filter="category" data-value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</button>`
      ),
    ];
    $("filter-row").innerHTML = html.join("");
  }

  function amountClass(type) {
    if (type === "income") return "amount-income";
    if (type === "investment") return "amount-invest";
    return "amount-expense";
  }

  function renderTable() {
    const rows = filteredRows();
    const body = $("sheet-body");
    $("sheet-subtitle").textContent = periodLabel();

    document.querySelectorAll(".sort-btn").forEach((btn) => {
      const active = btn.dataset.sort === state.sortKey;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-sort", active ? (state.sortDir === "asc" ? "ascending" : "descending") : "none");
    });

    if (!rows.length) {
      body.innerHTML = `<tr class="empty-row"><td colspan="9">Nenhum lançamento neste recorte. Ajuste os filtros ou adicione uma linha.</td></tr>`;
    } else {
      body.innerHTML = rows
        .map((tx) => {
          const cat = categoryById(tx.categoryId);
          return `
            <tr data-id="${escapeHtml(tx.id)}" class="${tx.status === "pending" ? "is-pending" : ""}">
              <td class="editable" data-field="date">${escapeHtml(formatDate(tx.date))}</td>
              <td class="editable desc" data-field="description" title="${escapeHtml(tx.description)}">${escapeHtml(tx.description)}</td>
              <td class="editable" data-field="categoryId">
                <span class="pill" style="--pill:${escapeHtml(cat.color)}"><i></i>${escapeHtml(cat.name)}</span>
              </td>
              <td class="editable num ${amountClass(tx.type)}" data-field="amount">${escapeHtml(formatMoney(tx.amount, { signed: true, type: tx.type }))}</td>
              <td class="editable" data-field="method">${escapeHtml(tx.method)}</td>
              <td>
                <button type="button" class="status-btn ${tx.status}" data-action="toggle-status">${tx.status === "paid" ? "Pago" : "Pendente"}</button>
              </td>
              <td>
                <button type="button" class="recur${tx.recurring ? " is-on" : ""}" data-action="toggle-recurring">${tx.recurring ? "Sim" : "Não"}</button>
              </td>
              <td class="editable notes" data-field="notes" title="${escapeHtml(tx.notes)}">${escapeHtml(tx.notes || "—")}</td>
              <td>
                <div class="row-actions">
                  <button type="button" data-action="edit" title="Editar detalhes" aria-label="Editar detalhes">
                    <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M3 11.5 11.2 3.3a1.2 1.2 0 0 1 1.7 1.7L4.7 13.2 2.5 13.7Z" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>
                  </button>
                  <button type="button" data-action="duplicate" title="Duplicar" aria-label="Duplicar">
                    <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><rect x="5" y="5" width="8" height="8" rx="1.4" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M3.5 10.5V3.8A1.3 1.3 0 0 1 4.8 2.5H11" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>
                  </button>
                  <button type="button" data-action="delete" title="Excluir" aria-label="Excluir">
                    <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M3.5 4.5h9M6 4.5V3.4h4v1.1M5 4.5l.5 8h5l.5-8" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>
                  </button>
                </div>
              </td>
            </tr>`;
        })
        .join("");
    }

    const sum = rows.reduce((acc, tx) => {
      if (tx.type === "income") return acc + tx.amount;
      return acc - tx.amount;
    }, 0);
    $("footer-count").textContent = `${rows.length} ${rows.length === 1 ? "lançamento" : "lançamentos"}`;
    $("footer-sum").textContent = formatMoney(sum);
    $("footer-sum").className = `num ${sum < 0 ? "amount-expense" : "amount-income"}`;
    $("footer-note").textContent = "Soma filtrada (receitas − saídas)";
  }

  function budgetRows() {
    const expenseCats = state.categories.filter((c) => c.type === "expense");
    const source = periodTransactions();
    return expenseCats.map((cat) => {
      const spent = source.filter((t) => t.type === "expense" && t.categoryId === cat.id).reduce((s, t) => s + t.amount, 0);
      const monthly = Number(state.budgets[cat.id] || 0);
      const limit = state.annual ? monthly * 12 : monthly;
      const ratio = limit > 0 ? spent / limit : 0;
      return { cat, spent, monthly, limit, ratio };
    });
  }

  function renderBudgets() {
    $("budget-subtitle").textContent = state.annual
      ? "Limite anual = meta mensal × 12"
      : "Limites por categoria de despesa";
    $("budget-list").innerHTML = budgetRows()
      .map(({ cat, spent, monthly, limit, ratio }) => {
        const pct = Math.min(ratio * 100, 100);
        const cls = ratio > 1 ? "is-over" : ratio >= 0.85 ? "is-warn" : "";
        const label = state.annual ? formatPlainAmount(monthly) : formatPlainAmount(monthly);
        return `
          <div class="budget-item ${cls}" data-budget="${escapeHtml(cat.id)}">
            <div class="budget-name">
              <span class="pill" style="--pill:${escapeHtml(cat.color)}"><i></i>${escapeHtml(cat.name)}</span>
            </div>
            <input class="budget-input" data-budget-input="${escapeHtml(cat.id)}" inputmode="decimal" value="${escapeHtml(label)}" aria-label="Meta mensal de ${escapeHtml(cat.name)}" />
            <div class="budget-track"><div class="budget-fill" style="width:${pct.toFixed(1)}%"></div></div>
            <div class="budget-meta">
              <span>${escapeHtml(formatMoney(spent))} de ${escapeHtml(formatMoney(limit || 0))}</span>
              <span>${limit > 0 ? `${Math.round(ratio * 100)}%` : "Sem meta"}${ratio > 1 ? " · acima" : ""}</span>
            </div>
          </div>`;
      })
      .join("");
  }

  function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  function setupCanvas(canvas) {
    const ratio = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(280, Math.floor(rect.width || canvas.clientWidth || 320));
    const height = Math.floor(Math.min(176, Math.max(148, width * 0.42)));
    canvas.width = Math.floor(width * ratio);
    canvas.height = Math.floor(height * ratio);
    canvas.style.height = `${height}px`;
    const ctx = canvas.getContext("2d");
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    return { ctx, width, height };
  }

  function renderDonut() {
    const canvas = $("donut-chart");
    const { ctx, width, height } = setupCanvas(canvas);
    ctx.clearRect(0, 0, width, height);

    const expenses = periodTransactions().filter((t) => t.type === "expense");
    const totals = new Map();
    for (const tx of expenses) {
      totals.set(tx.categoryId, (totals.get(tx.categoryId) || 0) + tx.amount);
    }
    const slices = [...totals.entries()]
      .map(([id, amount]) => ({ cat: categoryById(id), amount }))
      .sort((a, b) => b.amount - a.amount);
    const total = slices.reduce((s, x) => s + x.amount, 0);

    const cx = width * 0.34;
    const cy = height * 0.5;
    const radius = Math.min(width, height) * 0.38;
    const inner = radius * 0.74;

    if (!total) {
      ctx.fillStyle = cssVar("--ink-3");
      ctx.font = "13px Inter, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("Sem despesas neste período", width / 2, height / 2);
      $("donut-legend").innerHTML = "";
      return;
    }

    let angle = -Math.PI / 2;
    for (const slice of slices) {
      const sweep = (slice.amount / total) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, radius, angle, angle + sweep);
      ctx.closePath();
      ctx.fillStyle = slice.cat.color;
      ctx.fill();
      angle += sweep;
    }
    ctx.globalCompositeOperation = "destination-out";
    ctx.beginPath();
    ctx.arc(cx, cy, inner, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalCompositeOperation = "source-over";

    const label = formatMoney(total);
    const maxLabelWidth = inner * 1.62;
    let fontSize = 11;
    ctx.fillStyle = cssVar("--ink");
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `600 ${fontSize}px "IBM Plex Mono", monospace`;
    while (fontSize > 8 && ctx.measureText(label).width > maxLabelWidth) {
      fontSize -= 0.5;
      ctx.font = `600 ${fontSize}px "IBM Plex Mono", monospace`;
    }
    ctx.fillText(label, cx, cy);
    ctx.textBaseline = "alphabetic";

    $("donut-legend").innerHTML = slices
      .map((slice) => {
        const pct = (slice.amount / total) * 100;
        return `
          <li>
            <i class="swatch" style="background:${escapeHtml(slice.cat.color)}"></i>
            <span class="name">${escapeHtml(slice.cat.name)}</span>
            <span class="amt">${escapeHtml(formatMoney(slice.amount))} · ${pct.toFixed(0)}%</span>
            <div class="bar"><span style="width:${pct.toFixed(1)}%;background:${escapeHtml(slice.cat.color)}"></span></div>
          </li>`;
      })
      .join("");
  }

  function renderCashflow() {
    $("cashflow-subtitle").textContent = `Receitas e despesas em ${state.year}`;
    const canvas = $("cashflow-chart");
    const { ctx, width, height } = setupCanvas(canvas);
    ctx.clearRect(0, 0, width, height);

    const series = MONTHS.map((_, month) => {
      const rows = state.transactions.filter((t) => inPeriod(t, state.year, month, false));
      const sum = summarize(rows);
      return { income: sum.income, expense: sum.expense };
    });
    const max = Math.max(1, ...series.flatMap((s) => [s.income, s.expense]));
    const padL = 8;
    const padR = 8;
    const padT = 12;
    const padB = 28;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;
    const groupW = plotW / 12;
    const barW = Math.max(4, groupW * 0.28);

    ctx.strokeStyle = cssVar("--line");
    ctx.beginPath();
    ctx.moveTo(padL, padT + plotH);
    ctx.lineTo(width - padR, padT + plotH);
    ctx.stroke();

    series.forEach((item, index) => {
      const x = padL + index * groupW + groupW / 2;
      const incomeH = (item.income / max) * plotH;
      const expenseH = (item.expense / max) * plotH;
      const active = !state.annual && state.month === index;
      ctx.fillStyle = cssVar("--income");
      ctx.globalAlpha = active || state.annual ? 1 : 0.45;
      ctx.fillRect(x - barW - 1, padT + plotH - incomeH, barW, incomeH);
      ctx.fillStyle = cssVar("--expense");
      ctx.fillRect(x + 1, padT + plotH - expenseH, barW, expenseH);
      ctx.globalAlpha = 1;
      ctx.fillStyle = active ? cssVar("--ink") : cssVar("--ink-3");
      ctx.font = "10px Inter, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(MONTHS[index], x, height - 10);
    });
  }

  function renderCharts() {
    renderDonut();
    renderCashflow();
  }

  function renderCurrency() {
    document.querySelectorAll(".currency-btn").forEach((btn) => {
      const active = btn.dataset.currency === state.currency;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
  }

  function renderQuickAdd() {
    fillCategorySelect($("qa-category"), $("qa-type").value, $("qa-category").value);
    if (!$("qa-date").value) $("qa-date").value = defaultDateForPeriod();
  }

  function renderAll() {
    renderCurrency();
    renderMonths();
    renderKpis();
    renderFilters();
    renderQuickAdd();
    renderTable();
    renderBudgets();
    renderCharts();
    renderEmptyBanner();
  }

  function toast(message, { undo = false } = {}) {
    const stack = $("toast-stack");
    const el = document.createElement("div");
    el.className = "toast";
    el.innerHTML = `<span>${escapeHtml(message)}</span>${undo ? '<button type="button" data-undo>Desfazer</button>' : ""}`;
    stack.appendChild(el);
    const close = () => el.remove();
    if (undo) {
      el.querySelector("[data-undo]").addEventListener("click", () => {
        restoreUndo();
        close();
      });
    }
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
    return state.transactions.find((t) => t.id === id);
  }

  function openEntry(tx) {
    editingId = tx ? tx.id : null;
    $("entry-title").textContent = tx ? "Editar lançamento" : "Novo lançamento";
    const type = tx ? tx.type : $("qa-type").value || "expense";
    $("entry-type").value = type;
    fillCategorySelect($("entry-category"), type, tx ? tx.categoryId : undefined);
    $("entry-date").value = tx ? tx.date : defaultDateForPeriod();
    $("entry-desc").value = tx ? tx.description : "";
    $("entry-amount").value = tx ? formatPlainAmount(tx.amount) : "";
    $("entry-method").value = tx ? tx.method : "Pix";
    $("entry-status").value = tx ? tx.status : "paid";
    $("entry-recurring").checked = tx ? tx.recurring : false;
    $("entry-notes").value = tx ? tx.notes : "";
    $("entry-dialog").showModal();
    $("entry-desc").focus();
  }

  function closeEntry() {
    $("entry-dialog").close();
    editingId = null;
  }

  function saveEntry(event) {
    event.preventDefault();
    const amountDisplay = parseAmount($("entry-amount").value);
    if (!Number.isFinite(amountDisplay) || amountDisplay <= 0) {
      toast("Informe um valor válido");
      return;
    }
    const payload = {
      date: $("entry-date").value,
      description: $("entry-desc").value.trim(),
      categoryId: $("entry-category").value,
      type: $("entry-type").value,
      amount: toStoredAmount(amountDisplay),
      method: $("entry-method").value,
      status: $("entry-status").value,
      recurring: $("entry-recurring").checked,
      notes: $("entry-notes").value.trim(),
    };
    if (!payload.description || !payload.date) {
      toast("Preencha descrição e data");
      return;
    }
    if (editingId) {
      const tx = findTx(editingId);
      Object.assign(tx, payload);
      toast("Lançamento atualizado");
    } else {
      state.transactions.push({ id: uid(), ...payload });
      toast("Lançamento adicionado");
    }
    persist();
    closeEntry();
    renderAll();
  }

  function startCellEdit(td) {
    if (cellEdit) commitCellEdit(true);
    const tr = td.closest("tr");
    const tx = findTx(tr?.dataset.id);
    if (!tx) return;
    const field = td.dataset.field;
    cellEdit = { id: tx.id, field, td, original: td.innerHTML };

    let input;
    if (field === "categoryId") {
      input = document.createElement("select");
      input.className = "cell-input";
      for (const cat of categoriesForType(tx.type)) {
        const opt = document.createElement("option");
        opt.value = cat.id;
        opt.textContent = cat.name;
        input.appendChild(opt);
      }
      input.value = tx.categoryId;
    } else if (field === "method") {
      input = document.createElement("select");
      input.className = "cell-input";
      for (const method of METHODS) {
        const opt = document.createElement("option");
        opt.value = method;
        opt.textContent = method;
        input.appendChild(opt);
      }
      input.value = tx.method;
    } else if (field === "date") {
      input = document.createElement("input");
      input.type = "date";
      input.className = "cell-input";
      input.value = tx.date;
    } else if (field === "amount") {
      input = document.createElement("input");
      input.type = "text";
      input.inputMode = "decimal";
      input.className = "cell-input";
      input.value = formatPlainAmount(tx.amount);
    } else {
      input = document.createElement("input");
      input.type = "text";
      input.className = "cell-input";
      input.value = field === "notes" ? tx.notes : tx.description;
    }

    td.textContent = "";
    td.appendChild(input);
    input.focus();
    if (input.select) input.select();

    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        commitCellEdit(true);
      } else if (event.key === "Escape") {
        event.preventDefault();
        commitCellEdit(false);
      }
    });
    input.addEventListener("blur", () => commitCellEdit(true));
    if (input.tagName === "SELECT") {
      input.addEventListener("change", () => commitCellEdit(true));
    }
  }

  function commitCellEdit(save) {
    if (!cellEdit) return;
    const { id, field, td } = cellEdit;
    const input = td.querySelector("input, select");
    const tx = findTx(id);
    cellEdit = null;
    if (!save || !tx || !input) {
      renderTable();
      return;
    }
    if (field === "amount") {
      const parsed = parseAmount(input.value);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        toast("Valor inválido");
        renderTable();
        return;
      }
      tx.amount = toStoredAmount(parsed);
    } else if (field === "description") {
      const value = input.value.trim();
      if (!value) {
        toast("A descrição não pode ficar vazia");
        renderTable();
        return;
      }
      tx.description = value.slice(0, 80);
    } else if (field === "notes") {
      tx.notes = input.value.trim().slice(0, 240);
    } else if (field === "date") {
      if (!input.value) {
        renderTable();
        return;
      }
      tx.date = input.value;
    } else if (field === "categoryId" || field === "method") {
      tx[field] = input.value;
    }
    persist();
    renderAll();
  }

  function exportCsv() {
    const header = ["Data", "Descrição", "Tipo", "Categoria", "Valor", "Moeda", "Pagamento", "Status", "Recorrente", "Notas"];
    const lines = [header.join(";")];
    const rows = [...state.transactions].sort((a, b) => a.date.localeCompare(b.date));
    for (const tx of rows) {
      const cat = categoryById(tx.categoryId);
      const amount = formatPlainAmount(tx.amount).replace(/\s/g, "");
      const cells = [
        tx.date.split("-").reverse().join("/"),
        tx.description,
        TYPES[tx.type],
        cat?.name || "",
        amount,
        state.currency,
        tx.method,
        tx.status === "paid" ? "Pago" : "Pendente",
        tx.recurring ? "Sim" : "Não",
        tx.notes,
      ].map((cell) => `"${String(cell).replace(/"/g, '""')}"`);
      lines.push(cells.join(";"));
    }
    const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8" });
    downloadBlob(blob, `financas-${state.year}.csv`);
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
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    downloadBlob(blob, `financas-backup-${state.year}.json`);
    toast("Backup JSON exportado");
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function renderCategoryManager() {
    $("category-manage").innerHTML = state.categories
      .map((cat) => {
        const used = state.transactions.filter((t) => t.categoryId === cat.id).length;
        return `
          <li>
            <span class="pill" style="--pill:${escapeHtml(cat.color)}"><i></i>${escapeHtml(cat.name)}</span>
            <span class="muted">${escapeHtml(TYPES[cat.type])} · ${used}</span>
            ${
              cat.builtin
                ? '<span class="muted">Padrão</span>'
                : `<button type="button" class="btn btn-ghost" data-del-cat="${escapeHtml(cat.id)}">Excluir</button>`
            }
          </li>`;
      })
      .join("");
  }

  function applyTheme(theme) {
    const next = theme === "dark" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem(THEME_KEY, next);
  }

  function bindEvents() {
    $("theme-toggle").addEventListener("click", () => {
      const current = document.documentElement.getAttribute("data-theme");
      applyTheme(current === "dark" ? "light" : "dark");
      persist();
      renderCharts();
    });

    document.querySelectorAll(".currency-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.currency = btn.dataset.currency;
        persist();
        renderAll();
      });
    });

    $("year-prev").addEventListener("click", () => {
      state.year -= 1;
      persist();
      renderAll();
    });
    $("year-next").addEventListener("click", () => {
      state.year += 1;
      persist();
      renderAll();
    });

    $("month-nav").addEventListener("click", (event) => {
      const btn = event.target.closest("[data-month]");
      if (!btn) return;
      if (btn.dataset.month === "annual") state.annual = true;
      else {
        state.annual = false;
        state.month = Number(btn.dataset.month);
      }
      $("qa-date").value = defaultDateForPeriod();
      persist();
      renderAll();
    });

    $("search-input").addEventListener("input", (event) => {
      state.search = event.target.value;
      renderTable();
    });

    $("filter-row").addEventListener("click", (event) => {
      const chip = event.target.closest("[data-filter]");
      if (!chip) return;
      if (chip.dataset.filter === "type") state.typeFilter = chip.dataset.value;
      if (chip.dataset.filter === "status") state.statusFilter = chip.dataset.value;
      if (chip.dataset.filter === "category") state.categoryFilter = chip.dataset.value;
      renderFilters();
      renderTable();
    });

    document.querySelector(".sheet thead").addEventListener("click", (event) => {
      const btn = event.target.closest("[data-sort]");
      if (!btn) return;
      if (state.sortKey === btn.dataset.sort) state.sortDir = state.sortDir === "asc" ? "desc" : "asc";
      else {
        state.sortKey = btn.dataset.sort;
        state.sortDir = btn.dataset.sort === "amount" || btn.dataset.sort === "date" ? "desc" : "asc";
      }
      renderTable();
    });

    $("qa-type").addEventListener("change", () => {
      fillCategorySelect($("qa-category"), $("qa-type").value);
    });

    $("quick-add").addEventListener("submit", (event) => {
      event.preventDefault();
      const amountDisplay = parseAmount($("qa-amount").value);
      const description = $("qa-desc").value.trim();
      if (!description || !Number.isFinite(amountDisplay) || amountDisplay <= 0) {
        toast("Informe descrição e valor");
        return;
      }
      const type = $("qa-type").value;
      state.transactions.push({
        id: uid(),
        date: $("qa-date").value || defaultDateForPeriod(),
        description,
        categoryId: $("qa-category").value,
        type,
        amount: toStoredAmount(amountDisplay),
        method: "Pix",
        status: "paid",
        recurring: false,
        notes: "",
      });
      $("qa-desc").value = "";
      $("qa-amount").value = "";
      persist();
      renderAll();
      toast("Lançamento adicionado");
    });

    $("sheet-body").addEventListener("click", (event) => {
      const actionBtn = event.target.closest("[data-action]");
      const tr = event.target.closest("tr[data-id]");
      if (!tr) return;
      const tx = findTx(tr.dataset.id);
      if (!tx) return;

      if (actionBtn) {
        const action = actionBtn.dataset.action;
        if (action === "toggle-status") {
          tx.status = tx.status === "paid" ? "pending" : "paid";
          persist();
          renderAll();
        } else if (action === "toggle-recurring") {
          tx.recurring = !tx.recurring;
          persist();
          renderTable();
        } else if (action === "edit") {
          openEntry(tx);
        } else if (action === "duplicate") {
          const copy = { ...tx, id: uid(), description: `${tx.description} (cópia)` };
          const index = state.transactions.findIndex((t) => t.id === tx.id);
          state.transactions.splice(index + 1, 0, copy);
          persist();
          renderAll();
          toast("Lançamento duplicado");
        } else if (action === "delete") {
          const index = state.transactions.findIndex((t) => t.id === tx.id);
          undoPayload = { tx, index };
          state.transactions.splice(index, 1);
          persist();
          renderAll();
          toast("Lançamento excluído", { undo: true });
          window.clearTimeout(undoTimer);
          undoTimer = window.setTimeout(() => {
            undoPayload = null;
          }, 7000);
        }
        return;
      }

      const td = event.target.closest("td.editable");
      if (td) startCellEdit(td);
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

    $("open-entry").addEventListener("click", () => openEntry(null));
    $("close-entry").addEventListener("click", closeEntry);
    $("cancel-entry").addEventListener("click", closeEntry);
    $("entry-form").addEventListener("submit", saveEntry);
    $("entry-type").addEventListener("change", () => {
      fillCategorySelect($("entry-category"), $("entry-type").value);
    });

    $("manage-categories").addEventListener("click", () => {
      renderCategoryManager();
      $("category-dialog").showModal();
    });
    $("close-categories").addEventListener("click", () => $("category-dialog").close());
    $("category-form").addEventListener("submit", (event) => {
      event.preventDefault();
      const name = $("cat-name").value.trim();
      if (!name) return;
      const id = `custom_${Date.now().toString(36)}`;
      state.categories.push({
        id,
        name: name.slice(0, 28),
        type: $("cat-type").value,
        color: $("cat-color").value,
        builtin: false,
      });
      $("cat-name").value = "";
      persist();
      renderCategoryManager();
      renderAll();
      toast("Categoria criada");
    });
    $("category-manage").addEventListener("click", (event) => {
      const btn = event.target.closest("[data-del-cat]");
      if (!btn) return;
      const id = btn.dataset.delCat;
      const used = state.transactions.some((t) => t.categoryId === id);
      if (used) {
        toast("Remova ou recategorize os lançamentos antes de excluir");
        return;
      }
      state.categories = state.categories.filter((c) => c.id !== id);
      delete state.budgets[id];
      persist();
      renderCategoryManager();
      renderAll();
    });

    $("data-menu-btn").addEventListener("click", () => {
      const menu = $("data-menu");
      const open = menu.hidden;
      menu.hidden = !open;
      $("data-menu-btn").setAttribute("aria-expanded", String(open));
    });
    document.addEventListener("click", (event) => {
      if (!event.target.closest(".menu-wrap")) {
        $("data-menu").hidden = true;
        $("data-menu-btn").setAttribute("aria-expanded", "false");
      }
    });
    $("data-menu").addEventListener("click", (event) => {
      const btn = event.target.closest("[data-action]");
      if (!btn) return;
      $("data-menu").hidden = true;
      const action = btn.dataset.action;
      if (action === "export-csv") exportCsv();
      if (action === "export-json") exportJson();
      if (action === "import-json") $("import-file").click();
      if (action === "restore-sample") {
        loadSample();
      }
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
        const text = await file.text();
        applyImported(JSON.parse(text));
        renderAll();
        toast("Backup importado");
      } catch (err) {
        toast("Não foi possível importar este JSON");
      }
    });

    document.addEventListener("keydown", (event) => {
      const tag = event.target.tagName;
      const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || event.target.isContentEditable;
      if (event.key === "Escape") {
        if ($("entry-dialog").open) closeEntry();
        if ($("category-dialog").open) $("category-dialog").close();
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z" && undoPayload) {
        event.preventDefault();
        restoreUndo();
        return;
      }
      if (typing || $("app-shell").hidden) return;
      if (event.key === "/") {
        event.preventDefault();
        $("search-input").focus();
      } else if (event.key.toLowerCase() === "n") {
        event.preventDefault();
        openEntry(null);
      } else if (event.key.toLowerCase() === "t") {
        $("theme-toggle").click();
      } else if (event.key === "ArrowLeft") {
        if (state.annual) {
          state.annual = false;
          state.month = 11;
        } else if (state.month === 0) {
          state.month = 11;
          state.year -= 1;
        } else state.month -= 1;
        persist();
        renderAll();
      } else if (event.key === "ArrowRight") {
        if (state.annual) {
          state.annual = false;
          state.month = 0;
          state.year += 1;
        } else if (state.month === 11) {
          state.annual = true;
        } else state.month += 1;
        persist();
        renderAll();
      }
    });

    window.addEventListener("resize", () => {
      window.clearTimeout(renderCharts._t);
      renderCharts._t = window.setTimeout(renderCharts, 120);
    });
  }

  async function loadSample() {
    if (state.transactions.length && !window.confirm("Carregar os dados de exemplo? Os lançamentos atuais serão substituídos.")) {
      return;
    }
    try {
      setSync("saving");
      const data = await api("/api/sample", { method: "POST" });
      applyLedger(data.ledger);
      setSync("saved");
      $("qa-date").value = defaultDateForPeriod();
      renderAll();
      toast("Exemplo carregado");
    } catch (error) {
      setSync("error");
      toast("Não foi possível carregar o exemplo");
    }
  }

  let authMode = "login";
  let eventsBound = false;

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

  async function enterApp(me) {
    renderIdentity(me);
    const stored = await api("/api/ledger");
    applyLedger(stored.ledger);
    ledgerReady = true;
    setSync("saved");
    showApp();
    $("qa-date").value = defaultDateForPeriod();
    renderAll();
  }

  function bindAuth() {
    $("tab-login").addEventListener("click", () => setAuthMode("login"));
    $("tab-register").addEventListener("click", () => setAuthMode("register"));
    $("auth-theme-toggle").addEventListener("click", () => $("theme-toggle").click());
    $("auth-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      $("auth-error").hidden = true;
      const payload = {
        email: $("auth-email").value.trim(),
        password: $("auth-password").value,
      };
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
    $("logout-btn").addEventListener("click", async () => {
      try {
        await api("/api/auth/logout", { method: "POST" });
      } catch (error) {
        // A tela de acesso volta mesmo se a saída remota falhar.
      }
      ledgerReady = false;
      state.transactions = [];
      state.categories = BUILTIN_CATEGORIES.map((category) => ({ ...category }));
      state.budgets = { ...DEFAULT_BUDGETS };
      $("identity-badge").hidden = true;
      $("auth-name").value = "";
      $("auth-email").value = "";
      $("auth-password").value = "";
      setAuthMode("login");
      showAuth();
    });
  }

  async function boot() {
    const theme = localStorage.getItem(THEME_KEY);
    applyTheme(theme === "dark" ? "dark" : "light");
    if (!eventsBound) {
      bindEvents();
      bindAuth();
      $("load-sample").addEventListener("click", () => loadSample());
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
