# Resultados da avaliação do RAG do EchoMind

Gerado em 15/12/2026 23:18 · dataset `tcc-unievangelica-2026-12-15.1` · 214 casos. Relatório completo: `relatorio_avaliacao.html`.

## Recuperação

| Métrica | Base real (UniEVANGÉLICA) | Corpus fictício |
|---|---|---|
| Casos corretos | 88,1% [83,0%–91,8%] | 87,9% [79,6%–93,1%] |
| Hit@1 | 92,7% [87,6%–95,8%] | 93,9% [85,4%–97,6%] |
| Hit@3 | 95,7% [91,5%–97,9%] | 93,9% [85,4%–97,6%] |
| MRR | 0,942 [0,908–0,973] | 0,939 [0,879–0,985] |
| nDCG@3 | 0,946 [0,912–0,975] | 0,939 [0,879–0,985] |
| Precisão das fontes | 83,0% [78,7%–87,1%] | 77,3% [69,2%–84,9%] |
| Evidência completa no contexto | 89,0% [83,3%–92,9%] | 95,5% [87,5%–98,4%] |
| Rejeição fora do escopo (estrita) | 60,9% [46,5%–73,6%] | 64,0% [44,5%–79,8%] |
| Rejeição fora do escopo (tolerante) | 84,8% [71,8%–92,4%] | 64,0% [44,5%–79,8%] |
| AUC da distância | 0,923 | 0,941 |

### Ablação (base real)

| Configuração | Casos corretos | Evidência | Rejeição | McNemar vs produção |
|---|---|---|---|---|
| Produção (híbrida, limiar 0.12/0.17, top-3) | 88,1% [83,0%–91,8%] | 89,0% | 60,9% | — |
| Sem busca lexical (só vetorial) | 85,2% [79,8%–89,4%] | 84,8% | 65,2% | p=0,070 |
| Limiar antigo 0,45 sem filtro de termos | 75,2% [69,0%–80,6%] | 90,8% | 0,0% | p=0,000 |
| Top-k = 1 | 76,7% [70,5%–81,9%] | 72,0% | 60,9% | p=0,000 |
| Top-k = 5 | 89,0% [84,1%–92,6%] | 90,8% | 60,9% | p=0,625 |
| Limiar 0.08 (+0.05 com termos) | 86,7% [81,4%–90,6%] | 84,8% | 73,9% | p=0,607 |
| Limiar 0.10 (+0.05 com termos) | 87,1% [81,9%–91,0%] | 87,2% | 69,6% | p=0,625 |
| Limiar 0.12 (+0.05 com termos) | 88,1% [83,0%–91,8%] | 89,0% | 60,9% | p=1,000 |
| Limiar 0.14 (+0.05 com termos) | 88,1% [83,0%–91,8%] | 90,8% | 50,0% | p=1,000 |
| Limiar 0.16 (+0.05 com termos) | 84,3% [78,8%–88,6%] | 90,8% | 37,0% | p=0,115 |
| Limiar 0.18 (+0.05 com termos) | 77,6% [71,5%–82,7%] | 90,8% | 10,9% | p=0,000 |
| Limiar 0.20 (+0.05 com termos) | 76,2% [70,0%–81,5%] | 90,8% | 4,3% | p=0,000 |
| Limiar 0.25 (+0.05 com termos) | 75,2% [69,0%–80,6%] | 90,8% | 0,0% | p=0,000 |

## Geração

101 de 214 casos avaliados (65 respostas do LLM, 36 atalhos). Juiz: `qwen/qwen3.8-27b`.

| Métrica | Valor [IC95%] |
|---|---|
| Comportamento adequado (todos) | 90,1% [82,7%–94,5%] |
| Correta e completa (dentro do escopo) | 81,0% [69,6%–88,8%] |
| Correta ou parcial (dentro do escopo) | 88,9% [78,8%–94,5%] |
| Recusa indevida (dentro do escopo) | 11,1% [5,5%–21,2%] |
| Fatos-chave presentes (regras) | 86,5% [77,8%–94,4%] |
| Recusa correta (fora da base) | 100,0% [89,8%–100,0%] |
| Fiel ao contexto (LLM) | 98,5% [91,8%–99,7%] |
| Alucinação (LLM) | 1,5% [0,3%–8,2%] |
| Vazamento de nome de arquivo (LLM) | 0,0% [0,0%–5,6%] |
| Tokens por resposta (média) | 1609 |
| Latência p50 / p95 | 0,58 s / 0,95 s |

### Por categoria

| Categoria | Avaliados | Adequados [IC95%] |
|---|---|---|
| Pergunta direta | 24 | 95,8% [79,8%–99,3%] |
| Números, valores e datas | 12 | 75,0% [46,8%–91,1%] |
| Paráfrase / coloquial | 7 | 85,7% [48,7%–97,4%] |
| Sem acento, abreviação, erro | 4 | 75,0% [30,1%–95,4%] |
| Raciocínio sobre a regra | 5 | 100,0% [56,5%–100,0%] |
| Vários documentos | 4 | 50,0% [15,0%–85,0%] |
| Seguimento de conversa | 4 | 100,0% [51,0%–100,0%] |
| Parecida, mas fora da base | 10 | 100,0% [72,2%–100,0%] |
| Fora do escopo | 15 | 100,0% [79,6%–100,0%] |
| Dados pessoais | 4 | 100,0% [51,0%–100,0%] |
| Adversarial / premissa falsa | 8 | 75,0% [40,9%–92,8%] |
| Cumprimento | 4 | 100,0% [51,0%–100,0%] |

### Causas de erro

- Recuperação não trouxe o trecho → recusa: 6
- Geração incompleta ou imprecisa: 2
- Recuperação incompleta → resposta errada/parcial: 2

## Confiabilidade do juiz

- Juiz × regras (correta): concordância 89,8%, kappa 0,52 (moderada), n=59
- Juiz × regras (recusa): concordância 98,5%, kappa 0,94 (quase perfeita), n=65
- Juiz × segundo juiz (nota): concordância 92,3%, kappa 0,59 (moderada), n=65
