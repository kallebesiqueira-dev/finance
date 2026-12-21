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

O cabeçalho mostra o nome, o e-mail e o estado **Salvo**, **Salvando…** ou **Erro ao salvar**.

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

Na primeira visita a planilha começa vazia. **Carregar dados de exemplo** preenche um ano de 2026 só para aquela conta.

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

Os atalhos de letra não disparam enquanto você digita em um campo, nem na tela de acesso.

## Dados e privacidade

A planilha fica no servidor, separada por usuário. O CSV e o JSON exportam apenas os dados da conta conectada.

O CSV sai em UTF-8 com BOM para abrir no Excel e no Google Sheets em português. Os valores exportados seguem a moeda de exibição ativa.
