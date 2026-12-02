# Référentiel Navis pour Zenata — 1.0.2

Projet séparé du Freepool DB2 existant, basé sur Java17, Spring Boot4.1.0 et Spring Batch6.0.4. Source : requête Navis `checkzps`, MARSA / MACAS / TCC / TCC. Le job importe les TC individuels avec leur line operator, longueur et ISO dans `toszps` sur PRD-DB-ZENATA:54013.

## Installation sur208

1. Copier le dossier **runtime** dans un dossier distinct, par exemple `C:\ZENATA-NAVIS-REFERENCE`. Java17 ou supérieur doit être accessible via `JAVA_HOME` ou PATH. Les JAR et pilotes sont fournis ; aucune compilation nécessaire pour utiliser ce runtime.
2. Dans DBeaver, sur **toszps**, ouvrir `runtime/SQL/01_CREER_REFERENTIEL.sql` et exécuter le script complet. Il crée uniquement les quatre tables de ce référentiel. Le compte `toszps` déjà utilisé dispose des droits nécessaires. Aucun login supplémentaire ni script de migration Zenata à rejouer.
3. Lancer `CONFIGURER.cmd` dans une console avec le compte Windows habituel. Saisir localement les mots de passe Navis **uquery** et SQL **toszps** : la saisie est masquée. Le fichier `config/local.properties` est limité au compte Windows courant. Conserver ce compte pour les lancements suivants.
4. Pour reprendre le mot de passe d'un fichier Freepool existant, utiliser `CONFIGURER.cmd "C:\chemin\application-prod.properties"`. Seules les propriétés Navis sont reprises ; aucune connexion DB2. La touche Entrée conserve la valeur Navis reprise, puis saisir le mot de passe SQL. Les secrets ne figurent ni dans le JAR ni dans l'archive.
5. Lancer **TESTER-SQL.cmd** : connexion en lecture seule, cible/login/origine de configuration affichés, aucun appel Navis ni import. Puis lancer **TESTER-NAVIS.cmd** : lecture et validation XML seulement, sans connexion SQL. Après réussite des deux contrôles, lancer **IMPORTER-UNE-FOIS.cmd** pour effectuer le premier import.
6. Exécuter `runtime/SQL/02_CONTROLER_IMPORT.sql` pour contrôler les quantités et l'historique.
7. Dans `config/local.properties`, mettre `reference.schedule.enabled=true` et adapter `reference.schedule.cron` si nécessaire. Valeur proposée : `0 0 2 * * *`, à02h00 **Africa/Casablanca**. Lancer **DEMARRER-BATCH.cmd** et garder la console ouverte. Le planning n'est pas actif tant que cette option reste false. Après modification, redémarrer ce batch.

Les journaux tournants sont dans `logs/navis-reference.log`. La fermeture du batch arrête son planning. Une tâche Windows ou un service pourra assurer le redémarrage automatique selon les habitudes IT.

## Fonctionnement et conservation

- Lecture XML basée sur les **noms des colonnes**, même si l'ordre change. Les colonnes requises sont Unit Nbr, Line Op, Type Length, Type ISO.
- Contrôles du filtre, de `count`, de la réponse complète, des champs, clés Navis, longueurs et ISO. Exemple :45G1 correspond à40 pieds. Une réponse vide, tronquée, contradictoire ou une erreur HTTP ne remplace pas le référentiel.
- Les répétitions identiques d'un TC sous différentes clés Navis sont regroupées. Des attributs contradictoires pour un même TC bloquent le lot. Aucun choix arbitraire d'armateur.
- Chargement temporaire puis publication **dans une transaction SQL Server**, avec verrou d'import. Une erreur annule toutes les écritures du lot. Un lot plus ancien que le dernier lot publié est refusé.
- Les nouveaux TC sont ajoutés. Les TC retrouvés sont actualisés ; tout changement de line operator, longueur ou ISO est historisé. Les TC absents d'une réponse ultérieure sont **conservés** avec leur dernière observation : la base s'enrichit à chaque import.
- Les dates first_seen/last_seen sont des dates d'observation dans la requête N4, **pas** les dates de mouvements ou d'entrée au stock Zenata.
- Les codes Line Op Navis sont conservés tels quels, sans regroupement des agents de facturation Freepool. Les correspondances avec les armateurs Zenata doivent être établies avant le contrôle opérationnel.
- Les tables métiers `containers`, `truck_visits` et le stock Zenata ne sont pas modifiés. Ce lot prépare l'alimentation ; il n'active pas encore le blocage des restitutions dans l'application.

## Tables

`dbo.container_reference` : TC unique, clé Navis, line operator, longueur, ISO, première/dernière observation et dernier lot.

`dbo.container_reference_imports` : lots publiés, quantités sources/uniques, ajouts, TC existants observés et modifications.

`dbo.container_reference_changes` : valeurs avant/après des attributs modifiés.

`dbo.navis_reference_schema` : version du schéma propre à ce projet.

L'absence d'un TC dans ce référentiel signifie qu'il n'a pas encore été observé par ce batch. Sa présence signifie qu'il a été observé, sans garantir qu'il soit encore présent dans N4 ou que son armateur n'ait pas changé depuis sa dernière observation.

## API du batch

Écoute locale par défaut sur **127.0.0.1:9092**, indépendante du port9091 de Zenata. Les deux routes exigent le header **X-Reference-Key**, avec la clé générée dans le fichier local lors de CONFIGURER.

- `GET /api/reference/status` : état du dernier job dans ce processus et configuration du planning, sans mot de passe.
- `POST /api/reference/run` : exécution immédiate et synchrone. Réponse finale avec les compteurs ;409 si un import est déjà en cours,503 en cas d'échec,403 si la clé est absente/invalide. Aucun déclenchement par GET.

Le registre durable des imports réussis est dans SQL Server. Les métadonnées Spring Batch sont recréées pour chaque exécution complète ; un échec se reprend en relançant tout le snapshot, sans reprendre un chargement partiel.

## Sources et vérifications

`CONSTRUIRE.cmd` lance `mvn clean verify` avec un JDK17+ et Maven autorisés, puis copie le JAR dans runtime. Le test JUnit appelle aussi le banc `ReferenceChecks`, qui utilise uniquement un serveur HTTP local et H2 : aucun accès Navis/SQL de production pendant les tests automatiques.

Contrôles locaux : parsing et réordonnancement des colonnes, compteurs/troncature/XXE, doublons, HTTP Basic sans redirection, limite mémoire, exécution réelle Spring Batch, persistance cumulative, historique, refus des anciens lots et rollback après une erreur en fin de publication.

La lecture réelle de Navis a été validée séparément avec les identifiants Freepool existants :13416 lignes /13416 TC uniques au25/11/2026. Aucun import SQL de production n'a été effectué par l'assistant. L'installation du schéma et la première exécution sur SQL Server restent à réaliser sur votre environnement.

Le pilote runtime13.4.0.jre11 provient du cache DBeaver existant ; les bibliothèques Spring proviennent du runtime Freepool fourni. Les licences embarquées dans les dépendances sont conservées. Le JAR est compilé pour Java17. Les identifiants de production et les données métiers sont exclus de l'archive.

## Correctif1.0.1 — paramètres de connexion

Le stockage du configurateur utilise maintenant les échappements Unicode du format Properties, pour préserver les accents à la lecture par Spring. Les secrets sont lus comme des valeurs littérales : les séquences `${...}` dans un mot de passe ne sont plus interprétées. Les variables d'environnement directes `REFERENCE_SQL_PASSWORD`, `REFERENCE_NAVIS_PASSWORD` et les anciens alias `ZENATA_SQL_PASSWORD`, `NAVIS_PASSWORD` restent utilisables.

Après remplacement du JAR1.0.0, relancer CONFIGURER pour réenregistrer le fichier local avec le nouveau format, puis TESTER-SQL. Le mot de passe n'est jamais affiché. Le diagnostic indique le fichier local, le serveur/base, le login et l'origine du secret réellement utilisé. Si l'origine est une variable d'environnement, elle peut prendre priorité sur le fichier local selon les règles habituelles de Spring.

Une erreur18456 signifie un refus d'authentification ; ce journal client ne permet pas de conclure à lui seul à un mot de passe erroné. Si le refus persiste malgré une connexion DBeaver neuve réussie sur la même cible et avec une authentification SQL pour le même login, examiner les paramètres affichés et le motif détaillé dans le journal SQL Server.
