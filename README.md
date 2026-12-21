# Planilha de finanças pessoais

Aplicação em português para acompanhar receitas, despesas, investimentos e metas mensais. O frontend é HTML, CSS e JavaScript puros. O login usa e-mail e senha, e a planilha de cada pessoa fica no servidor.

O repositório de destino é [kallebesiqueira-dev/finance](https://github.com/kallebesiqueira-dev/finance). A publicação prevista é no Vercel, com um Blob store **privado**.

Cinco ou mais pessoas podem usar o mesmo app. Cada conta vê somente os próprios lançamentos, metas, categorias e preferências. O navegador não escolhe de quem são os dados: o servidor lê a sessão assinada e abre apenas o arquivo daquela conta.

Os valores são gravados em reais (BRL). A troca de moeda só altera a exibição, com taxas fixas de referência: **1 USD = R$ 5,45** e **1 EUR = R$ 6,12**.

## Estrutura

```
.
├── public/                 # interface estática
│   ├── index.html
│   ├── styles.css
│   ├── app.js
│   └── favicon.svg
├── api/index.js            # função serverless do Vercel
├── lib/                    # autenticação, Blob e regras da planilha
├── server.js               # servidor local (`npm start`)
├── vercel.json             # encaminha `/api/*` para `api/index.js?__path=...`
├── package.json
└── README.md
```

## Autenticação

- **Criar conta** pede nome, e-mail e senha.
- **Entrar** confere o e-mail e a senha.
- A senha é guardada com `crypto.scryptSync` e um salt aleatório por usuário. A conferência usa `crypto.timingSafeEqual`.
- A sessão vai em cookie `HttpOnly`, `SameSite=Lax`, `Path=/`. Em produção o cookie também é `Secure`.
- O cookie é assinado com HMAC-SHA256. A chave vem de `SESSION_SECRET`. Se ela não existir, o servidor deriva uma chave a partir de `BLOB_READ_WRITE_TOKEN`. No desenvolvimento local sem essas variáveis, usa uma chave fixa só para testes.
- **Sair** apaga o cookie.

Rotas de acesso: `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout` e `GET /api/me`.

O cabeçalho não mostra o nome da pessoa. No computador ele traz a marca, o estado **Salvo**, **Salvando…** ou **Erro ao salvar**, a moeda, o tema, **Mais** e **Sair**. No celular a barra fica só com a marca e o botão **☰**, que abre a conta (nome, e-mail e estado), a moeda, o tema, exportar, importar e **Sair**.

## Armazenamento

Quando `BLOB_READ_WRITE_TOKEN` está definido, o servidor grava JSON em um Vercel Blob **privado** (`@vercel/blob` 2.9, `access: 'private'`):

- `financas/users.json` — contas, com salt e hash. A senha em texto puro não é gravada.
- `financas/data/<userId>.json` — planilha daquela conta.

A leitura usa `get(pathname, { access: 'private', useCache: false })`, para a gravação aparecer na hora. A escrita usa `put` com `allowOverwrite: true` e `addRandomSuffix: false`.

Sem `BLOB_READ_WRITE_TOKEN`, o mesmo conteúdo fica em `.data/` no disco. Essa pasta não entra no Git. No Vercel o disco da função não é persistente, então a produção precisa do Blob privado.

Toda rota autenticada (`/api/ledger`, `/api/state` e o restante do CRUD) lê e grava somente o arquivo do usuário da sessão.

## Como abrir localmente

```bash
npm install
npm start
```

Depois acesse [http://127.0.0.1:8765](http://127.0.0.1:8765).

Crie duas contas e confira que os lançamentos de uma não aparecem na outra. Reiniciar o servidor mantém os dados em `.data/`.

Para testar o Blob fora do Vercel:

```bash
BLOB_READ_WRITE_TOKEN="seu-token" SESSION_SECRET="uma-chave-longa" npm start
```

## Publicar no Vercel

1. Envie este projeto para [github.com/kallebesiqueira-dev/finance](https://github.com/kallebesiqueira-dev/finance).
2. No [Vercel](https://vercel.com/new), importe esse repositório.
3. Em **Storage**, crie um Blob store com acesso **Private** e conecte-o ao projeto. Isso define `BLOB_READ_WRITE_TOKEN`.
4. Em **Settings → Environment Variables**, cadastre `SESSION_SECRET` com um valor longo e aleatório, em Production e Preview.
5. Faça o deploy. O Vercel publica `public/index.html` em `/` e encaminha `/api/*` para `api/index.js`, preservando o caminho original em `__path`. `server.js` fica só para o `npm start` local.

Não use um Blob store público: os arquivos de usuário precisam permanecer privados e só o servidor, depois de validar a sessão, pode lê-los.

## Interface

O app tem três seções. No computador elas ficam em abas no topo; no celular, numa barra inferior, com o botão **+** para um novo lançamento. No iPhone e no Android a página permanece em 100% — sem zoom ao abrir e sem zoom ao tocar um campo — e a folha de lançamento abre sem focar o valor.

- **Visão geral:** saldo do período, receitas, despesas e economia, mais os gráficos e os lançamentos recentes.
- **Lançamentos:** busca, filtros e a lista agrupada por data.
- **Metas:** limite mensal de cada categoria de despesa, em colunas no computador, e as categorias personalizadas. O campo **Meta mensal** fica ao lado do rótulo, com largura curta.

O período fica no topo da área de trabalho: setas para o período anterior e o próximo, o nome do mês (por exemplo **Dezembro 2026**) e os atalhos em duas linhas — **Este mês**, **Mês passado** e **Trimestre** na primeira, **Ano** e **Personalizado** na segunda, com as duas colunas de baixo alinhadas à largura das três de cima. Tocar no nome abre o calendário de meses. Em **Personalizado** aparecem as datas inicial e final, no formato `DD/MM/AAAA`.

Os botões ficam entre 36px e 40px no computador e entre 40px e 44px no celular. Na área de metas, o nome da categoria, o percentual, o valor gasto e o campo **Meta mensal** ficam na mesma linha de cada cartão. O formulário de categoria alinha nome, tipo, cor e **Criar categoria** na mesma altura.

A busca ocupa a largura da lista. Os filtros de tipo são **Todos**, **Receitas**, **Despesas** e **Investimentos**. O status é **Todos**, **Pagos** e **Pendentes**. As categorias aparecem como chips com o nome e um quadrado de cor, quebrando em linhas para todas ficarem visíveis. Com algum filtro ativo, a barra mostra a quantidade, o subtotal e **Limpar filtros**.

Cada lançamento mostra a categoria pelo nome, a descrição, o pagamento, o status, o valor alinhado à direita e os botões **Editar** e **Excluir**. A folha de novo lançamento empilha valor, data, descrição e categoria com a mesma altura, com respiro dos dois lados para o anel de foco e a barra de rolagem. No computador, valor e data dividem a primeira linha e a janela cabe na tela com **Mais detalhes** fechado. Pagamento, recorrência e notas ficam em **Mais detalhes**. **Cancelar** e **Salvar** ficam lado a lado. Se faltar valor, descrição ou data, o aviso aparece em português logo abaixo do campo.

## Funcionalidades

- Saldo do período = receitas − despesas − investimentos. Economia = (receitas − despesas) / receitas.
- Comparação com o período anterior quando já existem lançamentos.
- Categorias padrão e categorias criadas pela pessoa, cada uma com nome e cor.
- Status `Pago` / `Pendente`, recorrência, duplicar e excluir com desfazer.
- Metas mensais com barra de progresso, percentual e os estados dentro da meta, perto do limite e acima da meta.
- Gráficos em canvas: despesas por categoria, com o nome e a barra de cada uma, e fluxo de caixa do ano. No computador o fluxo de caixa ocupa a altura do cartão ao lado, com grades, legenda e o total do ano.
- Tema claro e escuro, e moedas `R$`, `€` e `US$`.
- **Mais** no computador, e o menu **☰** no celular, reúnem exportar CSV (UTF-8 com BOM, separador `;`), backup JSON, importar JSON, limpar dados e carregar o exemplo.

Na primeira visita a planilha começa vazia. **Carregar dados de exemplo** preenche um ano de 2026 só para aquela conta.

## Atalhos de teclado

| Atalho | Ação |
| --- | --- |
| `N` | Abrir novo lançamento |
| `/` | Ir para Lançamentos e focar a busca |
| `T` | Alternar tema claro/escuro |
| `←` `→` | Período anterior / próximo |
| `Esc` | Fechar o calendário, o menu ou a folha de lançamento |
| `Ctrl+Z` / `Cmd+Z` | Desfazer a última exclusão |

Os atalhos de letra não disparam enquanto você digita em um campo, nem na tela de acesso.

## Dados e privacidade

A planilha fica no servidor, separada por usuário. O CSV e o JSON exportam apenas os dados da conta conectada.

O CSV sai em UTF-8 com BOM para abrir no Excel e no Google Sheets em português. Os valores exportados seguem a moeda de exibição ativa.
