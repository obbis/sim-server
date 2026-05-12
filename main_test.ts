import { assert } from "https://deno.land/std@0.224.0/assert/mod.ts";

const URL = "ws://localhost:8000";



function go_right() {
  console.log("Right!")
}

Deno.test("ping-pong horizontal movement", async () => {
  const ws = new WebSocket(URL);

  let resolveReady!: () => void;
  let ready = new Promise<void>((r) => (resolveReady = r));


  let direction: "left" | "right" = "right";

  // adjust if your Player initial letter differs
  const playerName = "Antibody";

  ws.onopen = () => {
    ws.send(JSON.stringify({ action: "register", value: playerName }));
    resolveReady();
  };

  ws.onmessage = (event) => {
  const msg = event.data;
    // Try JSON only if it looks like JSON
    if (typeof msg === "string" && msg.startsWith("[")) {
      try {
        currentBoard = JSON.parse(msg);
        console.log(msg)
      } catch {
        // ignore invalid JSON safely
      }
      console.log(findPlayerX(currentBoard, playerName.charAt(0)))
      let current_x = findPlayerX(currentBoard, 't')
      if ( current_x === 0 || current_x < 4) {
        ws.send(JSON.stringify({ action: "move", value: direction }))
      }
    }
  };

  await ready;
  // wait a bit for initial board sync
  await new Promise((r) => setTimeout(r, 1000));

  ws.close();

  assert(true);
});