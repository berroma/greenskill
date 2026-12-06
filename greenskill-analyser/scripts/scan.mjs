#!/usr/bin/env node
// GreenSkill : repérage rapide des anti-patterns, sans IA et sans dépendance.
// Le modèle ne lit ensuite que les lignes signalées : c'est ce qui rend le skill sobre.
//
// Usage : node scan.mjs [chemins…] [--stdin | --code cs] [--min low|medium|high] [--max N] [--json] [--all]
//   --stdin : lit la liste des fichiers sur l'entrée standard
//             (ex. « git diff --name-only HEAD | node scan.mjs --stdin » pour les seuls fichiers modifiés)
//   --code  : lit un extrait de code sur l'entrée standard, dans le langage donné (cs, js, py, java, php)
//   --all   : inclut tests, benchmarks, exemples et docs (ignorés par défaut : ils ne tournent pas en production)
// Importable : scanText(), scanPaths(), formatReport() servent aussi au banc d'essai sur le corpus et aux tests.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, extname, relative, resolve, basename, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';

export const SEV_RANK = { low: 1, medium: 2, high: 3 };

// ---------- fichiers ----------
const IGNORED_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', 'out', '.next', '.nuxt', '.svelte-kit', 'coverage',
  'vendor', '__pycache__', '.venv', 'venv', 'env', 'target', 'bin', 'obj', '.turbo', '.cache',
  '.idea', '.vscode', '.claude', 'site-packages', '.pytest_cache', '.mypy_cache', 'migrations',
  'third_party', 'thirdparty', 'third-party', 'bower_components', 'packages-lock',
]);
export const LANG_BY_EXT = {
  '.js': 'js', '.mjs': 'js', '.cjs': 'js', '.jsx': 'js', '.ts': 'js', '.tsx': 'js', '.mts': 'js', '.cts': 'js',
  '.vue': 'js', '.svelte': 'js',
  '.py': 'py', '.cs': 'cs', '.java': 'java', '.kt': 'java', '.php': 'php',
};
const ASSET_EXT = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.bmp', '.tif', '.tiff', '.webp', '.avif',
  '.glb', '.gltf', '.hdr', '.exr', '.mp4', '.mov', '.webm', '.wav', '.mp3', '.ogg', '.ttf', '.otf', '.woff',
]);
const MAX_FILE_BYTES = 1_000_000;
const NON_PROD_DIRS = new Set([
  'test', 'tests', '__tests__', '__mocks__', 'spec', 'specs', 'e2e', 'fixtures', '__fixtures__', 'testing', 'testdata',
  'benchmark', 'benchmarks', 'bench', 'example', 'examples', 'docs', 'doc', 'demo', 'demos', 'stories',
]);
// Projets de test .NET (« Nop.Tests », « Squidex.Core.UnitTests ») et dossiers « IntegrationTests ».
const NON_PROD_DIR_RE = /[._-](tests?|specs?|benchmarks?)$/i;
const NON_PROD_DIR_CAMEL = /[a-z](Tests?|Specs?|Benchmarks?)$/;
const NON_PROD_FILE = /\.(test|spec|bench|stories)\.[cm]?[jt]sx?$|(^|[\\/])(test_[^\\/]*|[^\\/]*_test)\.py$|Tests?\.cs$|Test\.java$/;
// Code généré : on ne le corrige pas à la main.
const GENERATED_FILE = /\.(designer|g|g\.i|generated)\.cs$|AssemblyInfo\.cs$|\.min\.[cm]?js$|\.d\.[cm]?ts$|\.(bundle|chunk)\.js$/i;

export function isNonProdDir(name) {
  return NON_PROD_DIRS.has(name.toLowerCase()) || NON_PROD_DIR_RE.test(name) || NON_PROD_DIR_CAMEL.test(name);
}

function isIgnoredDir(p) {
  const name = basename(p);
  if (IGNORED_DIRS.has(name.toLowerCase())) return true;
  // bibliothèques front copiées dans un projet ASP.NET (jquery, bootstrap…)
  return name.toLowerCase() === 'lib' && basename(dirname(p)).toLowerCase() === 'wwwroot';
}

export function listFiles(paths, { all = false } = {}) {
  const roots = new Set(paths.map((q) => resolve(q)));
  const out = [];
  const walk = (p) => {
    let st;
    try { st = statSync(p); } catch { return; }
    if (st.isDirectory()) {
      const isRoot = roots.has(resolve(p));
      if (!isRoot && (isIgnoredDir(p) || (!all && isNonProdDir(basename(p))))) return;
      for (const e of readdirSync(p)) walk(join(p, e));
    } else if (all || !NON_PROD_FILE.test(p)) out.push({ path: p, size: st.size });
  };
  for (const p of paths) walk(p);
  return out;
}

// ---------- règles ----------
// ctx : 'any' partout ; 'hot' dans une boucle, un callback d'itération ou une boucle d'image ;
//       'loop' seulement dans for/while (pas .map) ; 'frame' seulement dans useFrame/rAF ;
//       'nested' : 'hot' mais pas sur la ligne d'en-tête elle-même (vraie imbrication).
// raw : tester la ligne brute (chaînes comprises), sinon la ligne nettoyée (chaînes vidées, commentaires ôtés).
// ref : fichier de references/ à charger. gci : règle Creedengo (ex-ecoCode) équivalente, quand elle existe.
const R = (id, langs, sev, res, ctx, re, msg, ref, extra = {}) => ({ id, langs, sev, res, ctx, re, msg, ref, ...extra });

// Python : faux positifs relevés sur un projet open source (testhunch) et écartés ici, sans IA.
// - « if x in conteneur » n'est pas une recherche lente quand le conteneur est un dictionnaire ou un ensemble ;
// - « tampon += b'…' » n'est pas une concaténation coûteuse quand le tampon est un bytearray.
const PY_HASH_VALUE = String.raw`(?:\{|(?:set|dict|frozenset|defaultdict|Counter|OrderedDict)\s*\()`;
const PY_HASH_TYPE = String.raw`(?:dict|set|frozenset|Dict|Set|FrozenSet|Mapping|MutableMapping|AbstractSet|defaultdict|Counter)\b`;
function pyConstantLookup(code, i) {
  const m = /\bin\s+([a-z_]\w*)\s*:/.exec(code[i]);
  if (!m) return false;
  const assigned = new RegExp(String.raw`\b${m[1]}\s*(?::[^=]*)?=\s*${PY_HASH_VALUE}`);
  const annotated = new RegExp(String.raw`\b${m[1]}\s*:\s*${PY_HASH_TYPE}`);
  return code.some((line) => assigned.test(line) || annotated.test(line));
}
function pyBytearrayAppend(code, i) {
  const m = /\b([a-z_]\w*)\s*\+=/.exec(code[i]);
  return !!m && code.some((line) => new RegExp(String.raw`\b${m[1]}\s*(?::[^=]*)?=\s*bytearray\s*\(`).test(line));
}

// C# : « x.Contains(y) » dans une boucle n'est pas un O(n²) quand x est un HashSet, un Dictionary ou une chaîne.
const CS_HASH_TYPES = 'HashSet|ISet|IReadOnlySet|FrozenSet|ImmutableHashSet|SortedSet|Dictionary|IDictionary|IReadOnlyDictionary|ConcurrentDictionary|FrozenDictionary|ImmutableDictionary|SortedDictionary|Lookup|ILookup|string|String';
function csHashLookup(code, i) {
  const m = /(\w+)\s*\??\.\s*(Contains|FirstOrDefault|First|Any|Where|Count|SingleOrDefault|IndexOf)\s*\(/.exec(code[i]);
  if (!m) return false;
  const name = m[1];
  const declared = new RegExp(String.raw`\b(${CS_HASH_TYPES})\b(<[^;]*>)?\??\s+${name}\b`);
  const built = new RegExp(String.raw`\b${name}\s*=\s*(new\s+(${CS_HASH_TYPES})\b|[^;]*\.To(HashSet|Dictionary|FrozenSet|FrozenDictionary|Lookup|ImmutableHashSet)\s*\()`);
  return code.some((line) => declared.test(line) || built.test(line));
}

const CS_SQL = String.raw`\.(ExecuteReader|ExecuteScalar|ExecuteNonQuery|ExecuteXmlReader)(Async)?\s*\(|\.SaveChanges(Async)?\s*\(|\.(FromSqlRaw|FromSqlInterpolated|ExecuteSqlRaw|ExecuteSqlInterpolated|ExecuteSqlRawAsync|ExecuteSqlInterpolatedAsync|ExecuteUpdate|ExecuteUpdateAsync|ExecuteDelete|ExecuteDeleteAsync)\s*\(`;
const CS_DAPPER = String.raw`\b\w*(conn|Conn|connection|Connection|cnn|db|Db)\w*\s*\.\s*(Query|QueryAsync|QueryFirst|QueryFirstOrDefault|QueryFirstOrDefaultAsync|QuerySingle|QuerySingleOrDefault|QuerySingleOrDefaultAsync|QueryMultiple|Execute|ExecuteAsync|ExecuteScalar|ExecuteScalarAsync)\b`;
const CS_EF_QUERY = String.raw`\b_?\w*(context|Context|dbContext|DbContext|db|Db|uow|UnitOfWork)\s*\.\s*(Set<[\w.]+>\(\)|\w+)\s*\.\s*(Where|First|FirstOrDefault|Single|SingleOrDefault|Any|Count|ToList|ToArray|Find|Include|AsNoTracking)\w*\s*\(`;

// Une requête EF (« _context.Baux.FirstOrDefault(…) ») est signalée par cs-sql-loop, pas comme une recherche en mémoire.
const CS_EF_QUERY_RE = new RegExp(CS_EF_QUERY);
// Chaîne fluide sur plusieurs lignes qui part d'un DbContext ou d'un IQueryable : traduite en SQL (IN, EXISTS), pas une boucle.
const CS_QUERYABLE = /\b_?\w*(context|Context|dbContext|DbContext|db|Db)\s*\.\s*(Set<[\w.]+>\(\)|\w+)\s*(\.|$)|AsQueryable\s*\(|IQueryable<|DbSet<|\bfrom\s+\w+\s+in\s+_?\w*(context|Context|db|Db)\b/;
function csQueryableChain(code, i) {
  let k = i;
  while (k > 0 && k > i - 8 && code[k].trim().startsWith('.')) k--;
  return CS_QUERYABLE.test(code.slice(k, i + 1).join(' '));
}

// Variables d'itération des boucles et callbacks englobants (foreach (var bail in baux), b => …, for (const x of xs)).
const LOOP_DECL = /\b(?:foreach|for)\s*\(([^)]*?)\s(?:in|of|:)\s/; // « : » : for (Order o : orders) en Java
const LAMBDA_ONE = /(\w+)\s*=>/g;
const LAMBDA_MANY = /\(([\w\s,]*)\)\s*=>/g;
function iterationVars(code, ctx, i) {
  const vars = new Set();
  for (const k of [...ctx.heads, i]) {
    const line = code[k] ?? '';
    const m = LOOP_DECL.exec(line);
    if (m) for (const t of m[1].split(/[^\w]+/)) if (t) vars.add(t);
    for (const x of line.matchAll(LAMBDA_ONE)) vars.add(x[1]);
    for (const x of line.matchAll(LAMBDA_MANY)) for (const t of x[1].split(/[^\w]+/)) if (t) vars.add(t);
  }
  return vars;
}

// « bail.Lignes.Any(…) » dans « foreach (var bail in baux) » : chaque élément parcourt sa propre petite collection,
// le travail total reste linéaire. Ce n'est pas une recherche dans une collection partagée.
function perElementReceiver(code, i, ctxs, methods) {
  const re = new RegExp(String.raw`\??\.\s*(${methods})\s*\(`, 'g');
  const c = ctxs[i];
  const vars = iterationVars(code, c, i);
  // ligne d'en-tête hors boucle (« .Where(x => x.Tags.Contains(t)) ») : seul l'intérieur du callback est répété
  const enBoucle = c.active.has('loop') || c.active.has('iter') || c.active.has('frame');
  const text = c.head && !enBoucle ? c.body ?? code[i] : code[i];
  let any = false;
  for (const m of text.matchAll(re)) {
    any = true;
    const root = chainRoot(text, m.index);
    if (!root || !vars.has(root)) return false;
  }
  return any;
}

// Premier identifiant de la chaîne qui finit en « end » : « o.getLines().contains » → « o ».
// Parcours à reculons, en sautant les parenthèses et crochets équilibrés.
function chainRoot(s, end) {
  let k = end;
  let depth = 0;
  while (k > 0) {
    const ch = s[k - 1];
    if (ch === ')' || ch === ']') depth++;
    else if (ch === '(' || ch === '[') { if (depth === 0) break; depth--; }
    else if (depth === 0 && !/[\w$.?]/.test(ch)) break;
    k--;
  }
  return /^[A-Za-z_$][\w$]*/.exec(s.slice(k))?.[0];
}

const CS_LOOKUPS = 'Contains|FirstOrDefault|First|Any|Where|Count|SingleOrDefault|Single|LastOrDefault|IndexOf';
function csInMemoryOk(code, i, ctxs) {
  return CS_EF_QUERY_RE.test(code[i]) || csHashLookup(code, i) || csQueryableChain(code, i) || perElementReceiver(code, i, ctxs, CS_LOOKUPS);
}

// « var ligne = ""; ligne += … » déclarée dans la boucle : la chaîne repart de zéro à chaque tour, elle ne grossit pas.
// Idem pour « release.Title += … » quand l'objet « release » est créé dans la boucle.
function csConcatLocal(code, i, ctxs) {
  const m = /\b([\w.]+)\s*\+=/.exec(code[i]) ?? /\b(\w+)\s*=\s*\1\s*\+/.exec(code[i]);
  const start = ctxs[i].loopStart;
  const root = m?.[1].split('.')[0];
  if (!root || start === null) return false;
  const decl = new RegExp(String.raw`\b(var|string|String|[A-Z]\w*)\s+${root}\s*=`);
  for (let k = start + 1; k < i; k++) if (decl.test(code[k])) return true;
  return false;
}

// SmtpClient (System.Net.Mail, MailKit) : envoyer N courriels sur une connexion ouverte n'est pas un appel web groupable.
function csSmtpSend(code, i) {
  return /\.Send(Async)?\s*\(/.test(code[i]) && code.some((l) => /\bMailKit\b|\bSmtpClient\b|System\.Net\.Mail\b/.test(l));
}

// L'appel ouvert sur la ligne d'en-tête se referme-t-il sur la même ligne ? (« .Where(b => b.Archive).ExecuteDelete() »)
function closesOnLine(line, idx) {
  const open = line.indexOf('(', idx);
  if (open === -1) return false;
  let d = 0;
  for (let k = open; k < line.length; k++) {
    if (line[k] === '(') d++;
    else if (line[k] === ')' && --d === 0) return true;
  }
  return false;
}

export const RULES = [
  // --- JavaScript / TypeScript ---
  // await de lecture de flux, d'attente ou d'itérateur : séquentiel par nature, pas un N+1.
  R('js-await-loop', ['js'], 'high', 'Réseau/E-S', 'loop', /\bawait\b/, 'await séquentiel dans une boucle : N allers-retours au lieu d\'un lot ou de Promise.all', 'js-ts', { skipHeader: /\bfor\s+await\b/, unless: /\bawait\s+([\w.]+\.)?(read|next|sleep|delay|wait\w*|setTimeout|setImmediate|nextTick|tick|once|lock|acquire)\s*\(|\bawait\s+new\s+Promise\b|\bawait\s+(null|undefined|Promise\.resolve\(\s*\))/ }),
  R('js-net-loop', ['js'], 'high', 'Réseau/E-S', 'hot', /(?<![\w.])fetch\s*\(|\baxios(\.(get|post|put|patch|delete|head|request))?\s*\(|\b(ky|got)(\.(get|post|put|patch|delete))?\s*\(|\.from\s*\(\s*(['"`])\s*\6\s*\)\s*\.(select|insert|update|upsert|delete)\b|\bsupabase\s*\.\s*(from|rpc)\s*\(|\.(findOne|findById|findUnique|findFirst|findMany)\s*\(|\b(db|pool|knex|sql|prisma)\.(query|execute|\$queryRaw)\s*\(/, 'appel réseau ou base de données dans une boucle (N+1)', 'js-ts', { unless: /^\s*(async\s+)?fetch\s*\([^)]*\)\s*\{/ }),
  R('js-sync-io-loop', ['js'], 'high', 'E-S', 'hot', /\b(readFileSync|writeFileSync|appendFileSync|existsSync|statSync|readdirSync)\s*\(/, 'E/S disque synchrone répétée dans une boucle', 'js-ts'),
  // un tableau littéral de quelques constantes (['a', 'b'].includes(x)) n'est pas un O(n²)
  // Recherches linéaires en boucle : précision mesurée sur le corpus de 3 à 17 % selon le langage (taille de liste inconnue sans lire le code), d'où « low ».
  R('js-lookup-loop', ['js'], 'low', 'CPU', 'nested', /\.(includes|indexOf|lastIndexOf|find|findIndex|some|filter)\s*\(/, 'recherche linéaire dans une boucle : O(n²), construire un Set/Map une fois', 'js-ts', { unlessCode: /\]\s*\.(includes|indexOf|some)\s*\(|\.(includes|indexOf|lastIndexOf)\s*\(\s*['"`]/, skipIf: (code, i, ctxs) => perElementReceiver(code, i, ctxs, 'includes|indexOf|lastIndexOf|find|findIndex|some|filter') }),
  R('js-sort-loop', ['js'], 'medium', 'CPU', 'nested', /\.(sort|toSorted)\s*\(/, 'tri répété dans une boucle', 'js-ts'),
  R('js-spread-accumulate', ['js'], 'medium', 'CPU/Mémoire', 'hot', /\b(\w+)\s*=\s*[[{]\s*\.\.\.\1\b|\.\.\.(acc|memo|prev|result|res|obj|map|out)\b\s*,/, 'copie de l\'accumulateur à chaque tour (spread) : O(n²) en temps et en mémoire', 'js-ts'),
  R('js-regex-loop', ['js'], 'medium', 'CPU', 'hot', /\bnew\s+RegExp\s*\(/, 'expression régulière recompilée à chaque tour', 'js-ts'),
  R('js-json-clone', ['js'], 'medium', 'CPU/Mémoire', 'any', /JSON\.parse\s*\(\s*JSON\.stringify\s*\(/, 'copie profonde par JSON : coûteuse, souvent inutile', 'js-ts'),
  R('js-str-concat-loop', ['js'], 'low', 'CPU/Mémoire', 'loop', /\w\s*\+=\s*(['"`]|String\s*\()/, 'concaténation de chaînes en boucle (moins grave en JS grâce aux ropes, mais à vérifier sur gros volumes)', 'js-ts'),
  R('js-dom-query-loop', ['js'], 'low', 'Front/CPU', 'hot', /document\.(querySelector(All)?|getElementById|getElementsBy\w+)\s*\(/, 'requête DOM répétée dans une boucle', 'js-ts'),
  R('js-layout-thrash', ['js'], 'medium', 'Front/CPU', 'hot', /\.(offset(Width|Height|Top|Left)|client(Width|Height)|scroll(Top|Height|Width))\b|\.getBoundingClientRect\s*\(|\bgetComputedStyle\s*\(/, 'lecture de mise en page dans une boucle ou à chaque image (layout forcé)', 'js-ts'),
  R('js-console-hot', ['js'], 'low', 'E-S', 'frame', /\bconsole\.(log|debug|info|table)\s*\(/, 'console.log à chaque image', 'js-ts'),
  R('js-heavy-import', ['js'], 'medium', 'Front/bundle', 'any', /(^\s*import\s+(\*\s+as\s+\w+|\w+)\s+from\s+['"](lodash|moment|rxjs|date-fns|@mui\/icons-material|antd|@fortawesome\/[\w-]+)['"])|(require\s*\(\s*['"](lodash|moment)['"]\s*\))/, 'import global d\'une grosse bibliothèque : tout part dans le bundle', 'front-assets', { raw: true }),
  R('js-polling', ['js'], 'low', 'Réseau', 'any', /\bsetInterval\s*\(/, 'minuterie permanente : polling ? (préférer un événement, ou suspendre quand l\'onglet est caché)', 'js-ts'),

  // --- React / three.js / React Three Fiber ---
  R('r3f-alloc-frame', ['js'], 'high', 'Mémoire (GC)', 'frame', /\bnew\s+(THREE\.)?(Vector[234]|Quaternion|Matrix[34]|Euler|Color|Box3|Sphere|Ray|Raycaster|Plane|Object3D|Clock|Frustum)\s*\(/, 'allocation à chaque image : ramasse-miettes et saccades', 'react-three'),
  R('r3f-setstate-frame', ['js'], 'high', 'CPU', 'frame', /(?<![\w.])set[A-Z]\w*\s*\(|\.setState\s*\(/, 'setState à chaque image : re-rendu React 60 fois par seconde', 'react-three'),
  R('r3f-resource-in-render', ['js'], 'medium', 'Mémoire/GPU', 'any', /\bnew\s+(THREE\.)?\w*(Geometry|Material|Texture|TextureLoader|GLTFLoader|WebGLRenderTarget)\s*\(/, 'géométrie/matériau/texture créé dans un composant : recréé à chaque rendu, jamais libéré', 'react-three', { needsIndent: true, inComponent: true, unless: /useMemo|useLoader|useTexture|useGLTF|useState\s*\(\s*\(\)/ }),
  R('r3f-resource-frame', ['js'], 'high', 'Mémoire/GPU', 'frame', /\bnew\s+(THREE\.)?\w*(Geometry|Material|Texture)\s*\(/, 'ressource GPU créée à chaque image', 'react-three'),

  // --- Python ---
  R('py-net-loop', ['py'], 'high', 'Réseau', 'hot', /\b(requests|httpx|session|client|s)\.(get|post|put|patch|delete|request)\s*\(|\burlopen\s*\(/, 'appel HTTP dans une boucle (N+1)', 'python'),
  R('py-db-loop', ['py'], 'high', 'E-S/BD', 'hot', /\b(cursor|cur|conn|db|session|connection)\.(execute|query)\s*\(|\.objects\.(get|filter|all|exclude)\s*\(|\.query\.(get|filter|filter_by)\s*\(/, 'requête base de données dans une boucle (N+1)', 'python'),
  R('py-open-loop', ['py'], 'medium', 'E-S', 'hot', /\bopen\s*\(/, 'fichier ouvert et fermé à chaque tour', 'python'),
  R('py-pandas-loop', ['py'], 'high', 'CPU/Mémoire', 'hot', /\bpd\.concat\s*\(|\.append\s*\(\s*\{|\bdf\w*\.append\s*\(|\.loc\[[^\]]+\]\s*=/, 'DataFrame agrandi dans une boucle : copie complète à chaque tour', 'python'),
  R('py-iterrows', ['py'], 'medium', 'CPU', 'any', /\.(iterrows|itertuples)\s*\(|\.apply\s*\(\s*lambda/, 'itération ligne à ligne sur un DataFrame : vectoriser', 'python'),
  R('py-str-concat-loop', ['py'], 'medium', 'CPU/Mémoire', 'loop', /\w\s*\+=\s*[fbrFBR]*['"]|\b(\w+)\s*=\s*\1\s*\+\s*[fbrFBR]*['"]/, 'concaténation de chaînes en boucle : utiliser une liste puis "".join()', 'python', { skipIf: pyBytearrayAppend }),
  R('py-lookup-loop', ['py'], 'low', 'CPU', 'nested', /\bif\b.*\bin\s+[a-z_]\w*\s*:|\.index\s*\(|\.count\s*\(/, 'test d\'appartenance ou recherche dans une boucle : O(n²) si c\'est une liste', 'python', { skipIf: pyConstantLookup }),
  // « for x in re.findall(…) » : l'appel est fait une seule fois, c'est son résultat qu'on parcourt.
  R('py-regex-loop', ['py'], 'low', 'CPU', 'hot', /\bre\.(compile|match|search|sub|findall|fullmatch|split|finditer)\s*\(/, 'regex dans une boucle : Python garde les derniers motifs en cache, gain faible ; précompiler seulement si la boucle est très chaude', 'python', { unlessCode: /\bin\s+re\.\w+\s*\(/ }),
  R('py-read-all', ['py'], 'low', 'Mémoire', 'any', /\.(readlines|read)\s*\(\s*\)|\.fetchall\s*\(\s*\)/, 'tout charger en mémoire : itérer ou paginer si le volume est grand', 'python'),
  R('py-sleep-poll', ['py'], 'low', 'CPU/Réseau', 'loop', /\btime\.sleep\s*\(|\basyncio\.sleep\s*\(/, 'attente active en boucle (polling)', 'python'),
  R('py-deepcopy-loop', ['py'], 'medium', 'CPU/Mémoire', 'hot', /\bcopy\.deepcopy\s*\(|\bdeepcopy\s*\(/, 'copie profonde dans une boucle', 'python'),

  // --- C# / .NET : les deux exemples du défi, puis les structures d'une application de gestion ---
  R('cs-str-concat-loop', ['cs'], 'high', 'CPU/Mémoire', 'loop', /\w\s*\+=\s*(\$?@?"|[\w.]+\s*\+\s*\$?@?"|[\w.]+\.ToString\s*\()|\b(\w+)\s*=\s*\2\s*\+\s*(\$?@?"|[\w.]+\.ToString\s*\()/, 'concaténation de string en boucle : une nouvelle chaîne à chaque tour, utiliser StringBuilder', 'csharp', { gci: 'GCI75', skipIf: csConcatLocal }),
  R('cs-sql-loop', ['cs'], 'high', 'BD/E-S', 'hot', new RegExp(`${CS_SQL}|${CS_DAPPER}|${CS_EF_QUERY}`), 'requête SQL dans une boucle (N+1) : une requête groupée, ou SaveChanges une fois après la boucle', 'csharp', { gci: 'GCI72', eachOnly: true, unlessCode: /\bin\s+\S+\.(Query|QueryAsync)\b/ }),
  R('cs-http-loop', ['cs'], 'high', 'Réseau', 'hot', /\b_?\w*(client|Client|http|Http)\s*\.\s*(GetAsync|PostAsync|PutAsync|PatchAsync|DeleteAsync|SendAsync|GetStringAsync|GetByteArrayAsync|GetStreamAsync|GetFromJsonAsync|PostAsJsonAsync|PutAsJsonAsync|DownloadString|DownloadStringTaskAsync|DownloadData|UploadString|Execute|ExecuteAsync|ExecuteGetAsync|ExecutePostAsync)\s*[<(]|\bWebRequest\.Create\w*\s*\(/, 'appel de service web dans une boucle : un aller-retour réseau par élément (endpoint groupé, ou Task.WhenAll borné)', 'csharp', { eachOnly: true, skipIf: csSmtpSend }),
  R('cs-repo-loop', ['cs'], 'medium', 'BD/E-S', 'hot', /\b_?\w*(Repository|repository|Repo|repo|Dao|dao)\w*\s*\.\s*(Get|Find|Load|Fetch|Query|Select|Count|Exists|Insert|Update|Delete)\w*\s*[<(]|\.Get\w*ById(Async)?\s*\(/, 'lecture par identifiant ou appel de dépôt dans une boucle : N+1 probable si elle touche la base', 'csharp', { gci: 'GCI72', eachOnly: true }),
  R('cs-httpclient-new', ['cs'], 'medium', 'Réseau', 'any', /\bnew\s+HttpClient\s*\(/, 'new HttpClient() à chaque appel : sockets épuisées, connexions jamais réutilisées (IHttpClientFactory ou instance partagée)', 'csharp', { unless: /\bstatic\b|\breadonly\b/ }),
  // First()/Any()/Count() sans prédicat : coût constant ou un seul passage, pas une recherche.
  R('cs-linq-loop', ['cs'], 'low', 'CPU', 'nested', /\.(Contains|IndexOf)\s*\(|\.(FirstOrDefault|First|Any|Where|Count|SingleOrDefault|Single|LastOrDefault)\s*\(\s*[^)\s]/, 'recherche LINQ dans une boucle : O(n²), indexer une fois avec HashSet/Dictionary', 'csharp', { skipIf: csInMemoryOk, unlessCode: /\bfor\s*\(|\.(Contains|IndexOf)\s*\(\s*["']|StringComparison|\.ToString\(\)\.(Contains|IndexOf)\b/ }),
  R('cs-loop-invariant-call', ['cs'], 'medium', 'CPU', 'any', /\bfor\s*\([^;]*;[^;]*\.(Count|LongCount|ToList|ToArray|Max|Min|Sum)\s*\(/, 'méthode appelée dans la condition du for : réévaluée à chaque tour (Count() parcourt tout)', 'csharp', { gci: 'GCI69' }),
  R('cs-elementat-loop', ['cs'], 'medium', 'CPU', 'hot', /\.ElementAt(OrDefault)?\s*\(/, 'ElementAt(i) dans une boucle : reparcourt la séquence depuis le début, O(n²) ; indexer une liste', 'csharp', { gci: 'GCI87' }),
  R('cs-orderby-where', ['cs'], 'low', 'CPU', 'any', /\.OrderBy(Descending)?\s*\([^()]*(?:\([^()]*\)[^()]*)?\)\s*\.Where\s*\(/, 'tri avant filtrage : trier moins d\'éléments en filtrant d\'abord (Where avant OrderBy)', 'csharp', { gci: 'GCI91' }),
  R('cs-gc-collect', ['cs'], 'medium', 'CPU', 'any', /\bGC\.Collect\s*\(/, 'GC.Collect() forcé : collecte complète coûteuse, le ramasse-miettes sait mieux quand passer', 'csharp', { gci: 'GCI86' }),
  R('cs-regex-loop', ['cs'], 'medium', 'CPU', 'hot', /\bnew\s+Regex\s*\(/, 'Regex construite à chaque tour : la sortir en static readonly (RegexOptions.Compiled ou [GeneratedRegex])', 'csharp'),
  R('cs-reflection-loop', ['cs'], 'low', 'CPU', 'hot', /\.(GetProperties|GetProperty|GetMethods|GetMethod|GetFields|GetField|GetCustomAttributes|GetCustomAttribute)\s*\(|\bActivator\.CreateInstance\s*\(/, 'réflexion à chaque tour (export, mapping) : mettre en cache PropertyInfo ou un délégué compilé', 'csharp'),
  R('cs-xmlserializer-leak', ['cs'], 'high', 'Mémoire', 'any', /\bnew\s+XmlSerializer\s*\(\s*(typeof\s*\(\s*[\w.<>]+\s*\)|\w+)\s*,/, 'new XmlSerializer(type, …) : une assemblée générée à chaque appel et jamais déchargée (fuite mémoire) ; mettre l\'instance en cache', 'csharp', { unless: /\bstatic\b/ }),
  R('cs-sync-over-async', ['cs'], 'medium', 'Threads/Mémoire', 'any', /Async\s*\([^()]*(?:\([^()]*\)[^()]*)?\)\s*\.(Result\b|Wait\s*\()|\.GetAwaiter\s*\(\s*\)\s*\.GetResult\s*\(/, 'attente synchrone d\'une tâche (.Result, .Wait()) : un thread bloqué par appel, risque d\'interblocage ; await', 'csharp'),
  R('cs-sql-concat', ['cs'], 'medium', 'BD/CPU', 'any', /"\s*(SELECT|INSERT|UPDATE|DELETE)\s[^"]*"\s*\+\s*\w|\$@?"\s*(SELECT|INSERT|UPDATE|DELETE)\s[^"]*\{/i, 'requête SQL construite par concaténation : SQL Server recompile un plan par valeur (et risque d\'injection) ; requête paramétrée', 'csharp', { raw: true, unless: /Interpolated|FromSql\s*\(\s*\$|\{\s*_?\w*(schema|Schema|table|Table|prefix|Prefix|column|Column)\w*\s*\}|"\s*\+\s*_?\w*(schema|Schema|table|Table|prefix|Prefix|column|Column)\w*\s*\+\s*"/ }),
  R('cs-export-in-memory', ['cs'], 'medium', 'Mémoire', 'any', /\b\w*(stream|Stream|ms|Ms|memory|Memory)\w*\s*\.\s*ToArray\s*\(\s*\)/, 'export entièrement copié en mémoire (MemoryStream.ToArray) : écrire directement dans le flux de sortie', 'csharp'),
  R('cs-ef-full-table', ['cs'], 'medium', 'Mémoire/BD', 'any', /\b_?\w*(context|Context|dbContext|DbContext|db|Db)\s*\.\s*\w+\s*\.\s*(ToList|ToListAsync|ToArray|ToArrayAsync)\s*\(\s*\)/, 'table entière chargée en mémoire : filtrer, projeter (Select) ou paginer côté SQL', 'csharp'),
  R('cs-tolower-compare', ['cs'], 'low', 'Mémoire', 'any', /\.To(Lower|Upper)(Invariant)?\s*\(\s*\)\s*(==|!=|\.Equals\s*\(|\.Contains\s*\(|\.StartsWith\s*\(|\.EndsWith\s*\()/, 'copie de la chaîne pour comparer sans casse : string.Equals(a, b, StringComparison.OrdinalIgnoreCase)', 'csharp'),
  R('cs-count-any', ['cs'], 'low', 'CPU', 'any', /\.Count\(\)\s*(>|!=)\s*0|\.Count\(\)\s*>=\s*1/, '.Count() > 0 parcourt tout : utiliser .Any()', 'csharp'),
  R('cs-tolist-chain', ['cs'], 'low', 'Mémoire', 'any', /\.(ToList|ToArray)\(\)\s*\.(Where|Select|Count|First|FirstOrDefault|Any|OrderBy|Sum|Max|Min|Skip|Take)\b/, 'matérialisation inutile avant une autre requête LINQ (avec EF : toute la table rapatriée)', 'csharp'),
  R('cs-boxing-collection', ['cs'], 'low', 'Mémoire', 'any', /\bnew\s+(ArrayList|Hashtable)\s*\(/, 'collection non générique : chaque valeur est « boxée » sur le tas ; List<T> / Dictionary<K,V>', 'csharp'),
  R('cs-disposable', ['cs'], 'medium', 'Mémoire/E-S', 'any', /\bnew\s+(SqlConnection|SqlCommand|FileStream|StreamReader|StreamWriter|MemoryStream|Bitmap|HttpResponseMessage)\s*\(/, 'ressource IDisposable sans using : connexion ou fichier gardé ouvert', 'csharp', { unless: /\busing\b|\breturn\b/ }),
  R('cs-file-loop', ['cs'], 'medium', 'E-S', 'hot', /\bFile\.(ReadAll\w+|WriteAll\w+|Append\w+|Exists|Open\w*)\s*\(/, 'fichier ouvert à chaque tour', 'csharp'),
  R('cs-sleep-loop', ['cs'], 'low', 'CPU', 'loop', /\bThread\.Sleep\s*\(/, 'attente active en boucle (polling) : un thread bloqué ; préférer un événement ou await Task.Delay', 'csharp'),

  // --- Java / Kotlin ---
  R('java-str-concat-loop', ['java'], 'high', 'CPU/Mémoire', 'loop', /\w\s*\+=\s*("|\w+\s*\+\s*")|\b(\w+)\s*=\s*\2\s*\+\s*"/, 'concaténation de String en boucle : utiliser StringBuilder', 'java', { gci: 'GCI75' }),
  R('java-pattern-loop', ['java'], 'medium', 'CPU', 'hot', /\bPattern\.compile\s*\(|\.(matches|replaceAll|replaceFirst|split)\s*\(/, 'regex recompilée à chaque tour (String.matches/replaceAll/split compilent à chaque appel)', 'java', { unless: /\.split\s*\(\s*"[^"\\.$|()[{^?*+]"\s*\)/ }),
  R('java-net-db-loop', ['java'], 'high', 'Réseau/BD', 'hot', /\.(executeQuery|executeUpdate|prepareStatement|openConnection|send|exchange|getForObject|postForObject)\s*\(|\b(repository|repo|dao)\w*\.(find|get|save)\w*\s*\(/i, 'appel réseau ou base de données dans une boucle (N+1)', 'java', { gci: 'GCI72' }),
  R('java-lookup-loop', ['java'], 'low', 'CPU', 'nested', /\.(contains|indexOf)\s*\(/, 'recherche linéaire dans une boucle : O(n²), utiliser HashSet/HashMap', 'java', { skipIf: (code, i, ctxs) => perElementReceiver(code, i, ctxs, 'contains|indexOf') }),
  R('java-resource', ['java'], 'medium', 'Mémoire/E-S', 'any', /\bnew\s+(FileInputStream|FileOutputStream|FileReader|FileWriter|BufferedReader|BufferedWriter|Scanner)\s*\(/, 'flux ouvert sans try-with-resources : fuite possible', 'java', { unless: /\btry\s*\(/ }),

  // --- PHP ---
  R('php-db-loop', ['php'], 'high', 'BD', 'hot', /->(query|prepare|execute)\s*\(|\bmysqli_query\s*\(|::(find|findOrFail|where|first)\s*\(/, 'requête base de données dans une boucle (N+1)', 'php', { gci: 'GCI72' }),
  R('php-io-loop', ['php'], 'high', 'Réseau/E-S', 'hot', /\b(file_get_contents|fopen|file_put_contents|curl_exec|file)\s*\(/, 'E/S ou appel HTTP dans une boucle', 'php'),
  R('php-in-array-loop', ['php'], 'low', 'CPU', 'nested', /\b(in_array|array_search|array_key_exists)\s*\(/, 'recherche linéaire dans une boucle : O(n²), indexer avec array_flip / isset', 'php'),
  R('php-count-in-for', ['php'], 'low', 'CPU', 'any', /\bfor\s*\([^;]*;[^;]*\bcount\s*\(/, 'count() réévalué à chaque tour de for', 'php', { gci: 'GCI69' }),
  // Pas de règle « .= en boucle » : PHP agrandit sur place une chaîne non partagée, la copie n'est pas quadratique
  // (9 585 signalements sur le corpus, presque tous du HTML construit ligne à ligne : du bruit, retirée).

  // --- tous langages ---
  R('sql-select-star', ['js', 'py', 'cs', 'java', 'php'], 'low', 'E-S/Réseau', 'any', /\bSELECT\s+\*\s+FROM\b/i, 'SELECT * : rapatrie des colonnes inutiles', { cs: 'csharp', java: 'java', js: 'js-ts', py: 'python', php: 'php' }, { raw: true }),
];

// Règles calculées sur le fichier entier (fuites, effets sans dépendances…).
const FILE_RULES = [
  { id: 'js-listener-leak', langs: ['js'], sev: 'medium', res: 'Mémoire', ref: 'js-ts', open: /\baddEventListener\s*\(/, close: /\bremoveEventListener\s*\(|\bsignal\s*:|\bonce\s*:\s*true/, msg: 'addEventListener sans removeEventListener dans le fichier : fuite d\'écouteurs' },
  { id: 'js-interval-leak', langs: ['js'], sev: 'medium', res: 'CPU/Mémoire', ref: 'js-ts', open: /\bsetInterval\s*\(/, close: /\bclearInterval\s*\(/, msg: 'setInterval sans clearInterval : la minuterie survit au composant' },
  { id: 'js-observer-leak', langs: ['js'], sev: 'medium', res: 'Mémoire', ref: 'js-ts', open: /\bnew\s+(IntersectionObserver|ResizeObserver|MutationObserver|PerformanceObserver)\s*\(/, close: /\.disconnect\s*\(|\.unobserve\s*\(/, msg: 'observer jamais déconnecté' },
  { id: 'r3f-dispose', langs: ['js'], sev: 'low', res: 'Mémoire/GPU', ref: 'react-three', open: /\bnew\s+(THREE\.)?(WebGLRenderer|WebGLRenderTarget|\w+Geometry|\w+Material)\s*\(/, close: /\.dispose\s*\(|useMemo|useLoader|<Canvas/, msg: 'ressources GPU créées à la main sans dispose() visible' },
  { id: 'r3f-frameloop', langs: ['js'], sev: 'low', res: 'CPU/GPU', ref: 'react-three', open: /<Canvas\b/, close: /\bframeloop\s*=/, msg: '<Canvas> sans frameloop : rendu continu à 60 i/s même quand rien ne bouge' },
];

// ---------- nettoyage du code ----------
// Vide le contenu des chaînes (garde les guillemets) et ôte les commentaires, ligne par ligne,
// en suivant les commentaires de bloc et les template literals sur plusieurs lignes.
export function cleanLines(text, lang) {
  const lines = text.split(/\r?\n/);
  const out = [];
  let inBlock = false; let inStr = null; // inStr : ' " ` ''' """
  const hashComment = lang === 'py' || lang === 'php';
  const slashComment = lang !== 'py';
  for (const line of lines) {
    let s = '';
    for (let i = 0; i < line.length; i++) {
      const c = line[i]; const n = line[i + 1];
      if (inBlock) { if (c === '*' && n === '/') { inBlock = false; i++; } continue; }
      if (inStr) {
        if (c === '\\') { i++; continue; }
        if (inStr.length === 3 ? line.startsWith(inStr, i) : c === inStr) { s += inStr; i += inStr.length - 1; inStr = null; }
        else s += ' ';
        continue;
      }
      if (slashComment && c === '/' && n === '*') { inBlock = true; i++; continue; }
      if (slashComment && c === '/' && n === '/') break;
      if (hashComment && c === '#') break;
      if (lang === 'py' && (line.startsWith('"""', i) || line.startsWith("'''", i))) { inStr = line.slice(i, i + 3); s += inStr; i += 2; continue; }
      if (c === '"' || c === "'" || (c === '`' && lang === 'js')) { inStr = c; s += c; continue; }
      s += c;
    }
    // une chaîne simple non fermée ne déborde pas sur la ligne suivante (sauf ` et """)
    if (inStr === '"' || inStr === "'") inStr = null;
    out.push(s);
  }
  return { raw: lines, code: out };
}

// ---------- contextes chauds ----------
const HEAD_LOOP = /\b(for|while|foreach)\s*\(|\bdo\s*\{|\bfor\s+await\s*\(/;
const HEAD_ITER = /\.(forEach|map|flatMap|filter|reduce|reduceRight|some|every|find|findIndex|Select|SelectMany|Where|ForEach|ForEachAsync)\s*\(|\barray_map\s*\(|\barray_filter\s*\(/;
const HEAD_FRAME = /\buseFrame\s*\(|\brequestAnimationFrame\s*\(|\bsetAnimationLoop\s*\(|\bonBeforeRender\b|\bgsap\.ticker\.add\s*\(|\bticker\.add\s*\(/;

// Partie répétée de la ligne d'en-tête.
// Callback d'itération ou d'image : l'intérieur de ses parenthèses (« a.filter(…).sort() » n'est pas un tri dans une boucle).
// Boucle : ce qui suit la parenthèse fermante de l'en-tête ; la source d'un foreach n'est évaluée qu'une fois.
function iterBody(line, idx, kind) {
  const open = line.indexOf('(', idx);
  if (open === -1) return kind === 'loop' ? line.slice(idx) : '';
  const inside = kind !== 'loop';
  let d = 0;
  for (let i = open; i < line.length; i++) {
    if (line[i] === '(') d++;
    else if (line[i] === ')' && --d === 0) return inside ? line.slice(open + 1, i) : line.slice(i + 1);
  }
  return inside ? line.slice(open + 1) : '';
}

// Remonte jusqu'à la déclaration englobante la plus proche : vrai seulement pour le corps d'un composant
// (nom en majuscule). Faux dans un useMemo, useState(() => …), useRef, ou une fonction utilitaire (nom en minuscule).
const DECL = /\b(useMemo\s*\(|useCallback\s*\(|useRef\s*\(|useState\s*\(\s*\(\)\s*=>)|\bfunction\s+(\w+)|\b(?:const|let)\s+(\w+)\s*=\s*(?:async\s*)?(?:\([^)]*\)|\w+)\s*(?::[^=]+)?=>/;
function inComponentBody(code, i) {
  for (let k = i, n = 0; k >= 0 && n < 80; k--, n++) {
    const m = DECL.exec(code[k]);
    if (!m) continue;
    // déclaration ouverte et refermée sur la même ligne : elle n'englobe pas la ligne i
    let d = 0;
    for (const ch of code[k].slice(m.index)) d += ch === '(' || ch === '{' ? 1 : ch === ')' || ch === '}' ? -1 : 0;
    if (k < i && d <= 0) continue;
    if (m[1]) return false;
    return /^[A-Z]/.test(m[2] || m[3]);
  }
  return false;
}

function headOf(line) {
  let head = null; let headIdx = -1;
  for (const [kind, re] of [['frame', HEAD_FRAME], ['loop', HEAD_LOOP], ['iter', HEAD_ITER]]) {
    const m = re.exec(line);
    if (m && (headIdx === -1 || m.index < headIdx)) { head = kind; headIdx = m.index; }
  }
  return { head, headIdx };
}

// Boucle « par élément » : foreach, for…of, for sur .Count/.Length, callback d'itération.
// Une boucle de nouvelles tentatives (for (i = 0; i < 3; i++)), un while ou une pagination n'en sont pas.
const EACH_LOOP = /\bforeach\s*\(|\bfor\s+await\s*\(|\bfor\s*\(\s*(const|let|var)\s+[\w{}[\], ]+\s+(of|in)\s|\bfor\s*\([^;]*;[^;]*\.(Count|Length|length|size)\b/;

function contextsBrace(code) {
  // Pour chaque ligne : { active: Set de types actifs, head: type ouvert sur cette ligne, tail: texte après l'en-tête,
  //   each: le bloc chaud le plus proche parcourt une collection, loopStart: ligne d'en-tête de la boucle la plus proche }
  const res = [];
  const stack = []; // { kind, depth, each, line }
  let depth = 0;
  let pending = null; // { kind, ttl, each, line }
  for (let n = 0; n < code.length; n++) {
    const line = code[n];
    const active = new Set(stack.map((e) => e.kind));
    const { head, headIdx } = headOf(line);
    const headEach = head === 'iter' || (head === 'loop' && EACH_LOOP.test(line.slice(headIdx)));
    const inherited = pending && pending.ttl > 0 && !head ? pending.kind : null;
    const top = stack.at(-1);
    const loops = stack.filter((e) => e.kind === 'loop');
    // body : ce qui suit l'en-tête sur la même ligne (ex. « b.includes(x) » dans « a.filter((x) => b.includes(x)) »)
    res.push({
      active, head, tail: head ? line.slice(headIdx) : '', body: head ? iterBody(line, headIdx, head) : '', inherited, headEach,
      each: inherited ? pending.each : !!top?.each,
      loopStart: inherited === 'loop' ? pending.line : loops.at(-1)?.line ?? null,
      heads: [...stack.map((e) => e.line), ...(inherited ? [pending.line] : [])],
    });
    // une boucle sans accolades répète la ligne suivante ; un callback refermé sur sa ligne ne répète rien après lui
    if (head && (head === 'loop' || !closesOnLine(line, headIdx))) pending = { kind: head, ttl: 2, opened: false, each: headEach, line: n };
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '{') {
        depth++;
        if (pending && !pending.opened && (!head || i > headIdx)) { stack.push({ kind: pending.kind, depth, each: pending.each, line: pending.line }); pending.opened = true; }
      } else if (c === '}') {
        while (stack.length && stack[stack.length - 1].depth >= depth) stack.pop();
        depth = Math.max(0, depth - 1);
      }
    }
    pending = nextPending(pending, line, head);
  }
  return res;
}

function nextPending(pending, line, head) {
  if (!pending || pending.opened) return null;
  const t = line.trim();
  if (/(\)|=>|\bdo|\belse)$/.test(t) || t === '' || head) pending.ttl--;
  else return null;
  return pending.ttl > 0 ? pending : null;
}

function contextsPython(code) {
  const res = [];
  const stack = []; // { indent, kind }
  for (const line of code) {
    const trimmed = line.trim();
    const indent = line.length - line.trimStart().length;
    if (trimmed) while (stack.length && indent <= stack[stack.length - 1].indent) stack.pop();
    const active = new Set(stack.map((e) => e.kind));
    let head = null; let tail = '';
    if (/^(async\s+)?(for|while)\b.*:$/.test(trimmed)) { head = 'loop'; tail = trimmed; stack.push({ indent, kind: 'loop' }); }
    else if (/[[({].*\bfor\b.+\bin\b.*[\])}]/.test(trimmed)) { head = 'iter'; tail = trimmed; }
    res.push({ active, head, tail, inherited: null, heads: [] });
  }
  return res;
}

function ctxMatch(rule, c) {
  const hot = (s) => s.has('loop') || s.has('iter') || s.has('frame');
  switch (rule.ctx) {
    case 'any': return 'line';
    // sur la ligne d'en-tête, seule la partie répétée compte (« .Where(x => …).ExecuteDelete() » : l'intérieur du callback)
    case 'hot': if (hot(c.active) || c.inherited) return 'line'; return c.head ? 'head' : null;
    case 'nested': if (hot(c.active)) return 'line'; return c.head ? 'head' : null;
    case 'loop': if (c.active.has('loop') || c.inherited === 'loop') return 'line'; return c.head === 'loop' ? 'head' : null;
    case 'frame': if (c.active.has('frame') || c.inherited === 'frame') return 'line'; return c.head === 'frame' ? 'head' : null;
    default: return null;
  }
}

function refOf(rule, lang) {
  return typeof rule.ref === 'string' ? rule.ref : rule.ref[lang] || 'js-ts';
}

function ruleHits(rule, lang, code, raw, ctxs, i) {
  const where = ctxMatch(rule, ctxs[i]);
  if (!where || !code[i].trim()) return false;
  const c = ctxs[i];
  let text = code[i];
  if (rule.raw) text = raw[i];
  else if (where === 'head') text = c.body ?? c.tail; // Python : pas de corps séparé, la ligne d'en-tête entière
  if (!rule.re.test(text)) return false;
  if (rule.eachOnly && !(where === 'line' ? c.each : c.headEach)) return false;
  if (rule.skipHeader?.test(code[i])) return false;
  if (rule.unless?.test(raw[i])) return false;
  if (rule.unlessCode?.test(code[i])) return false;
  if (rule.needsIndent && !/^\s+/.test(raw[i])) return false;
  if (rule.skipIf?.(code, i, ctxs)) return false;
  return !(rule.inComponent && !inComponentBody(code, i));
}

// ---------- C# : IEnumerable parcouru plusieurs fois ----------
// Chaque parcours rejoue la requête (avec EF : une requête SQL de plus) ou le calcul paresseux.
const CS_ENUMERATING = 'Count|LongCount|Any|All|First|FirstOrDefault|Last|LastOrDefault|Single|SingleOrDefault|Sum|Max|Min|Average|ToList|ToArray|ToDictionary|ToHashSet|ToLookup|Contains|ElementAt|Aggregate|SequenceEqual';

export function csEnumerableDecls(line) {
  const out = [];
  let from = 0;
  for (;;) {
    const at = line.indexOf('IEnumerable<', from);
    if (at === -1) return out;
    let d = 0; let j = at + 'IEnumerable'.length;
    for (; j < line.length; j++) {
      if (line[j] === '<') d++;
      else if (line[j] === '>' && --d === 0) break;
    }
    const m = /^\??\s+(\w+)\s*([,)=;])/.exec(line.slice(j + 1));
    if (m) out.push({ name: m[1], param: m[2] === ',' || m[2] === ')' });
    from = j + 1;
  }
}

function braceDelta(line) {
  let d = 0;
  for (const ch of line) d += ch === '{' ? 1 : ch === '}' ? -1 : 0;
  return d;
}

export function csMultipleEnumeration(code) {
  const hits = [];
  for (let i = 0; i < code.length; i++) {
    for (const { name, param } of csEnumerableDecls(code[i])) {
      const use = new RegExp(String.raw`\b${name}\s*\.\s*(${CS_ENUMERATING})\s*\(|\bin\s+${name}\s*\)`);
      let depth = braceDelta(code[i]); let opened = depth > 0; let count = 0;
      for (let k = i + 1; k < code.length && k < i + 400; k++) {
        if (use.test(code[k]) && ++count === 2) { hits.push({ line: k + 1, name }); break; }
        depth += braceDelta(code[k]);
        if (depth > 0) opened = true;
        if (depth < 0 || (param && opened && depth <= 0)) break;
      }
    }
  }
  return hits;
}

// ---------- analyse d'un texte ----------
export function scanText(text, lang, file = '') {
  const findings = [];
  const { raw, code } = cleanLines(text, lang);
  const ctxs = lang === 'py' ? contextsPython(code) : contextsBrace(code);
  const push = (rule, line, ref) => findings.push({
    sev: rule.sev, id: rule.id, res: rule.res, file, line, msg: rule.msg, snippet: raw[line - 1]?.trim().slice(0, 90) ?? '',
    ref, ...(rule.gci ? { gci: rule.gci } : {}),
  });
  const rules = RULES.filter((r) => r.langs.includes(lang));
  for (let i = 0; i < code.length; i++) {
    for (const rule of rules) if (ruleHits(rule, lang, code, raw, ctxs, i)) push(rule, i + 1, refOf(rule, lang));
  }

  const whole = code.join('\n');
  for (const fr of FILE_RULES) {
    if (!fr.langs.includes(lang)) continue;
    if (fr.id === 'r3f-dispose' && /<Canvas|useMemo|useLoader/.test(raw.join('\n'))) continue;
    // un composant Canvas maison n'est pas celui de React Three Fiber
    if (fr.id === 'r3f-frameloop' && !raw.some((l) => l.includes('@react-three/fiber'))) continue;
    const m = fr.open.exec(whole);
    if (m && !fr.close.test(whole)) push(fr, whole.slice(0, m.index).split('\n').length, fr.ref);
  }
  if (lang === 'js') for (const line of effectsWithoutDeps(whole)) push(EFFECT_RULE, line, EFFECT_RULE.ref);
  if (lang === 'cs') for (const h of csMultipleEnumeration(code)) push(MULTI_ENUM_RULE, h.line, MULTI_ENUM_RULE.ref);
  return { findings, lines: raw.length };
}

const EFFECT_RULE = { sev: 'medium', id: 'react-effect-no-deps', res: 'CPU', msg: 'useEffect sans tableau de dépendances : relancé après chaque rendu', ref: 'react-three' };
const MULTI_ENUM_RULE = { sev: 'medium', id: 'cs-multiple-enumeration', res: 'CPU/BD', msg: 'IEnumerable parcouru plusieurs fois : chaque parcours rejoue la requête ou le calcul ; matérialiser une fois (ToList)', ref: 'csharp' };

// useEffect sans tableau de dépendances : s'exécute après chaque rendu
function effectsWithoutDeps(whole) {
  const lines = [];
  const re = /\buse(Layout)?Effect\s*\(/g; let m;
  while ((m = re.exec(whole))) {
    let d = 0; let topComma = false;
    for (let j = m.index + m[0].length - 1; j < whole.length; j++) {
      const ch = whole[j];
      if (ch === '(' || ch === '{' || ch === '[') d++;
      else if (ch === ')' || ch === '}' || ch === ']') { d--; if (d === 0) break; }
      else if (ch === ',' && d === 1) topComma = true;
    }
    if (!topComma) lines.push(whole.slice(0, m.index).split('\n').length);
  }
  return lines;
}

function assetFinding(ext, size, rel) {
  const kb = size / 1024;
  let msg = null; let sev = 'medium';
  if (['.png', '.jpg', '.jpeg', '.gif', '.bmp', '.tif', '.tiff'].includes(ext) && kb > 150) msg = `image ${ext} de ${Math.round(kb)} Ko : convertir en WebP/AVIF et redimensionner`;
  else if (['.webp', '.avif'].includes(ext) && kb > 400) msg = `image de ${Math.round(kb)} Ko : redimensionner`;
  else if (['.glb', '.gltf'].includes(ext) && kb > 2048) msg = `modèle 3D de ${(kb / 1024).toFixed(1)} Mo : gltf-transform optimize (Meshopt + WebP)`;
  else if (['.hdr', '.exr'].includes(ext) && kb > 1024) msg = `environnement HDR de ${(kb / 1024).toFixed(1)} Mo : réduire ou remplacer par des Lightformer`;
  else if (['.mp4', '.mov', '.webm'].includes(ext) && kb > 5120) msg = `vidéo de ${(kb / 1024).toFixed(1)} Mo : réencoder, charger à la demande`;
  else if (ext === '.wav' && kb > 500) { msg = `son WAV de ${Math.round(kb)} Ko : Opus/MP3`; sev = 'low'; }
  else if (['.ttf', '.otf', '.woff'].includes(ext)) { msg = 'police non woff2 : convertir et sous-ensembler'; sev = 'low'; }
  return msg ? { sev, id: 'asset-weight', res: 'Front/Réseau', file: rel, line: 0, msg, snippet: '', ref: 'front-assets' } : null;
}

// ---------- analyse d'un ensemble de fichiers ----------
export function scanFiles(files, { cwd = process.cwd() } = {}) {
  const t0 = performance.now();
  const findings = [];
  const langCount = {}; const langLines = {};
  let scanned = 0; let lines = 0; let bytes = 0;
  for (const f of files) {
    const ext = extname(f.path).toLowerCase();
    const rel = relative(cwd, f.path).replaceAll('\\', '/') || f.path;
    if (ASSET_EXT.has(ext)) {
      const a = assetFinding(ext, f.size, rel);
      if (a) findings.push(a);
      continue;
    }
    const lang = LANG_BY_EXT[ext];
    if (!lang || f.size > MAX_FILE_BYTES || GENERATED_FILE.test(f.path)) continue;
    let text;
    try { text = readFileSync(f.path, 'utf8'); } catch { continue; }
    const nl = text.split('\n').length;
    if (nl > 5 && text.length / nl > 400) continue; // fichier minifié ou généré
    const r = scanText(text, lang, rel);
    scanned++; lines += r.lines; bytes += text.length;
    langCount[lang] = (langCount[lang] || 0) + 1;
    langLines[lang] = (langLines[lang] || 0) + r.lines;
    for (const x of r.findings) { x.lang = lang; findings.push(x); }
  }
  return { scannedFiles: scanned, lines, bytes, langCount, langLines, findings, ms: performance.now() - t0 };
}

export function scanPaths(paths, opts = {}) {
  return scanFiles(listFiles(paths.length ? paths : ['.'], opts), opts);
}

// ---------- sortie ----------
const LANG_NAME = { js: 'JS/TS', py: 'Python', cs: 'C#', java: 'Java', php: 'PHP' };

export function summarize(result, { min = 'low' } = {}) {
  const kept = result.findings
    .filter((f) => SEV_RANK[f.sev] >= SEV_RANK[min])
    .sort((a, b) => SEV_RANK[b.sev] - SEV_RANK[a.sev] || a.id.localeCompare(b.id) || a.file.localeCompare(b.file) || a.line - b.line);
  const counts = { high: 0, medium: 0, low: 0 };
  for (const f of kept) counts[f.sev]++;
  const references = [...new Set(kept.map((f) => f.ref))].sort((a, b) => a.localeCompare(b)).map((r) => `references/${r}.md`);
  return { kept, counts, references };
}

export function formatReport(result, { min = 'low', max = 20, json = false } = {}) {
  const { kept, counts, references } = summarize(result, { min });
  const ms = Math.round(result.ms);
  if (json) {
    return JSON.stringify({ scannedFiles: result.scannedFiles, lines: result.lines, ms, counts, references, findings: kept }, null, 1);
  }
  const langs = Object.entries(result.langCount).map(([l, n]) => `${LANG_NAME[l]} ${n}`).join(', ') || 'aucun';
  const out = [
    `GreenSkill scan : ${result.scannedFiles} fichiers de code (${langs}), ${result.lines} lignes, en ${ms} ms.`,
    `${kept.length} signalements : ${counts.high} high, ${counts.medium} medium, ${counts.low} low.`,
  ];
  if (kept.length) out.push(`Références à charger : ${references.join(', ')}`);
  const perRule = {};
  let hidden = 0;
  for (const f of kept) {
    perRule[f.id] = (perRule[f.id] || 0) + 1;
    if (perRule[f.id] > max) { hidden++; continue; }
    const loc = f.line ? `${f.file}:${f.line}` : f.file;
    const id = f.gci ? `${f.id} [${f.gci}]` : f.id;
    out.push(`${f.sev.toUpperCase().padEnd(6)} ${id.padEnd(30)} ${loc}  ${f.snippet ? '| ' + f.snippet : ''}`);
  }
  if (hidden) out.push(`… ${hidden} autres masqués (plus de ${max} par règle, voir --max ou --json).`);
  if (kept.length) {
    out.push('', 'Règles :');
    const seen = new Set();
    for (const f of kept) if (!seen.has(f.id)) { seen.add(f.id); out.push(`  ${f.id} (${f.res}) : ${f.msg}`); }
  }
  return out.join('\n');
}

export function parseArgs(argv) {
  const opt = { paths: [], stdin: false, code: null, min: 'low', max: 20, json: false, all: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--stdin') opt.stdin = true;
    else if (a === '--code') opt.code = argv[++i];
    else if (a === '--all') opt.all = true;
    else if (a === '--json') opt.json = true;
    else if (a === '--min') opt.min = argv[++i];
    else if (a === '--max') opt.max = Number(argv[++i]);
    else if (a === '-h' || a === '--help') opt.help = true;
    else opt.paths.push(a);
  }
  if (!SEV_RANK[opt.min]) throw new Error(`--min attend low, medium ou high (reçu : ${opt.min})`);
  if (opt.code && !Object.values(LANG_BY_EXT).includes(opt.code)) throw new Error(`--code attend cs, js, py, java ou php (reçu : ${opt.code})`);
  return opt;
}

export function run(argv, readStdin = () => readFileSync(0, 'utf8')) {
  const opt = parseArgs(argv);
  if (opt.help) return 'node scan.mjs [chemins…] [--stdin | --code cs|js|py|java|php] [--min low|medium|high] [--max N par règle] [--json] [--all]';
  let result;
  if (opt.code) {
    // un extrait collé dans la conversation, lu sur l'entrée standard
    const t0 = performance.now();
    const r = scanText(readStdin(), opt.code, 'extrait');
    for (const x of r.findings) x.lang = opt.code;
    result = { scannedFiles: 1, lines: r.lines, bytes: 0, langCount: { [opt.code]: 1 }, langLines: { [opt.code]: r.lines }, findings: r.findings, ms: performance.now() - t0 };
  } else if (opt.stdin) {
    const files = readStdin().split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
      .flatMap((p) => { try { return [{ path: p, size: statSync(p).size }]; } catch { return []; } });
    result = scanFiles(files);
  } else result = scanPaths(opt.paths, opt);
  return formatReport(result, opt);
}

export function isMain(metaUrl, argv1 = process.argv[1]) {
  if (!argv1) return false;
  const a = fileURLToPath(metaUrl); const b = resolve(argv1);
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

if (isMain(import.meta.url)) {
  try { console.log(run(process.argv.slice(2))); } catch (e) { console.error(e.message); process.exitCode = 2; }
}
