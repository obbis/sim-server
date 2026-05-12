const players = new Map<WebSocket, Player>()
const active_players = new Set<WebSocket>()
const observers = new Map<WebSocket, Observer>()
const game_width: number = 10
const game_height: number = 15
const round_duration: number = 90000
const high_scores: HighScore[] = []

let map: GameMap
let goal: Goal | null = null
let game_phase: GamePhase = "waiting"
let round_start_time: number = 0
let first_goal_scored: boolean = false
let interval_time: number = 1000

Deno.serve((req, info) => {
  const clientIp = info.remoteAddr.hostname
  if (req.headers.get("upgrade") !== "websocket") {
    return new Response("Not a WebSocket", { status: 426 });
  }

  const { socket, response } = Deno.upgradeWebSocket(req);

  socket.onopen = () => {
    console.log(`[${get_timestamp()}] Client @ ${clientIp} has connected`);
  };

  socket.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data)
      if (typeof data.action !== "string") {
        throw new Error("Invalid action format.")
      }
      if (typeof data.value !== "string") {
        throw new Error("Invalid value format.")
      }

      const action = data.action.trim()
      const value = data.value.trim()

      switch(action) {
        case "register":
          register_player(value, socket)
          break
        case "observe":
          register_observer(value, socket)
          break;
        case "move":
          move_player(value, socket)
          break
        default:
          throw new Error("Invalid action.")
      }
    } catch (err) {
      const errorMsg = new NonStateMessage(`${err}`)
      socket.send(JSON.stringify(errorMsg))
    }
  };

  socket.onclose = () => {
    console.log(`[${get_timestamp()}] Socket disconnected`);

    const player = players.get(socket);
    if (player) {
      console.info(`[${get_timestamp()}] ${player.teamName} disconnected`);
      players.delete(socket);
      active_players.delete(socket);
    }

    const observer = observers.get(socket);
    if (observer) {
      console.info(`[${get_timestamp()}] Observer left`);
      observers.delete(socket);
    }
  };
  return response;
});

setInterval(() => {
  if (game_phase === "waiting" && players.size >= 1) {
    start_round()
  }
}, 1000)

setInterval(() => {
  update_game_state()
  broadcast_game_state()
}, 100)

function get_random_coordinate(): Vector {
  const x = Math.floor(Math.random() * map.width)
  const y = Math.floor(Math.random() * map.height)
  return new Vector(x,y)
}

function get_living_players(): number {
  let alive = 0
  for (const socket of active_players) {
    const player = players.get(socket)
    if (player && !player.dead) alive++
  }
  return alive
}

function get_starting_pos(id: number): Vector {
  const starting_positions: Vector[] = [
    new Vector(0, 0),
    new Vector(0, game_height - 1),
    new Vector(game_width - 1, game_height - 1),
    new Vector(game_width - 1, 0),
  ]
  return starting_positions[id]
}

function perform_actions() {
  for (const socket of active_players) {
    const player = players.get(socket)
    if (! player) continue
    
    if ( player.pendingAction ) {
      player.currentAction = player.pendingAction
      player.pendingAction = undefined
    }

    if ( player.dead ) continue

    switch(player.currentAction?.action) {
      case "move":
        move_player(player.currentAction.value, socket)
        break
    }
  }
}

function update_player_locations() {
  for (const socket of active_players) {
    const player = players.get(socket)
    if ( !player || player.dead ) continue
    for (const pos of player.positions) {
      if ( pos.x >= 0 && pos.x < map.width && pos.y >= 0 && pos.y < map.height ) {
        map.board[pos.y][pos.x].players_in_slot.push(player)
      }
    }
  }
}

function update_game_state() {
  if (game_phase !== "running") return
  
  map = get_new_map()
  
  add_goals()
  perform_actions()
  update_player_locations()
  resolve_cells()
  resolve_goals()

  check_round_end()
}

function broadcast_game_state() {
  for (const [socket, _player] of players) {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(new StateMessage()))
    }
  }
  for (const [socket, _observer] of observers) {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(new StateMessage()))
    }
  }
}

function get_new_map() {
  return new GameMap(game_width, game_height)
}

function add_goals() {
  if (!goal) {
    let new_coord: Vector
    if (!first_goal_scored)  {
      new_coord = new Vector(
        Math.floor(map.width / 2),
        Math.floor(map.height / 2)
      )

      first_goal_scored = true
    } else {
      new_coord = get_random_coordinate()
    }
    const new_goal = new Goal();
    new_goal.position = new_coord;

    map.board[new_coord.y][new_coord.x].goals_in_slot.push(new_goal);

    goal = new_goal
  } else if (goal) {
    map.board[goal.position.y][goal.position.x].goals_in_slot.push(goal)
  }
}

function register_observer(name: string, socket: WebSocket) {
  observers.set(socket, new Observer(name))
  const newMsg = new NonStateMessage(`You are now observing the game.`)
  socket.send(JSON.stringify(newMsg))
}

function register_player(name: string, socket: WebSocket) {
  if (players.has(socket)) {
    const player = players.get(socket)!
    console.log(`[${get_timestamp()}] Team ${player.teamName} has already registered.`)
    throw new Error(`You are already registered as ${player.teamName}!`)
  }

  const isNameTaken = (desired_name: string) => Array.from(players.values()).some(p => p.teamName === desired_name)
  
  if (isNameTaken(name)) {
    throw new Error(`Team name '${name}' is already taken!`)
  }
  
  const new_player = new Player(name)
  
  new_player.positions[0] = get_starting_pos(new_player.id)
  new_player.dead = true

  players.set(socket, new_player)
  console.log(`[${get_timestamp()}] Registered ${name}.`)
  const newMsg = new NonStateMessage(`You are now registered as ${name}. Waiting for next round.`)
  socket.send(JSON.stringify(newMsg))
}



function move_player(direction: string, socket: WebSocket) {
  if (game_phase !== "running") return
  if (!active_players.has(socket)) {
    throw new Error("You are not an active player.")
  }
  const dir = direction.toLowerCase()
  const player = players.get(socket)!
  if (player.dead || !player) return

  const opposite =
    (player.direction === "left" && dir === "right") ||
    (player.direction === "right" && dir === "left") ||
    (player.direction === "up" && dir === "down") ||
    (player.direction === "down" && dir === "up")

  if (opposite) {
    console.log(`[${get_timestamp()}] invalid reverse move from ${player.teamName}`)
    kill_player(player, "can't go backwards")
    socket.send(JSON.stringify(new NonStateMessage("You are not allowed to go backwards!")))
    return // ignore invalid move
  }

  player.direction = dir

  let newX = player.positions[0].x
  let newY = player.positions[0].y

  switch(direction.toLowerCase()) {
    case "left":
      newX -= 1
      break
    case "right":
      newX += 1
      break
    case "down":
      newY += 1
      break
    case "up":
      newY -= 1
      break
  }

  // Bounds check
  if (
    newX >= 0 &&
    newX < map.width &&
    newY >= 0 &&
    newY < map.height
  ) {
    player.positions.unshift(new Vector(newX, newY))
    if (player.positions.length > player.score + 1) {
      player.positions.pop()
    }
    
  } else {
    const d = new Date().toLocaleTimeString([], {hour12: false})
    console.log(`[${get_timestamp()}] ${player.teamName} wants to head out of bounds...`)
    kill_player(player, "out of bounds")
    socket.send(JSON.stringify(new NonStateMessage("You are not allowed to go out of bounds!")))
  }
}

function resolve_cells() {
  for (let y = 0; y < map.board.length; y++) {
    for (let x = 0; x < map.board[y].length; x++) {
      const cell: Cell = map.board[y][x]
      if (cell.players_in_slot.length > 1) {
        for (const player of cell.players_in_slot) {
          kill_player(player, "collision")
        }
      }
    }
  }
}

function resolve_goals() {
  let scored = false
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      const cell = map.board[y][x];

      if (cell.goals_in_slot.length > 0 && cell.players_in_slot.length > 0) {
        const playersOnGoal = cell.players_in_slot;
        for (const player of playersOnGoal) {
          player.score++
          console.log(`[${get_timestamp()}] ${player.teamName} scored.`);
          
        }

        goal = null;
        scored = true
      }

      if (scored) {
        add_goals()
      }
    }
  }
  tally_scores()
}

function kill_player(player: Player, cause: string) {
  if (player.dead) return
  
  player.dead = true
  player.positions.length = 0

  console.log(`[${get_timestamp()}] ${player.teamName} died. Reason: ${cause}.`)
}

function start_round() {
  console.log(`[${get_timestamp()}] Starting new round`)

  map = get_new_map()
  goal = null
  first_goal_scored = false
  active_players.clear()

  for (const [socket, player] of players) {
    player.dead = false
    player.score = 0
    player.direction = "first move"
    player.positions = [get_starting_pos(player.id)]

    active_players.add(socket)
  }

  round_start_time = Date.now()
  game_phase = "running"
}

function check_round_end() {
  if (game_phase !== "running") return

  const alive = get_living_players()
  const time_up = Date.now() - round_start_time >= round_duration

  if ((alive === 0 || time_up) && active_players.size > 0) {
    tally_scores()
    
    const winner = high_scores.at(0)
    if(winner) {
      console.log(`[${get_timestamp()}] ${winner.name} won with ${winner.score} points!`)
    } else {
      console.log(`[${get_timestamp()}] Round over. Restarting...`)
    }
    
    game_phase = "restarting"

    for (const [socket] of players) {
      if (socket.readyState !== WebSocket.OPEN) continue
      let message = ""
      if (active_players.has(socket)) {
        message = "Round over! Next round starts in 2 seconds."
      } else {
        message = "Ready yourself. You'll be joining the next round in 2 seconds."
      }
      const newMsg = new NonStateMessage(message)
      socket.send(JSON.stringify(newMsg))
    }

    setTimeout(() => {
      start_round()
    }, 2000)
  }
}

function get_timestamp() {
  return new Date().toLocaleTimeString('sv-se')
}

function tally_scores() {
  high_scores.length = 0
  for (const [socket, player] of players) {
    if (active_players.has(socket)) {
      high_scores.push(new HighScore(player.teamName, player.score))
    }
  }
  high_scores.sort((a, b) => b.score - a.score)
}

class Player {
  id: number = 0
  dead: boolean = true
  positions: Vector[] = []
  direction: string = ""
  currentAction?: GameInput
  pendingAction?: GameInput
  score: number = 0

  constructor(public teamName: string) {
    let prospective_id = 0

    const usedIds = new Set<number>()
    for (const [, player] of players) {
      usedIds.add(player.id)
    }

    while (usedIds.has(prospective_id)) {
      prospective_id++
    }

    this.id = prospective_id
  }
}

class GameInput {
  constructor(
    public action: string,
    public value: string,
  ) {}
}

class Observer {
  constructor(public name: string) {}
}

class Vector {
    x: number = -1
    y: number = -1
    constructor(x: number, y: number) {
        this.x = x
        this.y = y
    }
}

class HighScore {
  name: string = ""
  score: number = 0

  constructor(name: string, score: number) {
    this.name = name
    this.score = score
  }
}

class Goal {
  position: Vector = {x: -1, y: -1}
  value: number = 1
  constructor() {}
}

class GameMap {
  width: number;
  height: number;
  board: Cell[][];

  constructor(x: number, y: number) {
    this.width = x;
    this.height = y;

    this.board = Array.from({ length: y }, () =>
      Array.from({ length: x }, () => new Cell())
    );
  }
}

class Cell {
  players_in_slot: Player[] = []
  goals_in_slot: Goal[] = []
}

class NonStateMessage {
  type: string = "message"
  message: string = "message string"

  constructor(msg: string) {
    this.message = msg
  }
}

class StateMessage {
  type: string = "state"
  map: GameMap = map
  phase: GamePhase = game_phase
  current_players: Player[]
  roundStartTime: number = round_start_time
  roundDuration: number = round_duration
  highScores: HighScore[] = high_scores

  constructor() {
    const current_players: Player[] = []
    for (const [socket, player] of players) {
      if (active_players.has(socket)) {
        const new_player = new Player(player.teamName)
        new_player.dead = player.dead
        new_player.direction = player.direction
        new_player.id = player.id
        new_player.positions = player.positions
        current_players.push(new_player)
      }
    }
    this.current_players = current_players
  }
}

type GamePhase = "waiting" | "running" | "restarting"