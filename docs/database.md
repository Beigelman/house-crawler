# Banco de dados

A baseline em `backend/supabase/migrations/` instala um banco novo. Ela substitui o histórico legado e não pode ser aplicada por cima do schema antigo. Nenhum reset remoto faz parte deste refactor.

## Tabelas

| Tabela | Responsabilidade |
| --- | --- |
| `public.listings` | Anúncios dos portais, com UUID interno, URL única, identificador opcional da fonte e últimos atributos conhecidos |
| `public.listing_price_history` | Primeiro preço e mudanças reais, ligados ao anúncio e ao job |
| `public.listing_marks` | Status e nota privados por usuário e anúncio |
| `public.saved_searches` | Critérios tipados, limites em centavos, fontes, habilitação, horários diários e lista de emails para novidades |
| `public.crawl_jobs` | Fila e execução em um registro: origem, chave idempotente, snapshot, estados e email |
| `public.crawl_source_runs` | Resultado, quantidade e diagnóstico de cada fonte/busca em um job |
| `private.worker_state` | Heartbeat, job atual, token de fencing e validade do lease |
| `public.flight_searches` | Buscas compartilhadas com trechos ordenados em JSON, data inicial, fuso, revisão dos critérios e horários diários |
| `public.flight_source_runs` | Uma linha por job, busca, fonte e escopo. Zero identifica o bilhete completo e 1–4 identificam trechos avulsos |
| `public.flight_price_observations` | Menor preço em centavos de BRL por serviço em cada coleta, inclusive quando o valor se repete, com os segmentos e horários observados |

O worker usa `poll_search_schedules` quando os dois agendamentos estão ativos.
A função ordena os horários devidos de imóveis e voos e usa `search_ids` e
`scheduled_at` para detectar repetições por busca. `schedule_times` guarda os
horários no fuso de Brasília e aceita uma lista vazia para buscas manuais.
O worker também usa `poll_flight_schedule` para registrar a disponibilidade de
voos quando roda os agendamentos separadamente,
`reserve_flight_request` para contabilizar tentativas no mês UTC e
`save_flight_result` para gravar o resultado e suas cotações na mesma transação.
O lease e o snapshot protegem as gravações. Usuários autenticados podem consultar
`flight_status`, solicitar uma busca com `enqueue_flight` e editar as buscas.
O banco mantém as observações das versões anteriores sem expiração automática.

Um anúncio representa uma publicação, não um imóvel físico deduplicado entre portais. `(source, source_listing_id)` é único quando há identificador confiável; a URL canônica também é única. Relacionamentos usam o UUID interno. A aplicação conserva URLs nas rotas de detalhe para permitir links diretos.

Não existem colunas legadas `titulo`/`valor`, flags de importação nem tabela de correspondências persistidas. Preços usam centavos inteiros; valores desconhecidos permanecem nulos. `first_seen_at`, `last_seen_at`, `last_checked_at` e `removed_at` têm significados separados.

`shared/search.ts` converte critérios tipados para os objetos de formulário/providers e snapshots imutáveis para a execução. No banco, amenities `true` são exigências e `null` significa sem exigência; a UI mantém seus checkboxes atuais. Faixas e arrays têm constraints no banco.

## Consultas e transações

`listing_comparisons` é uma view com `security_invoker=true`: usa RLS das tabelas e calcula pares ativos do mesmo bairro/quartos, excluindo o próprio anúncio. São necessários cinco pares com preço/área válidos. Mediana, diferença percentual e horário da consulta não são persistidos.

| RPC | Responsabilidade |
| --- | --- |
| `enqueue_crawl` | Persiste um job manual com replay e limite de 60 segundos por usuário e uma tarefa ativa na fila |
| `enqueue_scheduled_crawl` | Persiste uma tarefa por horário de Brasília, sem repetir slots concluídos |
| `seed_saved_search` | Configuração inicial padrão quando não há buscas |
| `claim_crawl_job` | Claim exclusivo e snapshot dos critérios; interrompe tarefa com lease expirado |
| `renew_worker_lease` | Renova somente o token/job atual |
| `save_listing_batch` | Atualiza observações e anexa mudanças de preço na mesma transação |
| `record_crawl_source` | Registra o resultado da fonte com lease válido |
| `finish_crawl_job` | Finaliza o job, resultado de email e diagnóstico geral sanitizado, liberando o lease |
| `record_worker_heartbeat` | Atualiza a saúde com relógio do banco |
| `worker_health` | Retorna o heartbeat para usuários autenticados |

O lease é renovado a cada 30 segundos e expira após 120 segundos. Claim, enqueue manual e agendado são serializados no banco. Uma CLI direta não ultrapassa um job já enfileirado. Todos os caminhos de escrita do worker validam o fencing token. Falhas gerais ficam em `crawl_jobs.error_category`; resultados por fonte aceitam apenas portais reais. Um job corresponde a uma tentativa; não há retentativa automática.

Ausência numa busca não confirma remoção. 403, timeout e falha de parser preservam a disponibilidade confirmada. Remoção mantém notas e preços. Preço desconhecido preserva o último preço e seu timestamp. Verificar apenas a disponibilidade também preserva o timestamp da observação de preço. Atributos desconhecidos não apagam valores conhecidos. Mudanças reais de preço dentro do mesmo job também são mantidas; observações repetidas sem mudança não criam linhas.

## Acesso e desenvolvimento

As tabelas públicas usam RLS. Cada conta autenticada pode consultar anúncios, voos, histórico e execuções, criar e editar as buscas compartilhadas e solicitar coletas. As buscas de imóveis incluem os emails de notificação. Status e notas são restritos ao usuário que os gravou. O worker usa credencial de servidor para as operações da fila e a gravação de dados coletados.

```sh
rtk supabase db reset --local --no-seed --workdir backend
rtk supabase gen types --lang typescript --local --workdir backend > shared/database.types.ts
```

O reset acima é apenas para o ambiente local descartável. Tipos são gerados do schema local. Mudanças futuras usam novas migrations, sem reescrever uma baseline já implantada.
