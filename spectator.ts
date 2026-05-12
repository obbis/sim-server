// Create a webpage in code
// Get the updates
// Update the map to show snakes

// main.ts

Deno.serve({ port: 8001 }, async (req) => {
  const url = new URL(req.url);

  // Serve the HTML file instead of string HTML
  if (url.pathname === "/") {
    const html = await Deno.readTextFile("./spectator.html");

    return new Response(html, {
      headers: {
        "content-type": "text/html; charset=utf-8",
      },
    });
  }

  return new Response("Not Found", { status: 404 });
});
