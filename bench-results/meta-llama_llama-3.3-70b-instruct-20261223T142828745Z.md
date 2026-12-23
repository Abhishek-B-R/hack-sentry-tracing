Model: `meta-llama/llama-3.3-70b-instruct` via openrouter. 240 guests, seed 2027, 2026-12-23T14:28:28.745Z.

### Per turn

| task | run | turn | agent | ok | model calls | tool calls | tool errors | latency | tool time | tokens in | tokens out | cost | stop |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| sangeet-headcount | 1 | 1 | shaadi-desk-v1 | NO | 2 | 1 | 0 | 3.89 s | 65 ms | 16,378 | 87 | n/a | final_answer |
| sangeet-headcount | 1 | 1 | shaadi-desk-v2 | yes | 2 | 1 | 0 | 1.81 s | 0.2 ms | 3,325 | 65 | n/a | final_answer |
| venue-check | 1 | 1 | shaadi-desk-v1 | NO | 3 | 2 | 1 | 5.18 s | 46 ms | 48,851 | 117 | n/a | final_answer |
| venue-check | 1 | 1 | shaadi-desk-v2 | yes | 2 | 2 | 0 | 2.58 s | 0.9 ms | 3,384 | 96 | n/a | final_answer |
| ledger-totals | 1 | 1 | shaadi-desk-v1 | NO | 1 | 0 | 0 | 870 ms | 0.0 ms | 1,386 | 19 | n/a | final_answer |
| ledger-totals | 1 | 1 | shaadi-desk-v2 | yes | 3 | 2 | 1 | 3.31 s | 1.3 ms | 5,189 | 58 | n/a | final_answer |
| catering-cost | 1 | 1 | shaadi-desk-v1 | yes | 4 | 3 | 0 | 8.57 s | 105 ms | 146,605 | 95 | n/a | final_answer |
| catering-cost | 1 | 1 | shaadi-desk-v2 | yes | 4 | 3 | 0 | 4.23 s | 1.0 ms | 6,837 | 124 | n/a | final_answer |
| duplicates | 1 | 1 | shaadi-desk-v1 | NO | 2 | 1 | 1 | 1.35 s | 0.0 ms | 2,604 | 24 | n/a | final_answer |
| duplicates | 1 | 1 | shaadi-desk-v2 | yes | 2 | 1 | 0 | 1.93 s | 0.2 ms | 3,796 | 18 | n/a | final_answer |
| hotel-rooms | 1 | 1 | shaadi-desk-v1 | NO | 3 | 2 | 1 | 3.39 s | 55 ms | 9,741 | 83 | n/a | final_answer |
| hotel-rooms | 1 | 2 | shaadi-desk-v1 | NO | 2 | 1 | 0 | 1.89 s | 0.0 ms | 14,418 | 41 | n/a | final_answer |
| hotel-rooms | 1 | 3 | shaadi-desk-v1 | NO | 2 | 1 | 0 | 1.82 s | 0.1 ms | 14,604 | 48 | n/a | final_answer |
| hotel-rooms | 1 | 1 | shaadi-desk-v2 | yes | 2 | 1 | 0 | 4.38 s | 0.0 ms | 3,270 | 43 | n/a | final_answer |
| hotel-rooms | 1 | 2 | shaadi-desk-v2 | NO | 2 | 1 | 0 | 3.58 s | 0.1 ms | 3,729 | 47 | n/a | final_answer |
| hotel-rooms | 1 | 3 | shaadi-desk-v2 | NO | 2 | 1 | 0 | 2.93 s | 0.0 ms | 3,921 | 43 | n/a | final_answer |
| cheapest-caterer | 1 | 1 | shaadi-desk-v1 | NO | 5 | 6 | 0 | 14.72 s | 106 ms | 177,422 | 173 | n/a | final_answer |
| cheapest-caterer | 1 | 1 | shaadi-desk-v2 | NO | 3 | 5 | 0 | 2.04 s | 0.3 ms | 5,030 | 168 | n/a | final_answer |
| budget-check | 1 | 1 | shaadi-desk-v1 | NO | 2 | 1 | 0 | 4.88 s | 0.7 ms | 2,806 | 96 | n/a | final_answer |
| budget-check | 1 | 1 | shaadi-desk-v2 | yes | 3 | 2 | 0 | 2.13 s | 0.7 ms | 4,952 | 67 | n/a | final_answer |
| sangeet-headcount | 2 | 1 | shaadi-desk-v1 | NO | 2 | 1 | 0 | 3.15 s | 46 ms | 16,378 | 79 | n/a | final_answer |
| sangeet-headcount | 2 | 1 | shaadi-desk-v2 | yes | 2 | 1 | 0 | 1.74 s | 0.0 ms | 3,325 | 65 | n/a | final_answer |
| venue-check | 2 | 1 | shaadi-desk-v1 | NO | 2 | 3 | 1 | 4.74 s | 50 ms | 22,083 | 103 | n/a | final_answer |
| venue-check | 2 | 1 | shaadi-desk-v2 | yes | 2 | 2 | 0 | 3.51 s | 0.6 ms | 3,384 | 96 | n/a | final_answer |
| ledger-totals | 2 | 1 | shaadi-desk-v1 | NO | 2 | 1 | 0 | 3.46 s | 0.1 ms | 2,808 | 58 | n/a | final_answer |
| ledger-totals | 2 | 1 | shaadi-desk-v2 | yes | 2 | 1 | 0 | 3.06 s | 0.2 ms | 3,620 | 59 | n/a | final_answer |
| catering-cost | 2 | 1 | shaadi-desk-v1 | NO | 3 | 2 | 0 | 6.06 s | 51 ms | 48,590 | 112 | n/a | final_answer |
| catering-cost | 2 | 1 | shaadi-desk-v2 | yes | 4 | 3 | 0 | 2.91 s | 0.1 ms | 6,833 | 133 | n/a | final_answer |
| duplicates | 2 | 1 | shaadi-desk-v1 | NO | 2 | 1 | 1 | 1.31 s | 0.1 ms | 2,604 | 24 | n/a | final_answer |
| duplicates | 2 | 1 | shaadi-desk-v2 | yes | 3 | 2 | 1 | 4.12 s | 0.2 ms | 5,365 | 201 | n/a | final_answer |
| hotel-rooms | 2 | 1 | shaadi-desk-v1 | NO | 2 | 1 | 0 | 5.33 s | 44 ms | 8,449 | 43 | n/a | final_answer |
| hotel-rooms | 2 | 2 | shaadi-desk-v1 | NO | 2 | 1 | 0 | 2.05 s | 0.0 ms | 14,327 | 33 | n/a | final_answer |
| hotel-rooms | 2 | 3 | shaadi-desk-v1 | NO | 2 | 1 | 0 | 2.05 s | 0.0 ms | 14,500 | 43 | n/a | final_answer |
| hotel-rooms | 2 | 1 | shaadi-desk-v2 | yes | 2 | 1 | 0 | 2.58 s | 0.1 ms | 3,551 | 43 | n/a | final_answer |
| hotel-rooms | 2 | 2 | shaadi-desk-v2 | yes | 3 | 2 | 0 | 3.83 s | 0.1 ms | 5,649 | 53 | n/a | final_answer |
| hotel-rooms | 2 | 3 | shaadi-desk-v2 | yes | 2 | 1 | 0 | 2.62 s | 0.0 ms | 3,975 | 42 | n/a | final_answer |
| cheapest-caterer | 2 | 1 | shaadi-desk-v1 | NO | 6 | 5 | 0 | 10.47 s | 52 ms | 105,970 | 175 | n/a | final_answer |
| cheapest-caterer | 2 | 1 | shaadi-desk-v2 | yes | 6 | 5 | 0 | 4.13 s | 0.5 ms | 10,477 | 189 | n/a | final_answer |
| budget-check | 2 | 1 | shaadi-desk-v1 | NO | 5 | 4 | 1 | 7.96 s | 0.1 ms | 7,526 | 193 | n/a | final_answer |
| budget-check | 2 | 1 | shaadi-desk-v2 | yes | 3 | 2 | 0 | 2.19 s | 0.2 ms | 4,952 | 67 | n/a | final_answer |
| sangeet-headcount | 3 | 1 | shaadi-desk-v1 | NO | 2 | 1 | 0 | 2.46 s | 45 ms | 16,378 | 79 | n/a | final_answer |
| sangeet-headcount | 3 | 1 | shaadi-desk-v2 | yes | 2 | 1 | 0 | 2.60 s | 0.1 ms | 3,603 | 67 | n/a | final_answer |
| venue-check | 3 | 1 | shaadi-desk-v1 | NO | 1 | 0 | 0 | 905 ms | 0.0 ms | 1,395 | 25 | n/a | final_answer |
| venue-check | 3 | 1 | shaadi-desk-v2 | yes | 2 | 2 | 0 | 2.37 s | 0.4 ms | 3,384 | 91 | n/a | final_answer |
| ledger-totals | 3 | 1 | shaadi-desk-v1 | NO | 1 | 0 | 0 | 839 ms | 0.0 ms | 1,386 | 19 | n/a | final_answer |
| ledger-totals | 3 | 1 | shaadi-desk-v2 | yes | 2 | 1 | 0 | 2.78 s | 0.0 ms | 3,624 | 50 | n/a | final_answer |
| catering-cost | 3 | 1 | shaadi-desk-v1 | NO | 3 | 2 | 0 | 4.77 s | 47 ms | 48,590 | 112 | n/a | final_answer |
| catering-cost | 3 | 1 | shaadi-desk-v2 | yes | 4 | 3 | 0 | 3.10 s | 0.3 ms | 6,833 | 133 | n/a | final_answer |
| duplicates | 3 | 1 | shaadi-desk-v1 | NO | 1 | 0 | 0 | 842 ms | 0.0 ms | 1,376 | 19 | n/a | final_answer |
| duplicates | 3 | 1 | shaadi-desk-v2 | yes | 3 | 2 | 1 | 2.08 s | 0.1 ms | 5,365 | 33 | n/a | final_answer |
| hotel-rooms | 3 | 1 | shaadi-desk-v1 | NO | 3 | 2 | 1 | 2.77 s | 51 ms | 9,741 | 82 | n/a | final_answer |
| hotel-rooms | 3 | 2 | shaadi-desk-v1 | NO | 2 | 1 | 0 | 1.84 s | 0.1 ms | 14,418 | 39 | n/a | final_answer |
| hotel-rooms | 3 | 3 | shaadi-desk-v1 | NO | 2 | 1 | 0 | 1.81 s | 0.0 ms | 14,600 | 39 | n/a | final_answer |
| hotel-rooms | 3 | 1 | shaadi-desk-v2 | yes | 2 | 1 | 0 | 2.68 s | 0.1 ms | 3,551 | 43 | n/a | final_answer |
| hotel-rooms | 3 | 2 | shaadi-desk-v2 | NO | 2 | 1 | 0 | 3.67 s | 0.0 ms | 3,735 | 47 | n/a | final_answer |
| hotel-rooms | 3 | 3 | shaadi-desk-v2 | NO | 2 | 1 | 0 | 3.39 s | 0.0 ms | 3,927 | 50 | n/a | final_answer |
| cheapest-caterer | 3 | 1 | shaadi-desk-v1 | NO | 6 | 5 | 0 | 10.51 s | 54 ms | 105,970 | 176 | n/a | final_answer |
| cheapest-caterer | 3 | 1 | shaadi-desk-v2 | NO | 3 | 5 | 0 | 2.35 s | 0.3 ms | 5,030 | 168 | n/a | final_answer |
| budget-check | 3 | 1 | shaadi-desk-v1 | NO | 2 | 1 | 1 | 2.82 s | 0.0 ms | 2,597 | 65 | n/a | final_answer |
| budget-check | 3 | 1 | shaadi-desk-v2 | yes | 3 | 2 | 0 | 2.42 s | 0.1 ms | 4,956 | 57 | n/a | final_answer |

### Totals

| total | shaadi-desk-v1 | shaadi-desk-v2 | change |
| --- | --- | --- | --- |
| correct turns | 1/30 | 24/30 |  |
| model calls | 77 | 79 | +2.6% |
| tool calls | 51 | 58 | +13.7% |
| tool errors | 8 | 3 | -62.5% |
| latency | 122.71 s | 87.05 s | -29.1% |
| time inside tools | 817 ms | 8.1 ms | -99.0% |
| input tokens | 894,501 | 138,572 | -84.5% |
| output tokens | 2,301 | 2,416 | +5.0% |
| cost | n/a | n/a |  |
