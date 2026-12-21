# Planilha de finanças pessoais

Aplicação em português para acompanhar receitas, despesas, investimentos e metas mensais. O frontend continua em HTML, CSS e JavaScript puros. Um servidor Node.js autentica cada pessoa pelo login do Grok Bot e grava a planilha no servidor.

Cinco pessoas podem usar o mesmo app privado. Cada conta vê somente os próprios lançamentos, metas, categorias e preferências. O identificador da sessão vem do login; o navegador não escolhe de quem são os dados.

Os valores são gravados em reais (BRL). A troca de moeda só altera a exibição, com taxas fixas de referência: **1 USD = R$ 5,45** e **1 EUR = R$ 6,12**.

## Estrutura

```
.
├── index.html              # interface
├── styles.css              # tema claro/escuro e layout
├── app.js                  # planilha, gráficos e sincronização
├── server.js               # servidor local e de produção
├── api/                    # rotas autenticadas
├── lib/                    # banco, validação e regras da planilha
├── migrations/             # esquema Postgres
├── cursor/identity.js      # leitura da sessão (não editar)
├── cursor/identity.dev.js  # visitante simulado só no desenvolvimento local
├── cursor-app.json         # declara o banco Postgres da publicação
├── package.json
└── README.md
```

## Como abrir localmente

```bash
npm install
npm start
```

Depois acesse [http://127.0.0.1:8765](http://127.0.0.1:8765).

Sem `DATABASE_URL`, o servidor usa PGlite e guarda os dados em `.pglite/`. Na publicação, o app usa o Postgres da plataforma.

No desenvolvimento local não há login real. O servidor simula um visitante inventado (`Dev Viewer`, `dev@example.com`). A publicação usa o login do Grok Bot.

## Contas e dados

- O app publicado é privado. Quem entra passa pelo login do Grok Bot; não há senha própria.
- O cabeçalho mostra o nome e o e-mail da sessão, e o estado **Salvo**, **Salvando…** ou **Erro ao salvar**.
- Cada usuário tem uma planilha independente, identificada pela sessão.
- Na primeira visita a planilha começa vazia. **Carregar dados de exemplo** preenche um ano de 2026 só para aquela conta.
- Recarregar a página ou reiniciar o servidor mantém os dados no banco.

Rotas autenticadas: `/api/me`, `/api/ledger`, `/api/transactions`, `/api/budgets`, `/api/categories`, `/api/preferences` e `/api/sample`.

## Funcionalidades

- Navegação por mês (`Jan`–`Dez`) e **Visão Anual**, com troca de ano.
- Faixa de indicadores: saldo líquido, receitas, despesas, investimentos e taxa de poupança, com comparação ao período anterior quando há dados.
- Planilha com inclusão rápida, edição direta nas células e formulário completo.
- Categorias coloridas e categorias personalizadas.
- Status `Pago` / `Pendente`, recorrência, duplicar e excluir com desfazer.
- Busca, filtros, ordenação e rodapé com a soma filtrada.
- Metas mensais por categoria de despesa.
- Gráficos em canvas: despesas por categoria e fluxo de caixa do ano.
- Tema claro e escuro, e moedas `R$ BRL`, `€ EUR` e `$ USD`.
- Exportar CSV (UTF-8 com BOM, separador `;`), backup JSON, importar JSON, limpar dados e carregar o exemplo.

Saldo líquido = receitas − despesas − investimentos.  
Taxa de poupança = (receitas − despesas) / receitas.

## Atalhos de teclado

| Atalho | Ação |
| --- | --- |
| `N` | Abrir novo lançamento |
| `/` | Focar a busca |
| `T` | Alternar tema claro/escuro |
| `←` `→` | Mês anterior / próximo (depois de dezembro, abre a visão anual) |
| `Enter` | Confirmar edição de célula |
| `Esc` | Cancelar edição ou fechar o painel |
| `Ctrl+Z` / `Cmd+Z` | Desfazer a última exclusão |

Os atalhos de letra não disparam enquanto você digita em um campo.

## Dados e privacidade

A planilha fica no banco do servidor, separada por usuário. O CSV e o JSON exportam apenas os dados da conta conectada.

O CSV sai em UTF-8 com BOM para abrir no Excel e no Google Sheets em português. Os valores exportados seguem a moeda de exibição ativa.
