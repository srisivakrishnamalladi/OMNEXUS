const { spawn } = require("child_process");

const OLLAMA_URL = "http://127.0.0.1:11434/api/tags";
const OLLAMA_PATH = "/opt/homebrew/bin/ollama";

function checkOllama() {
  return new Promise((resolve) => {
    const request = fetch(OLLAMA_URL);

    request
      .then(() => resolve(true))
      .catch(() => resolve(false));
  });
}

async function startOllama() {
  if (await checkOllama()) {
    console.log("✓ Ollama is already running.");
    return;
  }

  console.log("→ Starting Ollama...");

  const ollama = spawn(OLLAMA_PATH, ["serve"], {
    detached: true,
    stdio: "ignore",
  });

  ollama.unref();

  for (let i = 0; i < 20; i++) {
    await new Promise((resolve) => setTimeout(resolve, 500));

    if (await checkOllama()) {
      console.log("✓ Ollama is ready.");
      return;
    }
  }

  console.error("✗ Ollama failed to start.");
  process.exit(1);
}

startOllama();