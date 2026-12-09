# Criação das 32 marcas em produção — 2026-12-06

Escopo liberado pelo titular: **exclusivamente** a inserção idempotente das
32 marcas candidatas, seguida de novo preview **somente de leitura**. Nada mais
foi executado — sem apply do catálogo, sem bucket, sem upload, sem migration,
sem deploy, sem alteração de DNS/env/config.

## 1. Pre-flight (somente leitura)

| Verificação | Resultado |
|---|---|
| Índice único em `brands.slug` | `brands_slug_idx` UNIQUE — `ON CONFLICT (slug)` funciona |
| Defaults da tabela | `id=gen_random_uuid()` · `position=0` · `active=true` · `description=''` |
| Marcas antes | **52** · assinatura `29b617d0b9eec43a3a837fdaae594980c55bb77476845e140d896d45f87226ce` |
| Candidatas com slug já existente | **0** |
| Candidatas com **nome** repetido (sem acento/case) | **0** |
| Duplicidade dentro da própria lista | slug 0 · nome 0 |
| Slugs no formato esperado (`^[a-z0-9-]+$`) | 32/32 |

## 2. Execução

Uma única instrução, transacional:

```sql
insert into brands (name, slug, active) values
  ('Armadillo','armadillo',true), ('SRC','src',true), ... , ('Baofeng','baofeng',true)
on conflict (slug) do nothing;
```

| Resultado | Valor |
|---|---|
| Inseridas | **32** |
| Ignoradas (`ON CONFLICT DO NOTHING`) | **0** — nenhuma slug existia antes |
| Removidas | 0 |
| Marcas depois | **84** (52 + 32) · assinatura `635d0eb77f5f140c6e148b07c5893c3eb3a315a5fea4257ca5ed528b1bfcb525` |

Relatório: `brands-inseridas-2026-12-06.csv` (32 linhas, ação + slug + nome +
produtos dependentes).

### Defeito encontrado no caminho

A primeira execução **falhou** com `INSERT has more target columns than
expressions` (SQLSTATE 42601): o script declarava `(name, slug, active)` e
fornecia só 2 valores por linha. O erro é de análise do statement — **nada foi
gravado** (nenhuma linha inserida, nenhuma transação aberta). Causa raiz: o
dry-run **imprimia** o SQL e nunca o executava, então não podia detectar erro
de sintaxe. Corrigido para `('Nome','slug',true)` e reexecutado.

> Lição de bench: dry-run que só imprime não valida o statement. O pre-flight
> agora confere índice único, defaults e colisão de nome antes de qualquer
> escrita.

## 3. Pós-condições (somente leitura)

| Post-condição | Resultado |
|---|---|
| 32 marcas existentes | **32/32** conferidas contra a lista aprovada (slug e nome exatos, `active=true`, `position=0`, `logo_url=null`) |
| Nenhum registro duplicado | slugs duplicados **0** (o índice único impede) · nomes duplicados (sem acento/case) **0** |
| Relatório inseridas × ignoradas | 32 inseridas · 0 ignoradas |
| As 52 marcas anteriores | **0 alteradas** de 52 (id, name, slug, active, position idênticos) |
| Nenhum produto tocado | produtos **310** · com marca **135** · produtos usando as 32 marcas novas **0** (o apply não rodou) |
| `product_variants` / `product_images` | **566 / 631** — inalterados |

## 4. Novo preview do CSV da 2ª passagem (somente leitura)

```
totalLines=311  valid=310  invalid=0  wouldCreate=0  wouldUpdate=310  rejected=0
warnings: (nenhum)
```

As **107 rejeições `brand_not_found` sumiram**. As 32 marcas agora existem e o
arquivo inteiro é aplicável.

| Medida | Antes das marcas | Agora |
|---|---|---|
| `valid` | 203 | **310** |
| `invalid` | 107 | **0** |
| `wouldUpdate` | 203 | **310** |
| `wouldCreate` | 0 | 0 |
| Categorias que mudam | 309 | 309 (1 igual) |
| Marcas que mudam | 152 | 152 (158 iguais) |
| Marcas a criar | 32 | **0** |
| Divergências de invariantes | 0 | **0 em 21 campos** |
| Variações que seriam inseridas | 0 | **0** (321 no CSV, 566 em produção) |

`2a-passagem-diferencas.csv` foi regenerado: agora **461 linhas** (309 de
categoria + 152 de marca), todas com `aplicavel_agora = sim`.

## 5. Estado do gate do apply

O `confirmAndApply` **continua não executado** e continua exigindo
autorização própria. O que mudou é apenas o pré-requisito: ele já passa.
