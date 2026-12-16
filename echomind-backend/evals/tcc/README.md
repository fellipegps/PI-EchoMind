# Avaliação completa do assistente (RAG)

Esta pasta guarda a avaliação de ponta a ponta do chat do EchoMind: recuperação
das fontes **e** qualidade da resposta gerada, com intervalos de confiança.

| Arquivo | Conteúdo |
|---|---|
| `dataset_unievangelica.json` | 214 perguntas em 12 categorias, com comportamento esperado, fontes aceitas, trechos de evidência, resposta de referência e fatos-chave |
| `retrieval_corpus/unievangelica/` | Cópia dos 10 documentos reais da base usados no teste (o banco de produção não é lido) |
| `resultados/recuperacao_*.json` | Métricas por caso da recuperação e das ablações (base real e corpus fictício de controle) |
| `resultados/geracao_respostas.jsonl` | Respostas reais do `RAGEngine` (cache: rodar de novo continua de onde parou) |
| `resultados/juiz_*.jsonl` | Notas dos juízes LLM |
| `relatorio/relatorio_avaliacao.html` | Relatório para apresentar: resumo, metodologia, gráficos, ablação, análise de erros, apêndice |
| `relatorio/RESULTADOS.md` | As tabelas principais em Markdown |
| `relatorio/revisao_humana.csv` | 30 respostas estratificadas para validar o juiz com uma pessoa |

## Como rodar

Na pasta `echomind-backend`, com o ambiente virtual ativo:

```bash
# 1. PostgreSQL local e descartável (liga a busca lexical, como em produção)
docker run -d --name echomind-eval-pg -e POSTGRES_HOST_AUTH_METHOD=trust \
  -e POSTGRES_DB=echomind_eval -p 127.0.0.1:55432:5432 pgvector/pgvector:0.8.6-pg17
DB=postgresql://postgres@127.0.0.1:55432/echomind_eval

# 2. Recuperação + ablações (não chama LLM, ~2 min)
python scripts/eval_tcc.py retrieval --database-url $DB

# 3. Respostas reais com o modelo de produção (usa a GROQ_API_KEY do .env)
python scripts/eval_tcc.py generate --database-url $DB --max-llm-calls 60

# 4. Juízes LLM (outros modelos, cota separada)
python scripts/eval_tcc.py judge
python scripts/eval_tcc.py judge --judge-model openai/gpt-oss-20b

# 5. Relatório
python scripts/eval_tcc.py report
```

No PowerShell, troque `$DB` pela URL completa. Do `.env` o script lê só as
variáveis da Groq e do RAG (`ENV_WHITELIST` em `scripts/eval_tcc.py`); ele
recusa qualquer banco que não seja local.

**Cota da Groq.** O plano gratuito permite 100 requisições por dia por modelo
(e 8.000 tokens por minuto), compartilhadas com o chat em produção. Por isso
`generate` tem um teto (`--max-llm-calls`) e processa as perguntas numa ordem
estratificada por categoria: qualquer parada deixa uma amostra equilibrada.
Perguntas que o runtime responde sem LLM (cumprimentos e recusa sem fonte) são
sempre avaliadas, sem custo. Não rode `generate` logo antes de uma demonstração.

**Revisão humana (opcional).** Preencha a coluna `humano_correcao (0/1/2)` de
`relatorio/revisao_humana.csv` e rode
`python scripts/eval_tcc.py report --human-review evals/tcc/relatorio/revisao_humana.csv`;
o relatório passa a mostrar o kappa entre o juiz e a pessoa.

## Testes

```bash
python -m pytest tests/quick/test_eval_tcc.py
```
