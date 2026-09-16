import { AIRouter } from "./router";

async function main() {
  const router = new AIRouter();

  const result = await router.generate({
    prompt: "Reply with exactly: OMNEXUS ROUTER WORKS",
    privacy: {
      sensitivity: "public",
      containsPII: false,
      externalRequest: false,
    },
  });

  console.log("Provider:", result.provider);
  console.log("Response:", result.content);
}

main().catch(console.error);