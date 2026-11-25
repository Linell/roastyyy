// One page, styled after the 12 Days of Workflows page.
export const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Toastyyy</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;700;900&display=swap" rel="stylesheet">
<style>
  :root { --ink: #020202; --yellow: #F7DA10; --red: #F65C4F; --green: #0BDD48; --white: #fff; }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 16px;
    background: var(--yellow); color: var(--ink);
    font-family: Circular, Inter, system-ui, sans-serif;
  }
  .card {
    width: 100%; max-width: 420px; background: var(--white);
    border: 3px solid var(--ink); border-radius: 20px; box-shadow: 8px 8px 0 var(--ink);
    padding: 32px; text-align: center;
  }
  h1 { font-family: Whyte, Inter, sans-serif; font-weight: 900; font-size: 48px; margin: 0 0 8px; letter-spacing: -0.02em; }
  .label { font-family: "Whyte Mono", ui-monospace, monospace; text-transform: uppercase; font-size: 12px; letter-spacing: 0.08em; }
  button {
    margin-top: 24px; width: 100%; padding: 16px; cursor: pointer;
    font: inherit; font-weight: 700; font-size: 18px; color: var(--ink);
    background: var(--green); border: 3px solid var(--ink); border-radius: 12px;
    box-shadow: 8px 8px 0 var(--ink); transition: transform .08s, box-shadow .08s;
  }
  button:active { transform: translate(8px, 8px); box-shadow: 0 0 0 var(--ink); }
  button:disabled { background: var(--white); cursor: wait; }
  #status { margin-top: 20px; min-height: 1.2em; }
  #status.err { color: var(--red); }
</style>
</head>
<body>
  <main class="card">
    <p class="label">Three approvals. One toast.</p>
    <h1>Toastyyy</h1>
    <button id="say">Say Toastyyy</button>
    <p id="status" class="label"></p>
  </main>
  <script>
    const btn = document.getElementById("say");
    const status = document.getElementById("status");
    btn.addEventListener("click", async () => {
      btn.disabled = true; status.className = "label"; status.textContent = "Sending…";
      try {
        const res = await fetch("/hello", { method: "POST" });
        if (!res.ok) throw new Error(res.status + " " + res.statusText);
        const { id } = await res.json();
        status.textContent = "Sent " + id;
      } catch (err) {
        status.className = "label err"; status.textContent = "Failed: " + err.message;
      } finally {
        btn.disabled = false;
      }
    });
  </script>
</body>
</html>`;
