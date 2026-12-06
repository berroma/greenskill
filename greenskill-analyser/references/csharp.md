# C# / .NET

Une section par règle de `scan.mjs` : ce qui est gaspillé, l'avant/après, puis les pièges qui changeraient le comportement. Lire seulement la section des règles signalées. Décor des exemples : un logiciel de gestion locative (baux, quittances, lots, locataires), avec SQL Server, EF Core, ADO.NET, Dapper et des services web. **GCIxx** : identifiant de la règle Creedengo (ex-ecoCode, Green Code Initiative) équivalente, quand elle existe.

Sommaire : cs-str-concat-loop · cs-sql-loop · cs-repo-loop · cs-http-loop · cs-httpclient-new · cs-linq-loop · cs-multiple-enumeration · cs-loop-invariant-call · cs-elementat-loop · cs-orderby-where · cs-ef-full-table · cs-tolist-chain · cs-count-any · cs-export-in-memory · cs-xmlserializer-leak · cs-reflection-loop · cs-sync-over-async · cs-sql-concat · cs-regex-loop · cs-tolower-compare · cs-boxing-collection · cs-gc-collect · cs-disposable · cs-file-loop · cs-sleep-loop · sql-select-star · Mesurer

## cs-str-concat-loop

**GCI75** « Don't concatenate strings in loops ». `string` est immuable : `s += x` recopie toute la chaîne à chaque tour, O(n²) en temps et en mémoire (et des allocations sur le tas des gros objets au-delà de 85 Ko). C'est le premier exemple du défi.

```csharp
// avant : relevé de 10 000 quittances
string csv = "";
foreach (var q in quittances) csv += q.Reference + ";" + q.Montant + "\n";
// après
var sb = new StringBuilder(quittances.Count * 32);
foreach (var q in quittances) sb.Append(q.Reference).Append(';').Append(q.Montant).Append('\n');
string csv = sb.ToString();
```

Pièges : GCI75 dit de l'ignorer sous cinq concaténations, et c'est juste : ne pas corriger une boucle qui fait trois tours. `Append(decimal)` formate avec la culture courante, comme la concaténation : même résultat. `string.Join` n'ajoute pas de séparateur final : vérifier le dernier caractère et la liste vide. Déjà écarté par le détecteur : une chaîne (ou l'objet qui la porte, `release.Title`) créée dans la boucle, qui repart de zéro à chaque tour.

## cs-sql-loop

**GCI72** « Don't execute SQL queries in loops ». Une requête par élément (N+1) : N allers-retours réseau, N exécutions côté SQL Server, N transactions implicites. C'est le schéma le plus coûteux d'une application de gestion.

```csharp
// avant (EF Core) : un SELECT par locataire, puis un SaveChanges par locataire
foreach (var l in locataires)
{
    var bail = _context.Baux.FirstOrDefault(b => b.LocataireId == l.Id);
    bail.Relance = true;
    _context.SaveChanges();
}
// après : une requête, une seule sauvegarde (EF Core regroupe les UPDATE par lots)
var ids = locataires.Select(l => l.Id).ToList();
var baux = await _context.Baux.Where(b => ids.Contains(b.LocataireId)).ToListAsync();
foreach (var bail in baux) bail.Relance = true;
await _context.SaveChangesAsync();
// ou, sans charger les entités (EF Core 7+) : un seul UPDATE côté serveur
await _context.Baux.Where(b => ids.Contains(b.LocataireId)).ExecuteUpdateAsync(s => s.SetProperty(b => b.Relance, true));
```

```csharp
// avant (ADO.NET) : un UPDATE par ligne
foreach (var id in ids) { cmd.Parameters["@id"].Value = id; cmd.ExecuteNonQuery(); }
// après : une instruction ensembliste (SQL Server 2016+)
cmd.CommandText = "UPDATE Quittance SET Envoyee = 1 WHERE Id IN (SELECT value FROM OPENJSON(@ids))";
cmd.Parameters.AddWithValue("@ids", JsonSerializer.Serialize(ids));
cmd.ExecuteNonQuery();
// insertions en masse : SqlBulkCopy ou un paramètre table (TVP)
```

Pièges :
- `FirstOrDefault` garde **le premier** : avec plusieurs baux par locataire, regrouper (`GroupBy(b => b.LocataireId).Select(g => g.First())`) et garder le même ordre qu'avant (sans `OrderBy`, « le premier » n'était déjà pas garanti par SQL : le signaler).
- `ids.Contains` : avant EF Core 8, chaque liste différente produit un texte SQL différent (un plan par taille de liste) et SQL Server limite une requête à 2 100 paramètres ; découper par paquets de 1 000. EF Core 8+ passe la liste en un seul paramètre JSON.
- Un `SaveChanges` unique = une seule transaction : si le traitement d'origine validait élément par élément exprès (lot reprenable), garder des paquets (par exemple 500) et le dire.
- Un élément absent : l'ancien code levait peut-être une `NullReferenceException` ; ne pas la transformer en silence sans le signaler.
- Non signalé par le détecteur, à lire quand même si la boucle est longue : les boucles `while` et `do` (pagination, nouvelles tentatives) ; il ne signale que les boucles qui parcourent une collection (`foreach`, `for` jusqu'à `Count`, callbacks LINQ). Une chaîne `.Where(…).ExecuteDelete()` refermée sur sa ligne n'est pas une boucle.

## cs-repo-loop

Même famille que GCI72 : `_bailRepository.GetById(id)` ou `GetXxxByIdAsync` dans une boucle cache souvent une requête par élément. À confirmer en lisant le dépôt appelé : si la méthode lit un cache mémoire (nopCommerce, par exemple, met certaines entités en cache), ce n'est pas un N+1, c'est un faux positif à écarter. Correctif : une méthode de dépôt qui charge par lot (`GetByIdsAsync(ids)`), puis un `Dictionary` pour retrouver chaque élément.

## cs-http-loop

Le second exemple du défi : un appel de service web par élément. Creedengo n'a pas de règle C# pour ce cas ; celle-ci le couvre.

```csharp
// avant : une estimation demandée par lot, en série
foreach (var lot in lots)
    lot.Estimation = await _http.GetFromJsonAsync<decimal>($"/api/estimations/{lot.Id}");
// après, si le service a un point d'accès groupé : une seule requête
var estimations = await _http.PostAsJsonAsync("/api/estimations/lot", lots.Select(l => l.Id));
// sinon : mettre en cache ce qui ne change pas, ne demander que ce qui manque
```

Pièges : paralléliser (`Task.WhenAll`, `Parallel.ForEachAsync` avec `MaxDegreeOfParallelism`) réduit le temps d'attente mais **pas** le nombre de requêtes, donc pas l'énergie : le dire honnêtement, ne pas le présenter comme un gain écologique. Respecter les limites de débit du service, l'ordre des appels quand il compte, et la gestion d'erreur d'origine (un échec arrêtait-il la boucle ?). Faux positifs fréquents sur le corpus : une boucle de repli qui sort au premier succès, un envoi SMTP (`SmtpClient`, MailKit : écarté par le détecteur), une API cible sans point d'entrée groupé (rien à corriger, le dire).

## cs-httpclient-new

`new HttpClient()` à chaque appel : chaque instance ouvre ses propres connexions TCP/TLS (poignée de main refaite à chaque fois), qui restent en TIME_WAIT après `Dispose` ; sous charge, les ports s'épuisent. Correctif : `IHttpClientFactory` (`services.AddHttpClient<EstimationClient>()`) en ASP.NET Core, ou une instance `static readonly` avec `new SocketsHttpHandler { PooledConnectionLifetime = TimeSpan.FromMinutes(2) }` pour suivre les changements DNS. Pièges : `DefaultRequestHeaders` deviennent partagés entre appels : passer les en-têtes propres à une requête dans un `HttpRequestMessage`. Une instance créée une fois dans le constructeur d'un service singleton est correcte : faux positif.

## cs-linq-loop

`liste.Contains(x)`, `FirstOrDefault(...)`, `Any(...)`, `Where(...)` sur une `List` dans une boucle : O(n × m). Avec 5 000 locataires et 20 000 quittances, 100 millions de comparaisons.

```csharp
// avant
foreach (var q in quittances)
    q.Locataire = locataires.FirstOrDefault(l => l.Id == q.LocataireId);
// après : index construit une fois ; le premier gagne, comme FirstOrDefault
var parId = new Dictionary<int, Locataire>();
foreach (var l in locataires) parId.TryAdd(l.Id, l);
foreach (var q in quittances) q.Locataire = parId.GetValueOrDefault(q.LocataireId);
```

Pièges : `ToDictionary` lève une exception sur une clé en double (d'où `TryAdd`, qui garde le premier) ; comparaison de chaînes sensible à la casse ou non (passer `StringComparer.OrdinalIgnoreCase` si l'ancien code l'était) ; une liste de trois éléments ne vaut pas un index. Déjà écarté par le détecteur : un `HashSet`, un `Dictionary` ou une chaîne déclarés dans le fichier, une requête EF ou une chaîne `IQueryable` (traduite en SQL `IN`, ou signalée par cs-sql-loop), `First()`/`Any()` sans prédicat, et la petite collection propre à chaque élément (`bail.Lignes.Any(…)` dans `foreach (var bail in baux)` : le travail total reste linéaire).

## cs-multiple-enumeration

Un `IEnumerable<T>` parcouru deux fois rejoue tout son calcul : avec EF Core (un `IQueryable` passé comme `IEnumerable`), **chaque parcours relance la requête SQL** ; avec un `Select` paresseux, chaque parcours recalcule tout.

```csharp
// avant : deux requêtes SQL si locataires vient d'EF
public void Relancer(IEnumerable<Locataire> locataires)
{
    if (!locataires.Any()) return;
    foreach (var l in locataires) Envoyer(l);
}
// après : matérialiser une fois
public void Relancer(IEnumerable<Locataire> locataires)
{
    var liste = locataires as IReadOnlyCollection<Locataire> ?? locataires.ToList();
    if (liste.Count == 0) return;
    foreach (var l in liste) Envoyer(l);
}
```

Piège : si la séquence est énorme ou volontairement en flux (lecture d'un gros fichier), `ToList()` la charge entière en mémoire ; préférer alors un seul parcours qui fait les deux choses.

## cs-loop-invariant-call

**GCI69** « Don't call loop invariant functions in loop conditions ». `for (int i = 0; i < quittances.Count(); i++)` réévalue `Count()` à chaque tour ; sur un `IEnumerable`, c'est un parcours complet par tour, donc O(n²). Correctif : calculer la borne une fois (`var n = liste.Count;`) ou `foreach`. Piège : si la collection change pendant la boucle, la borne figée change le comportement.

## cs-elementat-loop

**GCI87** « Use collection indexer ». `sequence.ElementAt(i)` dans une boucle reparcourt la séquence depuis le début à chaque tour quand ce n'est pas une `IList<T>` : O(n²). Correctif : `foreach`, ou matérialiser une fois en `List<T>` et indexer `liste[i]`.

## cs-orderby-where

**GCI91** « Use Where before OrderBy ». Trier puis filtrer trie aussi les éléments qui seront jetés (O(n log n) sur tout). `quittances.Where(q => q.Impayee).OrderBy(q => q.Echeance)` : même résultat, moins de travail (le tri de LINQ est stable, l'ordre relatif est conservé). Sur une requête EF, SQL Server réordonne déjà : gain surtout en mémoire.

## cs-ef-full-table

`_context.Quittances.ToList()` rapatrie toute la table (toutes les colonnes, suivies par le change tracker) avant tout filtre. Correctif : filtrer et projeter côté SQL, et ne pas suivre ce qu'on ne modifie pas :

```csharp
var impayees = await _context.Quittances.AsNoTracking()
    .Where(q => q.Solde > 0)
    .Select(q => new { q.Id, q.Reference, q.Solde })
    .ToListAsync();
```

Piège : une table de référence de 20 lignes (types de bail) chargée une fois au démarrage est normale : faux positif.

## cs-tolist-chain

`.ToList().Where(...)` matérialise tout avant de filtrer ; avec EF, toute la table est rapatriée puis filtrée en mémoire. Filtrer d'abord, `ToList()` à la fin. Piège EF : certaines expressions ne se traduisent pas en SQL (EF lève alors une exception) ; vérifier que la requête s'exécute.

## cs-count-any

`.Count() > 0` parcourt toute la séquence ; `.Any()` s'arrête au premier élément et devient un `EXISTS` en SQL. Sur une `List`, la propriété `.Count` suffit.

## cs-export-in-memory

Export de quittances en CSV ou en Excel construit dans un `MemoryStream`, puis `ToArray()` : le fichier existe deux fois en mémoire (tampon + copie), sur le tas des gros objets, et tout l'export attend la dernière ligne avant d'envoyer le premier octet.

```csharp
// avant
var ms = new MemoryStream();
using (var w = new StreamWriter(ms, leaveOpen: true)) foreach (var q in _context.Quittances.ToList()) w.WriteLine(Ligne(q));
return File(ms.ToArray(), "text/csv", "quittances.csv");
// après : en flux, ligne par ligne, sans charger la table
Response.ContentType = "text/csv";
await using var w = new StreamWriter(Response.Body);
await foreach (var q in _context.Quittances.AsNoTracking().AsAsyncEnumerable()) await w.WriteLineAsync(Ligne(q));
```

Pièges : en flux, la longueur n'est plus connue d'avance (envoi par morceaux) et une erreur au milieu ne peut plus changer le code HTTP ; garder le `MemoryStream` pour un petit fichier ou quand l'appelant a besoin d'un tableau d'octets.

## cs-xmlserializer-leak

Les constructeurs de `XmlSerializer` autres que `(Type)` et `(Type, string)` génèrent une assemblée temporaire **à chaque appel**, qui n'est jamais déchargée : la mémoire du processus grossit à chaque échange XML (documenté par Microsoft, section « Dynamically generated assemblies »). Correctif : créer le sérialiseur une fois.

```csharp
private static readonly XmlSerializer QuittanceXml = new(typeof(Quittance), new XmlRootAttribute("Quittance"));
```

## cs-reflection-loop

`GetType().GetProperties()`, `GetCustomAttributes()` ou `Activator.CreateInstance` à chaque ligne d'un export ou d'un mapping : la réflexion coûte des centaines de fois un accès direct. Correctif : mettre en cache par type (`static readonly PropertyInfo[]`, `ConcurrentDictionary<Type, …>`), ou un délégué compilé une fois.

## cs-sync-over-async

`.Result`, `.Wait()` ou `GetAwaiter().GetResult()` sur une tâche bloquent un thread du pool pendant toute l'attente (une requête SQL, un appel réseau). Sous charge, le pool manque de threads, en crée d'autres (environ 1 Mo de pile chacun) et les temps de réponse s'envolent ; en ASP.NET classique ou en WinForms, risque d'interblocage. Correctif : `await` de bout en bout. Piège : changer la signature d'une méthode publique en `async Task` impose de modifier ses appelants ; dans un `Main` ou un test très ancien, l'attente synchrone peut être voulue.

## cs-sql-concat

SQL Server met en cache un plan d'exécution **par texte de requête**. Une requête construite par concaténation de valeurs (`"... WHERE Ville = '" + ville + "'"`) produit un texte différent par valeur : une compilation de plus à chaque fois (du CPU serveur) et un cache de plans rempli de requêtes à usage unique. C'est aussi une injection SQL possible.

```csharp
// après : requête paramétrée, un seul plan réutilisé
cmd.CommandText = "SELECT Id, Nom FROM Locataire WHERE Ville = @ville";
cmd.Parameters.Add("@ville", SqlDbType.NVarChar, 100).Value = ville;
// Dapper : connection.Query<Locataire>(sql, new { ville }) ; EF : FromSqlInterpolated($"... {ville}") est paramétré
```

Faux positif à écarter : concaténer un **nom de table ou de schéma** venu de la configuration (Hangfire, Quartz.NET le font) donne un texte constant par installation : le plan est réutilisé.

## cs-regex-loop

Regex construite à chaque tour : analyse du motif et allocations répétées. C# : champ `static readonly Regex` avec `RegexOptions.Compiled`, ou `[GeneratedRegex]` (.NET 7+, compilé à la construction du projet). Les méthodes statiques `Regex.IsMatch` utilisent un petit cache (15 motifs par défaut) : gain plus faible.

## cs-tolower-compare

`a.ToLower() == b.ToLower()` alloue deux copies des chaînes pour une simple comparaison. Correctif : `string.Equals(a, b, StringComparison.OrdinalIgnoreCase)` ou `a.Contains(b, StringComparison.OrdinalIgnoreCase)`. Piège : `ToLower()` sans argument suit la culture courante (le « i » turc) ; `OrdinalIgnoreCase` ne la suit pas. Pour des codes, des identifiants ou des extensions de fichier, c'est ce qu'on veut ; pour du texte affiché, garder la culture (`StringComparison.CurrentCultureIgnoreCase`).

## cs-boxing-collection

`ArrayList` et `Hashtable` stockent des `object` : chaque `int`, `decimal` ou `DateTime` ajouté est « boxé » (une allocation sur le tas) puis converti à la lecture. Correctif : `List<T>`, `Dictionary<TKey, TValue>`. Piège : du code qui mélange les types dans la même liste (rare, mais à vérifier).

## cs-gc-collect

**GCI86** « GC.Collect should not be called ». Forcer une collecte complète met en pause et parcourt tout le tas, et défait l'ajustement automatique du ramasse-miettes. Le retirer, sauf mesure qui prouve le contraire (outil de diagnostic, fin d'un traitement par lots qui libère un énorme graphe juste avant une longue attente : le dire).

## cs-disposable

Une connexion, une commande, un flux ou un fichier ouvert sans `using` reste ouvert jusqu'au passage du ramasse-miettes : connexions SQL qui manquent dans le pool, fichiers verrouillés. Correctif : `using var cnx = new SqlConnection(...)` ou `await using`. Piège : une ressource renvoyée à l'appelant ou rangée dans un champ ne doit pas être libérée ici.

## cs-file-loop

`File.Exists`, `File.ReadAllText` ou `File.AppendAllText` dans une boucle : un accès disque (ouverture, fermeture) par tour. Lire une fois et mettre en cache ; pour écrire un journal ligne à ligne, un seul `StreamWriter` ouvert avant la boucle.

## cs-sleep-loop

`Thread.Sleep` dans une boucle d'attente (scrutation d'un dossier, d'une file, d'un statut) : un thread immobilisé et des réveils inutiles. Préférer un événement (`FileSystemWatcher`, file de messages), un `PeriodicTimer` avec `await`, ou au minimum `await Task.Delay` pour libérer le thread.

## sql-select-star

`SELECT *` rapatrie toutes les colonnes (y compris des `varbinary` ou du texte long) et empêche SQL Server d'utiliser un index couvrant. Nommer les colonnes utiles ; avec EF, projeter avec `Select`.

## Mesurer

- **BenchmarkDotNet** avec `[MemoryDiagnoser]` : temps et octets alloués par appel, avant et après, dans le même projet de test.
- **Requêtes** : compter les allers-retours (journal EF Core `LogTo`, SQL Server Profiler ou Extended Events) ; c'est souvent le chiffre qui parle le plus (« 5 001 requêtes → 2 »).
- **Côté serveur** : `SET STATISTICS IO, TIME ON`, Query Store ; `dotnet-counters` pour le ramasse-miettes, le pool de threads et la mémoire.
- Le protocole général et le point d'équilibre sont dans `mesure.md`. Sur la machine de l'équipe, le SDK .NET n'est pas installé : aucun gain C# n'y a été mesuré, ceux du rapport sont estimés et marqués comme tels.
