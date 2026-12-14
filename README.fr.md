<p align="center"><img src="https://raw.githubusercontent.com/Hermod-Engine/.github/main/docs/portal/assets/hermod.jpeg" alt="Hermod logo" width="96" height="96"></p>

# dsh-hermod-mimir — base de connaissances Hermod

[English](README.md) · [中文](README.zh.md) · [Français](README.fr.md) · [Portail documentaire](https://hermod-engine.github.io/.github/)

> Préversion : `dsh-hermod@0.1.0` est publié sur npm au sein du bundle Hermod.

Mimir rend les décisions de conception d'Hermod plus informées au fil du temps sans jamais laisser de données non vérifiées entrer dans les recommandations. Il fournit un bassin de candidats curaté, recommande des options pour les cartes de décision depuis les connaissances S/A, recherche les traces locales, gère une promotion soumise à revue et simule des devis fournisseurs.

## Ce qu'il fait pour vous

- **Propose des composants candidats.** Un bassin local de 22 pièces couvre les 20 types de sélection intégrés (MCU, capteurs, alimentation, interfaces, boîtier, micrologiciel, etc.), avec attributs, ports, indicateurs de paquet/manuel et notes. Le filtrage accepte type (préfixes multi-niveaux), texte et MPN, et fusionne d'abord les lignes de nomenclature du contrat.
- **Ne recommande que des options fiables.** Les recommandations proviennent uniquement des entrées S/A curatées et des promotions B approves par un humain comme A. Chaque recommandation porte niveau, confiance, base et contrôles aval. Les entrées P et les traces B brutes n'entrent jamais dans les recommandations.
- **Recherche les traces de façon déterministe.** `mimir_search_traces` filtre par `stage`, `field`, `code`, `executor` et `tool` (ET), joint une cible de promotion cohérente et marque les résultats B `promotionRequired`.
- **Cycle de promotion revu.** B → P utilise des seuils déterministes (`minOccurrences`, `minDistinctDays`) et une force de preuve low/medium/high écrite dans `basis`. P → A/Rejeté exige une revue humaine via `mimir_review_promotion`.
- **Mesure la qualité des recommandations.** Les métriques d'adoption donnent le taux global, par niveau (S/A), par cible et par option choisie, plus les décisions divergentes, l'âge et la péremption — en lecture seule et de façon déterministe.
- **Simule des devis fournisseurs.** Prix, stock, MOQ et délais déterministes à partir d'un hachage MPN/fabricant sur cinq scénarios (`normal`, `shortage`, `price-spike`, `long-lead`, `no-offer`), remplaçables par un vrai adaptateur plus tard.

## Architecture en un coup d'œil

[![Volant de connaissances Mimir](https://raw.githubusercontent.com/Hermod-Engine/dsh-hermod-mimir/main/docs/diagrams/knowledge-flywheel.fr.svg)](https://raw.githubusercontent.com/Hermod-Engine/dsh-hermod-mimir/main/docs/diagrams/knowledge-flywheel.fr.svg)

*Candidats curatés, recommandations S/A, recherche de traces, portes de promotion, métriques d'adoption et devis simulés.*

## L'utiliser depuis le canevas

- Les panneaux de sélection affichent les candidats Mimir, avec marques de recommandation sur les cartes de décision.
- Après une session de débogage ou une décision, le panneau **Volant de connaissances** affiche des métriques d'adoption en lecture seule et les décisions divergentes.
- Le panneau nomenclature affiche les devis simulés et signale les risques de stock/délai.

## Outils

| Outil | Rôle |
| --- | --- |
| `mimir_recommend_decision` | Recommander des options depuis les connaissances S/A |
| `mimir_search_traces` | Recherche ET structurée sur les traces locales avec cibles de promotion |
| `mimir_knowledge_stats` | Comptes de connaissances curatées par niveau et type |
| `mimir_recommendation_stats` | Métriques d'adoption/divergence en lecture seule avec péremption |
| `mimir_promotion_candidates` | Lister les grappes B atteignant les seuils |
| `mimir_promote_candidates` | Promouvoir des traces éligibles de B vers P en attente |
| `mimir_list_promotions` | Lister les promotions en attente/revues |
| `mimir_review_promotion` | Revue humaine : approuver en A ou rejeter une promotion |

## Configuration

| Champ | Défaut | Description |
| --- | --- | --- |
| `knowledgePath` | `knowledge/seed.json` du paquet | Fichier de connaissances S/A curatées |
| `tracePaths` | `$DSH_HOME/kvasir-traces.jsonl` (repli `.hermod/kvasir-traces.jsonl`) | Fichier Kvasir pour la recherche en lecture seule |
| `maxTraceRecords` | `200` | Limite par recherche |
| `promotionPath` | `$DSH_HOME/mimir-promotions.json` (repli `.hermod/mimir-promotions.json`) | Stockage des promotions |
| `minOccurrences` | `3` | Occurrences B minimales pour promotion |
| `minDistinctDays` | `1` | Jours distincts minimaux pour promotion |

## Limites

- Aucune API de distributeur en direct : le bassin est un jeu local et prix/stock/délais sont des simulations déterministes. Vérifiez avant achat.
- La promotion repose sur des règles et une revue humaine ; aucune promotion automatique en A.
- Les règles de recommandation sont explicables et déterministes, pas un modèle appris.
- Les entrées P ne servent jamais aux recommandations.

## Développement

```sh
cd dsh-hermod-mimir
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

Voir [État et limites](https://github.com/Hermod-Engine/.github/blob/main/docs/status.fr.md) et le [portail documentaire](https://hermod-engine.github.io/.github/).
