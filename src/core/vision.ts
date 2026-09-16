import { desktopCapturer, nativeImage } from "electron";

export type VisualElement = {
  id: string;
  type: string;
  label: string;
  description: string;
  x: number | null;
  y: number | null;
  width: number | null;
  height: number | null;
};

export type LocalVisionResult = {
  success: boolean;
  application: string;
  description: string;
  elements: VisualElement[];
  imageProcessedLocally: true;
  imageSentExternally: false;
};

/**
 * Omnexus Local Vision Engine.
 *
 * The screen image is captured on-device, sent only to the local Ollama
 * instance, and never forwarded to the Global AI provider.
 *
 * Gemma 3 4B is used as the local multimodal perception model.
 */
export async function perceiveScreenVisually(): Promise<LocalVisionResult> {
  const sources = await desktopCapturer.getSources({
    types: ["screen"],
    thumbnailSize: { width: 1600, height: 1000 },
    fetchWindowIcons: false,
  });

  if (!sources.length) {
    throw new Error("Omnexus could not access a local display.");
  }

  const source = sources[0];

  if (source.thumbnail.isEmpty()) {
    throw new Error(
      "Omnexus captured an empty screen image. Check macOS Screen Recording permission."
    );
  }

  const image = source.thumbnail;
  const imageBase64 = image.toJPEG(82).toString("base64");

  const prompt = `
You are the LOCAL visual perception component of Omnexus.

Analyze the supplied computer screen image.

Return ONLY valid JSON in exactly this shape:
{
  "application": "best guess of the visible application",
  "description": "short description of what is currently visible",
  "elements": [
    {
      "id": "vision_1",
      "type": "text_input|button|link|navigation|tab|menu|checkbox|other",
      "label": "visible label",
      "description": "what this element appears to do",
      "x": 0,
      "y": 0,
      "width": 0,
      "height": 0
    }
  ]
}

Rules:
- Detect important visible interactive UI elements.
- Prioritize text fields, search boxes, buttons, links, tabs, menus and navigation controls.
- Use approximate pixel coordinates relative to the supplied image.
- Do not invent elements that are not visibly present.
- Keep the element list concise and useful for a computer agent.
- This is LOCAL perception. Do not discuss privacy, external AI, or chain-of-thought.
`;

  const response = await fetch("http://localhost:11434/api/chat", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "gemma3:4b",
      messages: [
        {
          role: "user",
          content: prompt,
          images: [imageBase64],
        },
      ],
      stream: false,
      options: {
        temperature: 0,
      },
    }),
  });

  if (!response.ok) {
    throw new Error(
      `Local vision request failed: ${response.status} ${response.statusText}`
    );
  }

  const data = (await response.json()) as {
    message?: { content?: string };
  };

  const raw = data.message?.content?.trim();

  if (!raw) {
    throw new Error("Local vision returned an empty response.");
  }

  const cleaned = raw
    .replace(/```json\s*/gi, "")
    .replace(/```\s*/g, "")
    .trim();

  let parsed: {
    application?: unknown;
    description?: unknown;
    elements?: unknown;
  };

  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (!match) {
      throw new Error("Local vision returned invalid JSON.");
    }

    try {
      parsed = JSON.parse(match[0]);
    } catch {
      throw new Error("Local vision returned malformed JSON.");
    }
  }

  const elements: VisualElement[] = Array.isArray(parsed.elements)
    ? parsed.elements
        .map((element, index) => {
          const item =
            element && typeof element === "object"
              ? (element as Record<string, unknown>)
              : {};

          const numberOrNull = (value: unknown): number | null =>
            typeof value === "number" && Number.isFinite(value) ? value : null;

          return {
            id:
              typeof item.id === "string" && item.id.trim()
                ? item.id.trim()
                : `vision_${index + 1}`,
            type:
              typeof item.type === "string" ? item.type.trim() : "other",
            label:
              typeof item.label === "string" ? item.label.trim() : "",
            description:
              typeof item.description === "string"
                ? item.description.trim()
                : "",
            x: numberOrNull(item.x),
            y: numberOrNull(item.y),
            width: numberOrNull(item.width),
            height: numberOrNull(item.height),
          };
        })
        .filter((element) => element.label || element.description)
        .slice(0, 50)
    : [];

  return {
    success: true,
    application:
      typeof parsed.application === "string"
        ? parsed.application.trim()
        : "Unknown",
    description:
      typeof parsed.description === "string"
        ? parsed.description.trim()
        : "",
    elements,
    imageProcessedLocally: true,
    imageSentExternally: false,
  };
}
