# Find My: operação da interface de imóveis

A interface React usa a sessão de uma conta do Supabase Auth. O coletor Deno continua no host atual; requisições do navegador ficam na fila até o worker local executá-las. Nenhum servidor de scraping é executado no frontend.

## Desenvolvimento e provas locais

Requer Deno, Node/pnpm, Docker e Supabase CLI. Os comandos abaixo partem da raiz; comandos Supabase usam `--workdir backend`. A interface de desenvolvimento usa 5173 e o Playwright usa 5174, ambas autorizadas no Auth local. Os testes recusam URLs remotas. Eles truncam **somente o banco Supabase local** configurado em `backend/supabase/config.toml`; use esse projeto exclusivamente para desenvolvimento.

```sh
rtk supabase start --workdir backend
rtk pnpm --dir frontend install --frozen-lockfile
rtk pnpm --dir frontend exec playwright install chromium
rtk deno task --config backend/deno.json test
rtk pnpm --dir frontend run build
rtk pnpm --dir frontend exec playwright test
rtk deno task --config backend/deno.json lint
```

Os testes incluem callbacks reais do Auth local e processos CLI com `--preload` que substitui HTTP dos portais e Resend por respostas determinísticas. Esses processos usam um diretório temporário sem `backend/.env` de produção.

Execute as provas Deno e Playwright **sequencialmente**: compartilham os mesmos dados locais. Não carregue `backend/.env` de produção nas provas. `supabase start` aplica a migração em um banco novo; para um banco local já iniciado, recrie somente esse ambiente descartável com `rtk supabase db reset --local --no-seed --workdir backend`.

Para desenvolvimento manual, copie `frontend/.env.example` para `frontend/.env.local` e preencha a URL/chave pública do projeto de desenvolvimento. `pnpm --dir frontend run dev` abre a interface em localhost. Ela não contém credenciais de worker. Crie uma conta em **Authentication → Users** no Supabase Studio local.

## Contas do Supabase

No projeto hospedado, desative **Allow new users to sign up** e **Allow anonymous sign-ins** nas configurações de Authentication. Em uma instância local já em execução, use `rtk supabase stop --workdir backend` e `rtk supabase start --workdir backend` para carregar as opções de Auth do `config.toml`. [Configuração de Auth](https://supabase.com/docs/guides/auth/general-configuration)

Para conceder acesso, abra **Authentication → Users → Add user** no Dashboard do Supabase. Cada conta existente pode entrar com link por email ou com email e senha. [Gerenciamento de usuários](https://supabase.com/docs/guides/auth/users)

Em um projeto que já usa a baseline, ajuste as opções de Authentication antes de aplicar a migração `authenticated_app_access` e publicar o frontend atualizado. A migração preserva as contas e os dados da aplicação.

## Instalação em um banco novo

Esta baseline exige um banco de aplicação vazio. Ela substitui o histórico antigo; não é uma migração incremental de produção. O reset remoto e a implantação são operações separadas. Não execute `db reset --linked` como parte do desenvolvimento.

1. Pare o worker antigo e os timers antes de trocar o banco/schema.
2. Em um projeto novo ou previamente limpo pelo administrador, aplique a baseline em `backend/supabase/migrations/` com a CLI. Confira o projeto alvo antes de qualquer comando remoto.
3. Configure `SUPABASE_SECRET_KEY` exclusivamente no ambiente do worker, junto da URL do novo projeto. Nunca coloque essa credencial em `VITE_*`.
4. No ambiente local descartável, reinstale com `rtk supabase db reset --local --no-seed --workdir backend`. Esse comando apaga os dados locais e aplica a baseline.
5. Aplique as configurações descritas em [Contas do Supabase](#contas-do-supabase) e crie as contas no Dashboard.
6. Confira grants e RLS para as seis tabelas públicas e a view `listing_comparisons`; rode os advisors do Supabase. Os RPCs de worker só têm EXECUTE para `service_role`; o enqueue confere a identidade dentro do banco, com search path fixo. Não habilite acesso anônimo para resolver erros.
7. Configure URL do site e redirect allowlist do Auth para `https://SEU-DOMINIO/login` (e localhost apenas no projeto de desenvolvimento).
   Os dois métodos de login restauram o caminho privado solicitado.
   Para ativar a opção de senha em uma conta existente, defina a senha no mesmo usuário do Supabase Auth em um ambiente administrativo confiável. [API administrativa para definir a senha](https://supabase.com/docs/reference/javascript/auth-admin-updateuserbyid)
8. Defina **somente** `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY` no build estático. Rode `pnpm --dir frontend install --frozen-lockfile` e `pnpm --dir frontend run build`. Publique `frontend/dist`; `_redirects` e `vercel.json` fornecem exemplos de fallback SPA. Abrir diretamente `/imoveis`, `/buscas` ou `/execucoes` deve retornar o shell com HTTP 200.
9. Instale o worker e o timer de validação conforme [o guia Linux](../backend/scripts/SYSTEMD-SETUP.md) no host onde os portais funcionam. `deno task --config backend/deno.json run` e `deno task --config backend/deno.json validate` continuam disponíveis; todos usam o mesmo lease. O antigo timer de coleta deve ficar desabilitado, pois o worker agenda as coletas.

## Worker persistente

`deno task --config backend/deno.json worker` não recebe flags. Ele lê `backend/.env`, publica heartbeat a cada 30 segundos e procura solicitações ao iniciar e 30 segundos após cada ciclo. Durante a execução, renova o lease a cada 30 segundos. Após 120 segundos sem renovação, o próximo processo interrompe o run antigo; commits com o token antigo são recusados. Solicitações interrompidas não são reexecutadas automaticamente.

### Coleta agendada no worker

Em **Buscas salvas**, edite a busca e use **Agendamento** para escolher os horários diários no fuso de Brasília. O padrão de imóveis é **06:00, 14:00 e 22:00**. A opção **Somente manual** deixa a busca ativa para coletas sob demanda. O worker usa o relógio do banco.

Em cada ciclo, o worker coloca na fila as buscas habilitadas com coleta devida. Buscas do mesmo tipo e horário podem compartilhar uma execução. Para rodar uma única busca manualmente, abra **Buscas salvas → Imóveis** e clique em **Coletar agora** na busca ativa desejada. `claim_crawl_job` assume as solicitações da fila e registra os resultados em **Execuções**. O frontend pode ficar fechado.

O agendamento começa após aplicar a migração e reiniciar `deno task --config backend/deno.json worker`. Ao voltar de um período offline, o worker recupera o horário pendente mais recente de cada busca, inclusive se caiu no dia anterior. O registro da execução evita repetir uma busca no mesmo horário após reinícios ou com múltiplos workers. Uma fila ocupada adia a nova solicitação até haver espaço. Alterações de horário valem para futuras coletas.

O worker precisa estar em execução e o computador acordado para iniciar coletas. Ele verifica o agendamento ao iniciar e 30 segundos após terminar cada ciclo. Pedidos manuais e horários agendados podem esperar até 30 segundos pela próxima consulta, além do tempo de uma coleta em andamento. Não mantenha os antigos timers de coleta do sistema ativos junto desse agendamento, pois eles criam execuções independentes. A validação continua sendo um comando/timer separado.

Para manter somente a fila manual ou continuar usando timers externos, defina `WORKER_SCHEDULE_ENABLED=false` no `backend/.env` e reinicie o worker. O padrão é agendamento habilitado.

No Linux com systemd, execute `bash backend/scripts/install-systemd.sh` como o usuário do worker. O instalador preenche os caminhos e instala um **serviço de sistema**, executado com esse usuário, que inicia no boot sem login e reinicia quando o processo termina. Também mantém o timer de validação e desabilita o antigo timer de coleta. Consulte [a configuração completa](../backend/scripts/SYSTEMD-SETUP.md). Em hosts sem systemd, use o supervisor já escolhido para executar `backend/scripts/run-house-worker.sh`.

Saídas: 0 para execução concluída, 1 para parcial/falha, 2 para coletor ocupado. Resumos incluem o UUID da execução. O daemon permanece ativo entre execuções. Credenciais e detalhes arbitrários de exceções não entram nos diagnósticos persistidos.

## Smoke test de go-live

- Faça login com duas contas criadas no Dashboard. Abra a mesma listagem nas duas sessões e confirme que uma nota ou favorito salvo em uma conta aparece somente nela.
- Abra uma rota privada sem sessão e confirme o redirecionamento para login. Consulte o Data API sem sessão e confirme a recusa de acesso.
- Edite uma busca, solicite uma coleta e feche o navegador. Verifique queued/running e o resultado em Execuções após reabrir.
- Confirme no host que ambos os portais são acessíveis. Um 403 aparece como falha da fonte; não exclui histórico. Acesso em nuvem não foi presumido nem testado.
- Confira os novos anúncios e o resultado separado do email. Preencha **Email para novidades** em **Buscas salvas** para receber os novos imóveis que correspondem a cada busca. Separe os endereços por vírgula. Buscas com o campo vazio continuam coletando imóveis. O worker combina os resultados das buscas com o mesmo endereço em um email por coleta. Uma falha de envio fica registrada e o worker ainda tenta entregar os emails dos outros destinatários.
- Abra caminhos profundos no domínio estático e confira login/redirects reais.

## Retenção e rollback operacional

Não há purge nem exclusão física de anúncios pela interface. 404/410 ou remoção explícita confirmam indisponibilidade; 403, timeout e erro de parser deixam a última disponibilidade confirmada intacta e registram verificação desconhecida. Sumir de uma busca não comprova remoção.

Para suspender a nova experiência, pare o worker e despublique/desabilite a interface estática. Preserve tabelas, policies privadas, notas e histórico. Não reintroduza as policies públicas antigas. Para voltar ao coletor antigo, faça primeiro um ajuste revisado para credencial de servidor e não execute duas versões concorrentes; o coletor antigo ignora o lease e o histórico novo.

Comparações são de **preços pedidos dos anúncios coletados**, nunca avaliações do mercado ou preços de transação. Exigem cinco outros anúncios ativos com mesmo bairro/quartos e preço/área válidos. A amostra reflete o que suas buscas coletaram.

## Dependências e limites

Versões diretas estão fixadas e os lockfiles são versionados. A auditoria npm inicial reportou um advisory transitivo de ReDoS em picomatch (ferramentas de desenvolvimento Vite), sem versão corrigida disponível no registry consultado. Não aceite padrões glob de usuários no servidor de desenvolvimento e mantenha-o vinculado a localhost; reavalie o advisory ao atualizar as dependências. A implantação é estática e não executa o scanner glob do Vite.
