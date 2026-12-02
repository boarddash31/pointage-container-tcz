# Vérifications du lot1.0.0 — 25/11/2026

Mise à jour1.0.1 :43 assertions passent, dont12 vérifications du trajet configurateur → chargeur Spring → pilote JDBC pour mots de passe ASCII, Unicode, avec espaces ou expressions `${...}` littérales. Le défaut initial est reproduit avec le stockage UTF8 Writer et la résolution standard des placeholders. Nouveau stockage ASCII/échappements Unicode et accès brut aux secrets. Le diagnostic SQL est testé dans le JAR avec un pilote/cible fictif : sortie en échec attendue, aucun appel Navis et aucun mot de passe imprimé. Les exécutions CLI de contrôle ignorent le planning même s'il est activé dans le fichier local. Aucun essai de connexion au SQL Server de production avec les identifiants de l'utilisateur n'a été effectué.

- Compilation des sources avec javac17 et les modules de plateforme Java17 Microsoft. Toutes les classes applicatives du JAR ont la version61 (Java17).
-31 assertions exécutées : XML par noms de colonnes, permutation de colonnes, réponse tronquée, compte incohérent, champs/ISO/longueur, DTD interdites, doublons identiques et contradictoires, HTTP Basic et refus de redirection, limite de réponse, exécution Spring Batch réelle, cumul des TC, changements historisés, refus des lots anciens, rollback des ajouts/modifications/historique sur une erreur tardive.
- Ces tests utilisent un serveur HTTP fictif sur loopback et H2 en mode MSSQLServer. Le DML de publication est exécuté par le véritable publisher ; le contrôle du produit SQL et sp_getapplock sont spécifiques à SQL Server et sont remplacés dans ce seul banc local.
- Test séparé du JAR : démarrage Spring Boot, contrôle source en mode sans serveur, démarrage du serveur web,403 sans clé pour GET status/POST run,200 avec clé pour GET status, planning désactivé par défaut. Aucun accès SQL.
- Le Java réduit de DBeaver a servi de JVM locale ; le banc de démarrage web lui ajoute les classes standard d'instrumentation du SDK Microsoft dans le processus de test uniquement. Ce complément et ces options ne sont pas distribués dans le runtime. Sur208, employer un **JDK17+ complet** : le lanceur refuse un Java réduit dépourvu de java.instrument.
- Lecture réelle de l'URL checkzps fournie, avec uquery et le mot de passe du fichier Freepool existant :13416 lignes annoncées,13416 lignes lues,13416 TC uniques validés. Aucun mot de passe ni numéro TC affiché par cette vérification. Aucun fichier de données N4 incorporé dans le livrable.
- Le schéma n'a pas été installé et le job n'a pas été exécuté contre le SQL Server de production. La recette restante porte sur l'installation SQL, les permissions/verrous/collations SQL Server et la première publication sur208.
- Le Freepool DB2 existant et l'application Zenata déployée n'ont pas été modifiés par ce lot. Le futur contrôle des restitutions dans Zenata reste à raccorder au référentiel et à ses correspondances de line operators.

Le pilote SQL Server13.4.0.jre11 a été repris du cache DBeaver local existant après le blocage réseau du téléchargement d'un autre pilote. Les dépendances Spring proviennent du runtime Freepool fourni ; les licences embarquées restent présentes. Les builds Maven ultérieurs utilisent les versions fixées dans pom.xml et doivent passer les mêmes contrôles.

## Correctif1.0.2

L'echec51200 du journal utilisateur correspond au verrou demande avant l'ouverture effective de la transaction implicite JDBC. Une lecture reelle de dbo.navis_reference_schema precede maintenant sp_getapplock. Le resultat du verrou est lu explicitement et ses codes negatifs sont distingues. Aucun BEGIN imbrique ni commit partiel ajoute.

47 assertions passent. Le nouveau test utilise un adaptateur JDBC simulant la branche Microsoft au-dessus de H2 pour imposer une lecture reelle avant le verrou, verifier l'ordre, puis injecter un echec ulterieur et observer le rollback. Il ne constitue pas un essai natif de sp_getapplock sur SQL Server. Le JAR et les routes/diagnostics ont aussi passe le banc local. La premiere publication native sur208 reste a confirmer.

Sources du comportement transactionnel : [Microsoft, transactions implicites](https://learn.microsoft.com/en-us/sql/t-sql/statements/set-implicit-transactions-transact-sql) et [Microsoft, sp_getapplock](https://learn.microsoft.com/en-us/sql/relational-databases/system-stored-procedures/sp-getapplock-transact-sql).
