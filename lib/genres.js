// One shelf genre per game. Steam's own "genres" are too broad (nearly everything is "Action" or
// "Adventure"), so this uses the game's Steam player tags, which are ordered by how many players
// applied them: Westlanders → Survival, Rainbow Six Siege → Shooter. Games from Wikipedia use
// their Wikidata genres ("Action role-playing game" → RPG).

const GENRE_NAMES = [
  'Shooter', 'Survival', 'Stealth', 'Horror', 'RPG', 'Soulslike', 'Open World', 'Action-Adventure',
  'Action', 'Adventure', 'Racing', 'Sports', 'Fighting', 'Hack and Slash', 'Strategy', 'Simulation',
  'Platformer', 'Puzzle', 'Roguelike', 'Story', 'Party', 'Rhythm', 'Card', 'Other',
];

const TAGS = {
  'FPS': 'Shooter', 'Shooter': 'Shooter', 'Hero Shooter': 'Shooter', 'Third-Person Shooter': 'Shooter',
  'Looter Shooter': 'Shooter', 'Arena Shooter': 'Shooter', 'Battle Royale': 'Shooter', 'Extraction Shooter': 'Shooter',
  'Top-Down Shooter': 'Shooter', 'Shoot \'Em Up': 'Shooter', 'Bullet Hell': 'Shooter',
  'Survival': 'Survival', 'Open World Survival Craft': 'Survival', 'Crafting': null,
  'Stealth': 'Stealth',
  'Horror': 'Horror', 'Survival Horror': 'Horror', 'Psychological Horror': 'Horror',
  'RPG': 'RPG', 'Action RPG': 'RPG', 'JRPG': 'RPG', 'CRPG': 'RPG', 'Party-Based RPG': 'RPG', 'MMORPG': 'RPG',
  'Turn-Based Tactics': 'Strategy', 'Souls-like': 'Soulslike',
  'Open World': 'Open World', 'Action-Adventure': 'Action-Adventure',
  'Racing': 'Racing', 'Driving': 'Racing', 'Automobile Sim': 'Racing',
  'Sports': 'Sports', 'Skateboarding': 'Sports', 'Football (Soccer)': 'Sports', 'Basketball': 'Sports',
  'Golf': 'Sports', 'Tennis': 'Sports', 'Football (American)': 'Sports', 'Hockey': 'Sports', 'Baseball': 'Sports',
  'Fighting': 'Fighting', '2D Fighter': 'Fighting', '3D Fighter': 'Fighting', 'Beat \'em up': 'Fighting',
  'Hack and Slash': 'Hack and Slash', 'Character Action Game': 'Hack and Slash',
  'Strategy': 'Strategy', 'RTS': 'Strategy', 'Turn-Based Strategy': 'Strategy', 'Grand Strategy': 'Strategy',
  'Tower Defense': 'Strategy', '4X': 'Strategy', 'Auto Battler': 'Strategy',
  'Simulation': 'Simulation', 'City Builder': 'Simulation', 'Farming Sim': 'Simulation', 'Life Sim': 'Simulation',
  'Colony Sim': 'Simulation', 'Flight': 'Simulation', 'Space Sim': 'Simulation',
  'Platformer': 'Platformer', '3D Platformer': 'Platformer', '2D Platformer': 'Platformer',
  'Puzzle Platformer': 'Platformer', 'Metroidvania': 'Platformer',
  'Puzzle': 'Puzzle', 'Roguelike': 'Roguelike', 'Roguelite': 'Roguelike', 'Action Roguelike': 'Roguelike',
  'Visual Novel': 'Story', 'Interactive Fiction': 'Story', 'Walking Simulator': 'Story',
  'Party Game': 'Party', 'Rhythm': 'Rhythm', 'Card Game': 'Card', 'Deckbuilding': 'Card',
};

// For Wikidata / store genre names, checked in order (most specific first).
const PATTERNS = [
  ['Horror', /horror/i], ['Stealth', /stealth/i], ['Survival', /survival/i], ['Shooter', /shoot|fps|battle royale/i],
  ['Soulslike', /souls/i], ['RPG', /role.?playing|\brpg\b/i], ['Racing', /racing|driving/i],
  ['Sports', /sport|football|soccer|skateboard|basketball|golf/i], ['Fighting', /fighting|beat .?em/i],
  ['Hack and Slash', /hack and slash/i], ['Strategy', /strateg|tactic|4x|tower defen/i],
  ['Simulation', /simulat|management|city.?build/i], ['Platformer', /platform|metroidvania/i], ['Puzzle', /puzzle/i],
  ['Roguelike', /rogue/i], ['Open World', /open.?world|sandbox/i],
  ['Action-Adventure', /action.?adventure|\baction\b[\s\S]*\badventure\b|\badventure\b[\s\S]*\baction\b/i],
  ['Adventure', /adventure/i], ['Action', /action/i],
];

// tags: Steam player tags, most-voted first. genres: Steam or Wikidata genre names.
function pickGenre(tags = [], genres = []) {
  const mapped = (list) => list.map((t) => TAGS[t]).filter(Boolean);
  const top = mapped((tags || []).slice(0, 5));
  // "Open World" and "Action-Adventure" describe most big games; prefer anything more specific near the top.
  const specific = top.find((g) => g !== 'Open World' && g !== 'Action-Adventure');
  if (specific) return specific;
  if (top.length) return top[0];
  const rest = mapped(tags || []);
  const all = (genres || []).join(' | ');
  for (const [name, re] of PATTERNS) if (re.test(all)) return name;
  return rest[0] || 'Other';
}

module.exports = { pickGenre, GENRE_NAMES };
