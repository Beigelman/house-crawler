# Find My

Painel pessoal para encontrar imóveis em Brasília e acompanhar preços de voos.
A interface reúne anúncios, cotações, buscas salvas e histórico de coletas.
O monitor de imóveis coleta anúncios de DF Imóveis e Wimoveis, guarda o histórico
no Supabase e envia novidades por email.

## Organização

```text
backend/
  src/
    runtime/             # Comandos, configuração, composição e polling
    property/
      domain/            # Regras puras de correspondência das buscas
      application/       # Coleta, validação, notificação e ciclo da execução
      providers/         # Integrações com os portais e parsing de HTML
      persistence/       # Implementação do store com tabelas e RPCs
      notifications/     # Resend e templates de email
      ports.ts           # Contratos usados pelos casos de uso
    platform/            # HTTP, diagnósticos, cliente de banco e robots.txt
  supabase/              # Configuração local e migrations versionadas
  tests/                 # Unitários, integração, suporte e fixtures
  scripts/               # Execução e supervisão no host
  deno.json              # Tarefas, dependências e formatação Deno
  deno.lock              # Lockfile do backend
  .env.example           # Modelo do ambiente do worker
  Makefile               # Atalhos de execução e logs
frontend/
  src/
    app/                 # Composição, rotas e layout
    features/            # Auth, dashboard, imóveis, buscas e execuções
    components/          # Cabeçalho e estados compartilhados
    lib/                 # Cliente público, respostas e formatação
    styles/              # Estilos globais e tokens
  tests/                 # Fluxos no navegador
shared/                  # Contratos, conversão monetária e tipos gerados
```

Comece pelo [mapa de arquitetura](docs/architecture.md). As regras de persistência
estão no [mapa do banco](docs/database.md), e a instalação completa está no
[guia de operação](docs/property-interface.md).

## Desenvolvimento

Requer Deno, Node, pnpm, Docker e Supabase CLI. Execute os comandos na raiz do
repositório. O arquivo `deno.json`, o `deno.lock` e o `.env` do worker ficam em
`backend/`. Para executar tarefas Deno da raiz, use `--config backend/deno.json`;
dentro de `backend/`, use `deno task <tarefa>`.

```sh
rtk supabase start --workdir backend
rtk pnpm --dir frontend install --frozen-lockfile
rtk pnpm --dir frontend exec playwright install chromium
rtk pnpm --dir frontend run dev
```

Configure `frontend/.env.local` com a URL e a chave pública do ambiente de
desenvolvimento, seguindo `frontend/.env.example`. A interface usa a porta 5173;
os testes usam 5174. O login exige a conta configurada como proprietária.

## Worker local

Na raiz do repositório, use o comando local para testar com a mesma instância
Supabase da interface de desenvolvimento.

```sh
rtk supabase start --workdir backend
rtk supabase migration up --local --workdir backend
rtk deno task --config backend/deno.json worker:local
```

O comando lê a URL e a chave da CLI local, exige `127.0.0.1`, ignora
`backend/.env` e desativa agendamentos e envio de emails. O worker processa
pedidos manuais da fila local. As consultas aos portais são reais. Para
consultar voos com uma chave autorizada, defina `SERPAPI_KEY` em
`backend/.env.local` e reinicie o comando. As chamadas consomem a cota do
fornecedor. Sem a chave, apenas imóveis são processados. A tarefa `worker`
normal usa `backend/.env`, que pode apontar para uma instância remota.

## Coletor

Copie `backend/.env.example` para `backend/.env` e preencha as credenciais do ambiente escolhido.
A credencial `SUPABASE_SECRET_KEY` (`sb_secret_...`) pertence exclusivamente ao worker.
Use a chave **Secret** de `rtk supabase status --workdir backend` no ambiente local
ou de **Settings > API Keys** no projeto hospedado. Não use a chave publishable
nem a chave JWT legada `service_role`.
Configure `RESEND_API_KEY` e `FROM_EMAIL` para o envio. Em **Buscas salvas**,
preencha **Email para novidades** em cada busca que deve enviar notificações.
Separe os endereços por vírgula para enviar a mais de um destinatário.
Ao atualizar uma instalação que ainda usa `TO_EMAILS`, aplique a migration de
destinatários e publique a interface. Salve os destinatários das buscas existentes
antes de atualizar o worker. A partir dessa atualização, `TO_EMAILS` pode ser
removida do ambiente.

```sh
rtk deno task --config backend/deno.json run        # Uma coleta
rtk deno task --config backend/deno.json validate   # Verificação dos anúncios existentes
rtk deno task --config backend/deno.json worker     # Fila manual e agendamento persistente
```

O worker verifica a fila ao iniciar e 30 segundos após cada ciclo. Em
**Buscas salvas**, edite uma busca de imóveis ou voos e escolha os horários em
**Agendamento**. Os horários são diários e usam o fuso de Brasília. O padrão é
06:00, 14:00 e 22:00 para imóveis e 10:00 e 20:00 para voos. Escolha
**Somente manual** para uma busca individual ou defina
`WORKER_SCHEDULE_ENABLED=false` para desativar todo o agendamento interno.
Todos os comandos compartilham o mesmo lease no banco.
404/410 confirmam remoção; bloqueios e falhas de rede preservam o último estado
conhecido. Uma falha de email fica registrada separadamente da coleta.

## Voos

Em **Buscas salvas**, clique em **Nova busca** e escolha **Voos** para salvar de
um a quatro trechos. Acompanhe as cotações e o histórico na página **Voos**.
As datas e os resultados são compartilhados com todas as contas autenticadas.
O piloto consulta Google Flights via SerpApi. A opção TAP filtra os números de
voo TP, inclusive em viagens com várias cidades. A conexão direta à TAP depende
de aprovação.

1. Aplique as migrations antes de atualizar a interface e o worker. Pare versões
   antigas do worker antes de ativar a fila de voos.
2. Confirme a permissão de consulta e armazenamento do histórico com o fornecedor.
   Configure `SERPAPI_KEY` no `backend/.env` e reinicie o worker. Para solicitar
   uma coleta manual, clique em **Consultar voos** na página **Voos**.
3. Os horários de coleta de cada voo são configuráveis em **Buscas salvas**.
   Use `FLIGHT_SCHEDULE_ENABLED=false` para manter apenas coletas manuais ou
   `FLIGHT_ENABLED=false` para desativar o coletor de voos. Sem chave ou com
   limites inválidos, o coletor de voos fica desligado. Ao retornar após uma
   interrupção, o worker recupera apenas o último horário devido de cada busca.

Cada coleta usa até uma chamada por trecho para cotar a viagem completa. O
worker segue uma combinação de voos por viagem e armazena o menor preço
observado por serviço.

Para receber avisos, preencha **Email para alertas de preço** na busca de voos
e configure `RESEND_API_KEY` e `FROM_EMAIL` no worker. Coletas manuais e
agendadas comparam a tarifa de cada itinerário com a última cotação disponível
para os mesmos critérios. As subidas e quedas são enviadas em emails separados,
com o preço anterior e o atual. A primeira cotação de cada itinerário registra
o preço de referência. Deixe o campo vazio para desativar os avisos.

Os limites padrão são 20 tentativas por execução (`FLIGHT_RUN_LIMIT`) e 250
por mês civil UTC (`FLIGHT_MONTHLY_LIMIT`), inclusive tentativas com falha.
Uma viagem com três trechos pode exigir 186 chamadas em 31 dias. Ajuste o
limite ao plano contratado e ao uso da mesma chave fora do worker.

O gráfico mostra o preço da viagem nas últimas 62 coletas da versão atual de
cada busca. Uma lacuna indica ausência de oferta ou falha. Os horários de
partida e chegada são locais.
Consulte o [plano e a pesquisa de fornecedores](docs/flight-search-plan.md).

## Verificação local

Os testes de integração preparam e limpam apenas o Supabase local descartável.
Não carregue o `.env` de produção nas provas. Execute Deno e Playwright
sequencialmente, pois compartilham os dados locais.

```sh
rtk deno task --config backend/deno.json test:unit
rtk deno task --config backend/deno.json test
rtk pnpm --dir frontend run build
rtk pnpm --dir frontend test
rtk deno task --config backend/deno.json check
rtk deno task --config backend/deno.json lint
rtk deno task --config backend/deno.json fmt:check
```

As provas de CLI usam substituições determinísticas para portais e email, sem
contatar esses serviços. A aplicação em produção continua usando as integrações
reais. Os testes de navegador incluem login, filtros, notas, buscas, fila,
responsividade e navegação por teclado.

Alterações de schema seguem novas migrations em `backend/supabase/migrations/`.
O histórico aplicado não deve ser reescrito.

No Linux com systemd, após configurar `backend/.env`, execute
`bash backend/scripts/install-systemd.sh`. O worker inicia no boot e reinicia
se terminar; o validador mantém o timer existente às 00h, 08h e 16h.
Para implantar ou operar os serviços, consulte o [guia de operação](docs/property-interface.md) e
[backend/scripts/SYSTEMD-SETUP.md](backend/scripts/SYSTEMD-SETUP.md).
