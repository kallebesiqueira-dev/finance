export const METHODS = ["Pix", "Débito", "Crédito", "Dinheiro", "Transferência", "Boleto"];
export const TYPES = ["income", "expense", "investment"];

export const BUILTIN_CATEGORIES = [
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

export const DEFAULT_BUDGETS = {
  moradia: 2800,
  alimentacao: 1400,
  transporte: 650,
  saude: 420,
  lazer: 480,
  assinaturas: 260,
  educacao: 350,
  outros: 300,
};

export function emptyLedger() {
  const now = new Date();
  return {
    version: 1,
    categories: BUILTIN_CATEGORIES.map((category) => ({ ...category })),
    budgets: { ...DEFAULT_BUDGETS },
    transactions: [],
    preferences: {
      currency: "BRL",
      theme: "light",
      year: now.getFullYear(),
      month: now.getMonth(),
      annual: false,
      period: "month",
      rangeStart: "",
      rangeEnd: "",
    },
  };
}

function pad(value) {
  return String(value).padStart(2, "0");
}

function isoDate(year, monthIndex, day) {
  const last = new Date(year, monthIndex + 1, 0).getDate();
  return `${year}-${pad(monthIndex + 1)}-${pad(Math.min(day, last))}`;
}

function uid() {
  return `tx_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function sampleLedger() {
  const ledger = emptyLedger();
  ledger.preferences.year = 2026;
  ledger.preferences.month = 11;
  const rows = [];
  const push = (month, day, description, categoryId, type, amount, method, status, recurring, notes) => {
    rows.push({
      id: uid(),
      date: isoDate(2026, month, day),
      description,
      categoryId,
      type,
      amount: Math.round(amount * 100) / 100,
      method,
      status,
      recurring,
      notes: notes || "",
    });
  };

  for (let month = 0; month < 12; month += 1) {
    const salary = 9200 + (month % 3) * 80;
    const market = 980 + month * 12;
    const ifood = 180 + (month % 4) * 25;
    const fuel = 320 + (month % 5) * 18;
    const uber = 90 + (month % 3) * 20;
    const health = month === 3 || month === 8 ? 540 : 160;
    const leisure = month === 11 ? 720 : 210 + (month % 4) * 30;
    const course = month % 2 === 0 ? 189 : 0;
    const invest = 1200 + (month % 3) * 150;
    const freelance = month === 2 || month === 6 || month === 10 ? 1800 + month * 20 : 0;

    push(month, 5, "Salário CLT", "salario", "income", salary, "Transferência", "paid", true, "Folha mensal");
    if (freelance) {
      push(month, 18, "Projeto freelance", "freelance", "income", freelance, "Pix", month === 10 ? "pending" : "paid", false, "Entrega de interface");
    }
    push(month, 8, "Aluguel", "moradia", "expense", 2450, "Boleto", "paid", true, "Apartamento");
    push(month, 10, "Condomínio", "moradia", "expense", 680, "Boleto", "paid", true, "");
    push(month, 12, "Supermercado", "alimentacao", "expense", market, "Débito", "paid", false, "Compra do mês");
    push(month, 16, "Delivery", "alimentacao", "expense", ifood, "Crédito", "paid", false, "");
    push(month, 7, "Combustível", "transporte", "expense", fuel, "Crédito", "paid", false, "");
    push(month, 21, "Aplicativo de transporte", "transporte", "expense", uber, "Crédito", "paid", false, "");
    push(month, 14, month === 3 || month === 8 ? "Consulta e exames" : "Farmácia", "saude", "expense", health, "Pix", "paid", false, "");
    push(month, 22, month === 11 ? "Viagem de fim de ano" : "Cinema e jantar", "lazer", "expense", leisure, "Crédito", month === 11 ? "pending" : "paid", false, "");
    push(month, 3, "Streaming", "assinaturas", "expense", 55.9, "Crédito", "paid", true, "Plano família");
    push(month, 4, "Academia", "assinaturas", "expense", 129.9, "Débito", "paid", true, "");
    if (course) push(month, 11, "Curso online", "educacao", "expense", course, "Pix", "paid", false, "");
    push(month, 6, "Aporte mensal", "investimentos", "investment", invest, "Transferência", "paid", true, "Tesouro e ETF");
    if (month === 11) {
      push(month, 19, "Presentes", "outros", "expense", 340, "Pix", "pending", false, "Amigos e família");
      push(month, 27, "Conta de luz", "moradia", "expense", 186.4, "Boleto", "pending", true, "");
    }
  }

  ledger.transactions = rows;
  return ledger;
}
