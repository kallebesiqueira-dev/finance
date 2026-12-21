# Planilha de finanças pessoais

Aplicação web estática, em português, para acompanhar receitas, despesas, investimentos e metas mensais. Não usa framework nem bundler: basta abrir os arquivos no navegador.

Os valores são gravados em reais (BRL) no `localStorage` deste navegador. A troca de moeda só altera a exibição, com taxas fixas de referência: **1 USD = R$ 5,45** e **1 EUR = R$ 6,12**.

## Estrutura

```
.
├── index.html    # marcação da interface
├── styles.css    # tema claro/escuro, layout e componentes
├── app.js        # estado, planilha, gráficos, persistência e exportação
└── README.md     # este arquivo
```

## Como abrir localmente

Na pasta do projeto:

```bash
python3 -m http.server 8000 --bind 127.0.0.1
```

Depois acesse [http://127.0.0.1:8000](http://127.0.0.1:8000).

Também é possível abrir `index.html` direto no navegador. Um servidor local evita restrições de alguns ambientes ao carregar `app.js`.

Na primeira visita, a planilha carrega um exemplo realista de 2026 para você testar filtros, metas e gráficos.

## Funcionalidades

- Navegação por mês (`Jan`–`Dez`) e **Visão Anual**, com troca de ano.
- Faixa de indicadores: saldo líquido, receitas, despesas, investimentos e taxa de poupança, com comparação ao período anterior quando há dados.
- Planilha com inclusão rápida, edição direta nas células e formulário completo.
- Categorias coloridas (Moradia, Alimentação, Transporte, Saúde, Lazer, Assinaturas, Educação, Salário, Freelance, Investimentos, Outros) e categorias personalizadas.
- Status `Pago` / `Pendente`, recorrência, duplicar e excluir com desfazer.
- Busca, filtros por tipo, status e categoria, e ordenação pelas colunas.
- Rodapé com quantidade de linhas e soma filtrada.
- Metas mensais por categoria de despesa, com barra de progresso e alerta de estouro.
- Gráficos em canvas: despesas por categoria e fluxo de caixa do ano.
- Tema claro e escuro, persistido no navegador.
- Moedas de exibição: `R$ BRL`, `€ EUR` e `$ USD`.
- Exportar CSV (UTF-8 com BOM, separador `;`), backup JSON, importar JSON, limpar dados e restaurar o exemplo.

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

Tudo fica no `localStorage` do navegador (`financas.planilha.v1`, `financas.theme`, `financas.currency`). Não há servidor nem conta. Use **Backup JSON** antes de limpar o navegador ou trocar de máquina.

O CSV sai em UTF-8 com BOM para abrir corretamente no Excel e no Google Sheets em português. Os valores exportados seguem a moeda de exibição ativa.
