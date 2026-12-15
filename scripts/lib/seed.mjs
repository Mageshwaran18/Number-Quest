// Helpers for scripts that need players with finished games: they talk to the
// HTTP API directly, the same way the page does. Only meaningful against a
// server started in test mode with NQ_TEST_SECRET=14 (the number is then known).

export const SECRET = 14;

async function call(base, path, body) {
  const response = await fetch(`${base}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await response.json().catch(() => ({}));
  return { status: response.status, json };
}

/** Guesses that win on the last of them (the earlier ones are all wrong). */
export const win = (...wrong) => [...wrong, SECRET];

/** Five wrong guesses: a lost round. */
export const loss = (...wrong) => (wrong.length === 5 ? wrong : [1, 30, 2, 29, 5]);

/**
 * Creates the player (or finds them) and plays each round through to the end.
 * `rounds` is a list of guess lists; hints can be requested with {hint: 'parity'}.
 */
export async function seedPlayer(base, username, rounds) {
  const entered = await call(base, '/api/players', { username });
  if (entered.status >= 400) throw new Error(`could not create ${username}: ${JSON.stringify(entered.json)}`);
  const player = entered.json.player;
  for (const round of rounds) {
    const started = await call(base, '/api/games', { playerId: player.id });
    const id = started.json.sessionId;
    for (const step of round) {
      if (typeof step === 'object') await call(base, `/api/games/${id}/hints`, { type: step.hint });
      else await call(base, `/api/games/${id}/guesses`, { guess: String(step) });
    }
  }
  return player;
}

/** A believable history: mostly wins, a few losses, one missed clue, some hints. Newest game last. */
export const MIRA_ROUNDS = [
  loss(),
  win(5, 20),
  win(7),
  loss(),
  win(10, 18, 12),
  win({ hint: 'parity' }, 9),
  loss(),
  win(3, 20, 11),
  win(14 - 1 - 1, 16),
  win(),
  win(8, 20),
  loss(),
  win(12, 16),
  win(),
  win(10, 20, 15),
];
