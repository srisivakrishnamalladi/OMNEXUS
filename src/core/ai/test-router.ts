import { AIRouter } from "./router";

async function main() {
  const router = new AIRouter();

  const result = await router.generate({
    prompt: "Reply with exactly: OMNEXUS ROUTER WORKS",
    privacy: {
      mode: "local-only",
      sensitivity: "public",
      containsPII: false,
      allowCloud: false,
    },
  });

  console.log("Provider:", result.provider);
  console.log("Response:", result.content);
}

main().catch(console.error);