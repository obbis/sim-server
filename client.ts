// This entire client is vibecoded by ChatGPT.
// That is intentional. The client is not the primary focus of this work.

const args = Object.fromEntries(
  Deno.args
    .join(" ")
    .split("--")
    .filter(Boolean)
    .map((c) => {
      const [k, v] = c.trim().split("=");
      return [k, v ?? ""];
    }),
);

const NAME = args.name ?? "TestBot";
const URL = args.url ?? "ws://localhost:8000";

console.log(`[BOOT] ${NAME} -> ${URL}`);

type Direction = "up" | "down" | "left" | "right";

type Player = {
  teamName: string;
  positions: { x: number; y: number }[];
};

type GameState = {
  type: "state";
  map: {
    width: number;
    height: number;
    board: any[][];
  };
  phase: string;
  current_players: Player[];
};

type Pos = { x: number; y: number };

let socket: WebSocket | null = null;
let state: GameState | null = null;

let myPos: Pos | null = null;
let lastMove: Direction = "right";

/* ---------------- RECONNECT CONTROL ---------------- */

let reconnectDelay = 1000;
const maxReconnectDelay = 15000;
let reconnecting = false;

/* ---------------- CONNECT ---------------- */

function connect() {
  if (reconnecting) return;
  reconnecting = true;

  console.log("[WS] connecting...");

  socket = new WebSocket(URL);

  socket.onopen = () => {
    console.log("[WS] connected");

    reconnecting = false;
    reconnectDelay = 1000;

    socket?.send(
      JSON.stringify({
        action: "register",
        value: NAME,
      }),
    );
  };

  socket.onmessage = (event) => {
    const msg = JSON.parse(event.data);

    if (msg.type === "state") {
      state = msg;
      syncSelf(msg.current_players);
    }
  };

  socket.onerror = () => {
    socket?.close();
  };

  socket.onclose = () => {
    console.log(`[WS] disconnected, retrying in ${reconnectDelay}ms`);

    socket = null;
    reconnecting = false;

    setTimeout(() => {
      reconnectDelay = Math.min(reconnectDelay * 2, maxReconnectDelay);
      connect();
    }, reconnectDelay);
  };
}

/* ---------------- SYNC ---------------- */

function syncSelf(players: Player[]) {
  const me = players.find((p) => p.teamName === NAME);
  if (me?.positions?.length) {
    myPos = me.positions[0];
  }
}

/* ---------------- DIRS ---------------- */

const DIRS: { dir: Direction; dx: number; dy: number }[] = [
  { dir: "up", dx: 0, dy: -1 },
  { dir: "down", dx: 0, dy: 1 },
  { dir: "left", dx: -1, dy: 0 },
  { dir: "right", dx: 1, dy: 0 },
];

const opposite: Record<Direction, Direction> = {
  up: "down",
  down: "up",
  left: "right",
  right: "left",
};

/* ---------------- HELPERS ---------------- */

function inBounds(x: number, y: number) {
  if (!state) return false;
  return (
    x >= 0 &&
    y >= 0 &&
    x < state.map.width &&
    y < state.map.height
  );
}

function occupied(x: number, y: number) {
  return (state?.current_players ?? []).some((p) => {
    const head = p.positions?.[0];
    return head?.x === x && head?.y === y;
  });
}

/* ---------------- GOAL ---------------- */

function getGoal(): Pos | null {
  if (!state) return null;

  const map = state.map;

  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      const cell = map.board[y][x];
      if (cell?.goals_in_slot?.length > 0) {
        return { x, y };
      }
    }
  }

  return null;
}

/* ---------------- ENEMY ANALYSIS ---------------- */

function enemies() {
  return state?.current_players ?? [];
}

function isTrailingEnemy(x: number, y: number): boolean {
  for (const p of enemies()) {
    if (p.teamName === NAME) continue;

    const h = p.positions?.[0];
    if (!h) continue;

    const dx = x - h.x;
    const dy = y - h.y;

    if (Math.abs(dx) === 0 && Math.abs(dy) <= 3) return true;
    if (Math.abs(dy) === 0 && Math.abs(dx) <= 3) return true;
    if (Math.abs(dx) <= 1 && Math.abs(dy) <= 1) return true;
  }

  return false;
}

function isContested(goal: Pos | null, myDist: number): boolean {
  if (!goal) return false;

  for (const p of enemies()) {
    if (p.teamName === NAME) continue;

    const h = p.positions?.[0];
    if (!h) continue;

    const d =
      Math.abs(goal.x - h.x) +
      Math.abs(goal.y - h.y);

    if (d <= myDist) return true;
  }

  return false;
}

/* ---------------- SCORING ---------------- */

function scoreMove(
  x: number,
  y: number,
  dir: Direction,
  goal: Pos | null,
) {
  if (!state) return -9999;

  if (!inBounds(x, y)) return -9999;
  if (occupied(x, y)) return -9999;

  let score = 0;

  let dist = 9999;

  if (goal) {
    dist =
      Math.abs(goal.x - x) +
      Math.abs(goal.y - y);

    score -= dist * 10;
  }

  const cx = state.map.width / 2;
  const cy = state.map.height / 2;

  const centerDist =
    Math.abs(cx - x) +
    Math.abs(cy - y);

  score -= centerDist * 0.3;

  if (dir === lastMove) score += 5;

  if (isTrailingEnemy(x, y)) {
    score -= 250;
  }

  if (isContested(goal, dist)) {
    score -= 80;
  }

  return score;
}

/* ---------------- DECISION ---------------- */

function bestMove(): Direction {
  if (!state || !myPos) return lastMove;

  const goal = getGoal();

  const candidates = DIRS.map((d) => ({
    ...d,
    x: myPos!.x + d.dx,
    y: myPos!.y + d.dy,
  }));

  const legal = candidates.filter((c) => {
    if (!inBounds(c.x, c.y)) return false;
    if (occupied(c.x, c.y)) return false;
    if (opposite[lastMove] === c.dir) return false;
    return true;
  });

  if (legal.length === 0) return lastMove;

  let best = legal[0];
  let bestScore = -Infinity;

  for (const m of legal) {
    const s = scoreMove(m.x, m.y, m.dir, goal);
    if (s > bestScore) {
      bestScore = s;
      best = m;
    }
  }

  return best.dir;
}

/* ---------------- LOOP ---------------- */

setInterval(() => {
  if (!state) return;
  if (state.phase !== "running") return;

  const move = bestMove();
  lastMove = move;

  if (socket?.readyState === WebSocket.OPEN) {
    socket.send(
      JSON.stringify({
        action: "move",
        value: move,
      }),
    );
  }
}, 100);

/* ---------------- START ---------------- */

connect();