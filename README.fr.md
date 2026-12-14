<p align="center"><img src="https://raw.githubusercontent.com/Hermod-Engine/.github/main/docs/portal/assets/hermod.jpeg" alt="Hermod logo" width="96" height="96"></p>

# dsh-hermod-mimir

[English](README.md) · [中文](README.zh.md) · [Français](README.fr.md) · [Docs portal](https://hermod-engine.github.io/.github/)

> Préversion : Hermod 0.1.0 est publié sur npm (`dsh-hermod@0.1.0` et sept paquets de plugins) ; la bêta peut toujours s'installer à partir d'archives locales.

Base de connaissances Hermod, service de recommandation et porte de validation de promotion du cercle vertueux des connaissances. L'étape actuelle (M4-B1 + M5-A + M14-A + M19-B1) comprend :

1. Recommander des options aux nœuds de décision CCS à partir de **connaissances S/A curatées par des ingénieurs** ;
2. **Recherche en lecture seule** dans les traces JSONL de niveau B de Kvasir, avec prise en charge de la recherche plein texte et de filtres structurés (stage / field / code d'erreur / executor / tool), et marquage explicite `promotionRequired: true` ;
3. **Promotion déterministe B → P** (nombre d'occurrences + paliers de force de preuve), puis **revue humaine P → A / Rejected** ;
4. **Bassin de composants candidats** : un cache local privilégiant LCSC (`knowledge/candidates.json`) fusionné avec le BOM du contrat, permettant au canevas de rechercher par type de sélection de composants et de lier une sélection principale et des alternates ;
5. **Adaptateur de devis fournisseur** : `quoteComponent()` fournit des devis structurés cohérents avec un vrai fournisseur ; il s'agit actuellement d'un simulateur déterministe, l'API LCSC en temps réel devant être intégrée après configuration des identifiants.

Règle absolue : **les entrées de niveau P ne participent jamais aux recommandations** ; seules les entrées de promotion approuvées par un humain en `A` entrent dans le bassin de recommandation. Les traces de niveau B elles-mêmes ne sont jamais recommandées directement.

## Architecture

[![Schéma des niveaux et promotions Mimir](https://raw.githubusercontent.com/Hermod-Engine/dsh-hermod-mimir/main/docs/diagrams/knowledge-flywheel.fr.svg)](https://raw.githubusercontent.com/Hermod-Engine/dsh-hermod-mimir/main/docs/diagrams/knowledge-flywheel.fr.svg)

*La promotion B → P utilise des seuils déterministes ; P → A exige une revue humaine ; seuls S/A entrent dans les recommandations.*

- **Service** : `ctx.provide('hermodKnowledge', MimirService)`, Heimdall l'appelle à la demande via `ctx.get('hermodKnowledge')`.
- **Connaissances S/A** : `knowledge/seed.json`, avec les champs `tier` (uniquement `S` / `A`), `stage`, `field`, `optionId`, `confidence`, `basis` ; 11 entrées d'amorçage au total (S 2 / A 9), couvrant les décisions de champ manquant pour proposal/sourcing/electrical/mechanical/cross_domain/debug.
- **Traces de niveau B** : lecture du JSONL de Kvasir, uniquement pour la recherche, le balayage des candidats à la promotion et l'affichage.
- **Stockage des promotions** : `$DSH_HOME/mimir-promotions.json` (`.hermod/mimir-promotions.json` sans `DSH_HOME`), écriture atomique (tmp + rename).
- **Bassin de candidats** : `knowledge/candidates.json` est un cache local privilégiant LCSC (`source: lcsc`), avec `selectionTypes`, attributs, ports, devis et preuves (URL/date de récupération/license). `searchCandidates(query, contractBom)` filtre par type de sélection de composants (avec correspondance de préfixe multi-niveaux), texte et MPN ; les lignes BOM du contrat sont fusionnées avec priorité à `source: contract-bom` et dédupliquées par MPN + fabricant. Mimir ne propose que des candidats et des alternates ; il n'écrase pas un BOM verrouillé.
- **Devis fournisseurs** : `quoteComponent({mpn,manufacturer,quantity,scenario?})` renvoie `{supplier,scenario,quotes[],retrievedAt,libraryVersion}`. `SimulatedSupplier` de `src/suppliers.ts` dérive de façon déterministe le prix, le stock, le MOQ et le délai à partir d'un hachage MPN + fabricant ; les scénarios `normal`/`shortage`/`price-spike`/`long-lead`/`no-offer` couvrent respectivement normal, pénurie (stock divisé par deux, délai 45+ jours, prix ×1,2), hausse de prix (×3), délai long (90+ jours) et absence d'offre. L'adaptateur ne reçoit que des entrées structurées, ne lit pas le canevas et n'accède pas au réseau ; un adaptateur LCSC réel implémentera la même interface.
- **Couverture d'amorçage** : les 22 candidats actuels couvrent les 20 types de sélection de composants intégrés de Heimdall (pièces mécaniques et modèles de micrologiciel compris) ; les nouveaux candidats sont marqués `source: manual` + une `evidence.note` explicite « données de graine bêta, non synchronisées avec le stock en temps réel », sans falsifier de devis fournisseur.
- **Aucune dépendance source inter-dépôts** : les requêtes/résultats de recommandation sont du JSON pur ; Heimdall ne reconnaît que la structure et n'importe pas les types de Mimir.

## Cercle vertueux des connaissances

```text
Traces de niveau B de Kvasir
   │  deriveTarget : code d'erreur → stage.field (mapping déterministe)
   │  seuil : occurrences >= minOccurrences et distinctDays >= minDistinctDays
   │  force de la preuve : low / medium / high (voir tableau ci-dessous)
   ▼
Niveau P (promu, en attente de revue humaine ; non recommandable)
   │  mimir_review_promotion(decision = approve | reject)
   ▼
Niveau A (recommandable)  /  Rejected (définitivement non recommandable)
```

### Mapping déterministe

Une trace de niveau B doit pouvoir se rattacher à un `stage.field` explicite pour devenir candidate ; les groupes sans cible identifiable sont ignorés avec une raison, sans supposition.

| Code d'erreur | stage.field |
|---|---|
| `KICAD_MISSING`, `KICAD_EXPORT_FAILED`, `ERC_ERROR`, `ERC_FAILED`, `DRC_ERROR`, `DRC_FAILED`, `DRC_UNCONNECTED`, `DRC_SCHEMATIC_PARITY` | `electrical.netlist` |
| `STRESS_LIMIT_EXCEEDED`, `DEFLECTION_LIMIT_EXCEEDED` | `mechanical.enclosure` |
| `THERMAL_LIMIT_EXCEEDED` | `cross_domain.interfaces` |
| `CADQUERY_MISSING` | `mechanical.enclosure` |
| `MISSING_REF`, `DUPLICATE_REF`, `MISSING_MPN`, `INVALID_QUANTITY` | `sourcing.components` |
| `OUT_OF_ENCLOSURE`, `ENCLOSURE_OVERLAP`, `COMPONENT_OVERLAP`, `CLEARANCE_VIOLATION`, `INVALID_GEOMETRY` | `mechanical.enclosure` |
| Preuve `unresolved:<field>` du canevas | `refs.stage` + ce champ |

### Force de la preuve (confidence)

Les seuils évoluent avec la configuration ; les règles sont entièrement déterministes et explicables :

| Niveau | Condition |
|---|---|
| `high` | `occurrences >= minOccurrences × 3` et `distinctDays >= max(3, minDistinctDays)` |
| `medium` | `occurrences >= minOccurrences × 2` ou `distinctDays >= max(3, minDistinctDays)` |
| `low` | Seuil minimum de promotion uniquement |

Le `basis` d'une candidate enregistre la règle déclenchée et le nombre dédupliqué d'outils sources, afin que la revue humaine puisse juger la qualité des preuves.

### Structure d'une entrée de promotion

```json
{
  "id": "pm_bdb375dd47fe",
  "tier": "P | A | Rejected",
  "key": "electrical.netlist:KICAD_MISSING",
  "stage": "electrical",
  "field": "netlist",
  "optionId": "manual_supply",
  "confidence": "low",
  "basis": ["Promoted from 3 B-tier trace(s) across 3 day(s)."],
  "symptom": "...",
  "rootCause": "...",
  "countermeasure": "...",
  "occurrences": 3,
  "distinctDays": 3,
  "sourceTraceIds": ["kv_1", "kv_2", "kv_3"],
  "firstSeenAt": "...",
  "lastSeenAt": "...",
  "promotedAt": "...",
  "reviewedAt": "...",
  "reviewedBy": "...",
  "approvedAt": "...",
  "approvedBy": "..."
}
```

L'`id` est dérivé du SHA-1 de `key` ; il n'existe qu'un seul enregistrement de promotion par cible + code d'erreur, et réexécuter la promotion est idempotent.

## Bassin de composants candidats

```ts
searchCandidates(
  { selectionType?: string; text?: string; mpn?: string; limit?: number },
  contractBom?: ContractBomRow[],
): { candidates, count, contractBomRows, libraryVersion }
```

- **Priorité des sources** : BOM du contrat (verrouillé) > cache LCSC > autres sources ; une seule ligne est conservée par `MPN + manufacturer`.
- **Types de sélection multi-niveaux** : `sense.temperature` et `sense.temperature.i2c` sont mutuellement compatibles (préfixe séparé par des points), ce qui permet des sous-catégories ultérieures.
- **Limites de conformité** : le bassin ne stocke que des champs structurés et des références de source, jamais des pages de forum entières ; les sources de forum sont fixées aux niveaux B/P et doivent passer une revue humaine avant d'entrer en A. Il s'agit actuellement d'un cache local ; la synchronisation LCSC en temps réel nécessite les identifiants officiels de l'API (P2-D).
- **Sortie** : les candidats portent `tier`/`confidence`/`source`/`offers`/`evidence` ; le canevas ne fait qu'afficher et lier, sans modifier les portes de recommandation.

## Outils

| Outil | Rôle |
|---|---|
| `mimir_recommend_decision` | Renvoie une recommandation S/A selon stage + field + options candidates (`found=false` signifie aucune correspondance) |
| `mimir_search_traces` | Recherche en lecture seule dans les traces de niveau B de Kvasir ; prend en charge `text` / `stage` / `field` / `code` / `executor` / `tool`, avec `promotionRequired=true` dans les résultats |
| `mimir_knowledge_stats` | Compte les entrées S/A curatées, les promotions P/A/Rejected et les traces lisibles de niveau B |
| `mimir_recommendation_stats` | Métriques en lecture seule du cercle vertueux : adoption/déviation des recommandations, statistiques par palier et par cible, ancienneté (`stale`) et cibles divergentes |
| `mimir_promotion_candidates` | Balaye les traces de niveau B, renvoie les candidats à la promotion et les groupes ignorés (lecture seule) |
| `mimir_promote_candidates` | Écrit les candidats dans le stockage de promotions, tier = `P` |
| `mimir_list_promotions` | Liste les entrées de promotion par tier |
| `mimir_review_promotion` | Revue humaine de P : `approve` → `A`, `reject` → `Rejected` |

`mimir_promotion_candidates` / `mimir_promote_candidates` acceptent des remplacements temporaires de `minOccurrences` et `minDistinctDays`.

## Règles de recommandation

1. Correspondance uniquement sur `stage + field` (`stage: "*"` sert de joker) ;
2. Bassin de candidats = entrées curatées `S`/`A` + entrées de niveau `A` du stockage de promotions ; `P` et `Rejected` n'y participent jamais ;
3. `optionId` doit figurer parmi les options fournies par le nœud de décision ;
4. Tri : `S` avant `A`, puis par `confidence` (high → medium → low), enfin par id ;
5. Renvoie `recommendedOptionId`, `confidence`, `tier`, `basis`, `libraryVersion`.

`libraryVersion` se présente sous la forme `mimir-seed@0.2.0+A-promotions:1`, ce qui permet de retracer directement si une recommandation est influencée par des connaissances promues.

Heimdall appelle ce service après avoir généré un nœud de décision et écrit le résultat dans :

```ts
interface DecisionNode {
  recommendedOptionId?: string
  recommendationBasis?: string[]
  recommendationTier?: 'S' | 'A'
}
```

Si Mimir n'est pas monté ou si l'appel échoue, la porte de validation fonctionne normalement, sans recommandation.

## Recherche structurée

Tous les filtres de `mimir_search_traces` sont combinés en AND :

| Paramètre | Sémantique |
|---|---|
| `text` | Correspondance de sous-chaîne insensible à la casse dans symptom / rootCause / countermeasure / evidence |
| `stage` / `field` / `code` | Correspondance via le mapping déterministe de `deriveTarget` ; une trace sans cible ne correspond pas |
| `executor` / `tool` | Correspondance exacte sur `refs.executor` / `refs.tool` |

Les enregistrements trouvés portent `target: { stage, field, code }`, en partageant le même mapping que le balayage des promotions, afin d'éviter une divergence entre « la classification vue par la recherche » et « la classification utilisée par la promotion ». `scanned` correspond toujours au nombre de lignes JSONL réellement parcourues, ce qui facilite la détection de lignes corrompues.

Dérivation de la cible des traces du canevas : les enregistrements avec `refs.action` utilisent d'abord `refs.field`, sinon retombent sur la preuve `unresolved:<field>` ; ainsi les enregistrements `decision-resolved` de Kvasir sont mappés vers `CANVAS_DECISION_RESOLVED` (les traits d'union de `refs.action` sont normalisés en tirets bas), recherchables précisément par `stage` / `field` et participant au balayage des promotions. Idem pour les traces de débogage : les enregistrements `debug-confirmed` portent `refs.field=debug.confirmed` et sont mappés vers `CANVAS_DEBUG_CONFIRMED` (`stage=debug`), recherchables précisément avec `field=debug.confirmed`.

## Métriques du cercle vertueux des connaissances

`mimir_recommendation_stats` (version `hermod-recommendation-stats@0.1.0`) ne compte que les traces `decision-resolved` qui **enregistrent à la fois la recommandation et le choix effectif** :

- Lorsqu'un nœud de décision porte une recommandation, Kvasir écrit `refs.recommendedOptionId` et `refs.recommendationTier` ; `refs.optionId` est le choix réel de l'ingénieur.
- Le résultat comprend `totals{recommended, adopted, deviated, adoptionRate, deviationRate}`, `byTier[]`, `targets[]` (agrégés par `stage/field/code`, avec `chosenOptions`, `divergent`, `firstSeenAt/lastSeenAt`, `ageDays`, `stale`), les `deviations[]` les plus récentes, ainsi que les compteurs `staleTargets` / `divergentTargets`.
- `staleDays` vaut 30 par défaut ; les tests peuvent injecter `now`, la production utilise l'heure courante. Les métriques ne font que lire les fichiers de traces, sans écrire dans le stockage de promotions ni modifier les poids de recommandation.
- `divergent` signifie que plusieurs choix sont apparus pour une même cible ; `stale` signifie que le seuil est dépassé depuis la dernière occurrence ; ces deux indicateurs ne servent que d'indices de revue humaine et ne réécrivent jamais automatiquement les connaissances S/A.

## Contrat de service

```ts
interface RecommendationRequest {
  stage: string
  field: string
  evidence?: string
  options: { id: string; label: string }[]
}

interface RecommendationResult {
  recommendedOptionId: string
  confidence: 'low' | 'medium' | 'high'
  tier: 'S' | 'A'
  basis: string[]
  libraryVersion: string
}

interface RecommendationStats {
  version: string
  generatedAt: string
  staleDays: number
  tracePaths: string[]
  totals: {
    recommended: number
    adopted: number
    deviated: number
    adoptionRate: number
    deviationRate: number
  }
  byTier: { tier: string; recommended: number; adopted: number; deviated: number; adoptionRate: number }[]
  targets: {
    stage: string; field: string; code: string
    recommended: number; adopted: number; deviated: number; adoptionRate: number
    chosenOptions: string[]; recommendedOptions: string[]; divergent: boolean
    firstSeenAt: string; lastSeenAt: string; ageDays: number; stale: boolean
  }[]
  deviations: {
    at: string; stage: string; field: string
    recommendedOptionId: string; chosenOptionId: string; tier: string
  }[]
  deviationCount: number
  staleTargets: number
  divergentTargets: number
}
```

## Configuration

| Champ | Valeur par défaut | Description |
|---|---|---|
| `knowledgePath` | `knowledge/seed.json` dans le paquet | Fichier de connaissances S/A curatées |
| `tracePaths` | `$DSH_HOME/kvasir-traces.jsonl` (`.hermod/kvasir-traces.jsonl` à défaut) | Fichier Kvasir pour la recherche en lecture seule |
| `maxTraceRecords` | `200` | Limite par recherche |
| `promotionPath` | `$DSH_HOME/mimir-promotions.json` (`.hermod/mimir-promotions.json` à défaut) | Fichier de stockage des promotions |
| `minOccurrences` | `3` | Nombre minimal d'occurrences de niveau B requis pour la promotion |
| `minDistinctDays` | `1` | Nombre minimal de jours distincts requis pour la promotion |

## Développement

```sh
cd dsh-hermod-mimir
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

Couverture des tests : recommandation S/A, option non correspondante, champs inconnus, recherche B plein texte/structurée (stage/field/code/executor/tool et combinaisons AND), `promotionRequired`, statistiques, fichiers de connaissances invalides, chaînes d'exécution DSH des outils en lecture seule, 3 échecs répétés → candidate → P (non recommandable) → idempotent → approbation A (recommandable) → rejet Rejected, groupes ignorés pour seuil insuffisant ou cible absente, paliers de force de preuve low/medium/high, chaînes d'exécution DSH des quatre outils de promotion, ainsi que le déterminisme des devis simulés, les cinq scénarios, la comparabilité des scénarios de prix et le rejet des entrées invalides (19 tests).

## Montage local dans DSH

```yaml
- insert:
    - id: hermod-mimir
      name: '/absolute/path/to/dsh-hermod-mimir/lib/index.js'
      config:
        tracePaths:
          - '/tmp/dsh-test/kvasir-traces.jsonl'
        promotionPath: '/tmp/dsh-test/mimir-promotions.json'
```

## Chaîne inter-plugins vérifiée

Dans un processus DSH réel (`dsh@0.2.2-rc.5`) :

- M4-A : Heimdall bloque `sourcing` → Mimir renvoie `manual_supply` (tier A) pour `powerBudget` ; Kvasir écrit 6 traces de niveau B → Mimir trouve `KICAD_MISSING` et le marque `promotionRequired=true`.
- M4-B1 : base de connaissances vide + 3 traces `KICAD_MISSING` réparties sur plusieurs jours → `mimir_promotion_candidates` renvoie `electrical.netlist:KICAD_MISSING` (3 occurrences / 3 jours) → après promotion en P, la recommandation reste `found=false` → approbation humaine en A → recommandation `found=true`, tier A, `libraryVersion=b1-e2e@0.1.0+A-promotions:1` → le nœud de décision `electrical` de Heimdall porte automatiquement la même recommandation ; le fichier de promotion sur disque est conforme à `mimir-promotions@1`.
- M5-A : une même trace correspond précisément via `code=KICAD_MISSING`, `stage=electrical`, `field=netlist` et `tool=thor_export_step`, tandis que `executor=magni` et les combinaisons conflictuelles renvoient 0 ; les enregistrements trouvés portent un `target` cohérent, et la candidate à la promotion a `confidence=medium` avec un `basis` indiquant la règle de force de preuve.
- M19-B1 : dans un DSH réel, après liaison d'ESP32-S3 (quantité 1000) sur le canevas et appel de `canvas.quotes.refresh`, `shortage` renvoie stock 500, délai 45 jours, prix unitaire 22.12, avec des risques BOM `INSUFFICIENT_STOCK` + `LONG_LEAD_TIME` ; `normal` renvoie stock 2484, délai 6 jours, risques effacés ; `price-spike` prix unitaire 55.29 (3×) ; `no-offer` renvoie des devis vides et déclenche `NO_OFFER`.

## Suite

- Ajouter aux candidats à la promotion la preuve croisée des combinaisons succès/échec de la chaîne d'outils (actuellement seules les traces d'échec sont comptées) ;
- Migrer les connaissances S/A et les enregistrements de promotion vers un paquet de connaissances versionnable ;
- Adaptateur LCSC Open API : identifiants lus uniquement depuis les variables d'environnement, appels côté serveur, mise en cache et anonymisation, interface identique au simulateur ;
- Une fois la vraie chaîne d'outils KiCad/CadQuery intégrée, enrichir la table de mapping avec les codes d'erreur réels.
