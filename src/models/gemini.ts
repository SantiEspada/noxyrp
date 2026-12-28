import { GoogleGenAI } from "@google/genai";
import type { ImageModel, VideoModel } from "./types.ts";

/** Dólares por millón de tokens: [entrada, razonamiento, imagen salida] */
const IMAGE_PRICE_PER_MILLION: Record<string, [number, number, number]> = {
  "gemini-3-pro-image": [2, 12, 120],
  "gemini-nano-banana-3": [1.5, 7.5, 30],
};

let cachedClient: GoogleGenAI | undefined;
function getClient(): GoogleGenAI {
  if (!cachedClient) {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      throw new Error("Falta GEMINI_API_KEY en .env (revisa que no esté comentada con # y reinicia el servidor)");
    }
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: { timeout: 6 * 60_000, retryOptions: { attempts: 5 } },
    });
  }
  return cachedClient;
}

export function geminiImage(model: string, label: string): ImageModel {
  return {
    id: `gemini:${model}`,
    label,
    maxRefs: 14,
    async generate({ prompt, refs, aspect }) {
      const client = getClient();
      const response = await client.models.generateContent({
        model,
        contents: [
          {
            role: "user",
            parts: [
              ...refs.map((ref) => ({
                inlineData: { data: ref.data.toString("base64"), mimeType: ref.mime },
              })),
              { text: prompt },
            ],
          },
        ],
        config: {
          responseModalities: ["IMAGE"],
          imageConfig: { aspectRatio: aspect, imageSize: "1K" },
        },
      });

      const base64 = response.candidates?.[0]?.content?.parts?.find((part) => part.inlineData?.data)?.inlineData?.data;
      if (!base64) {
        const reason = response.candidates?.[0]?.finishReason ?? "sin motivo";
        throw new Error(`Gemini no devolvió imagen (${reason})`);
      }

      const [inputPrice, thoughtPrice, outputPrice] = IMAGE_PRICE_PER_MILLION[model] ?? [0, 0, 0];
      const usage = response.usageMetadata;
      const computedUsd =
        ((usage?.promptTokenCount ?? 0) * inputPrice +
          (usage?.thoughtsTokenCount ?? 0) * thoughtPrice +
          (usage?.candidatesTokenCount ?? 0) * outputPrice) /
        1e6;

      return {
        data: Buffer.from(base64, "base64"),
        usd: Number.isFinite(computedUsd) ? computedUsd : 0,
      };
    },
  };
}

/**
 * Adaptador de vídeo (Image-to-Video) sobre Gemini Omni usando la Interactions API.
 * Toma el fotograma aprobado del storyboard como punto de partida (y opcionalmente un fotograma final).
 */
export function geminiVideo(model: string, label: string, pricePerSecondUsd = 0.07): VideoModel {
  return {
    id: `gemini:${model}`,
    label,
    maxDurationSeconds: 10,
    pricePerSecondUsd,
    async generate({ prompt, firstFrame, lastFrame, durationSeconds }) {
      const client = getClient();
      const clampedDuration = Math.max(3, Math.min(10, Math.round(durationSeconds)));

      const inputParts: Array<
        | { type: "image"; data: string; mime_type: string }
        | { type: "text"; text: string }
      > = [
        {
          type: "image",
          data: firstFrame.data.toString("base64"),
          mime_type: firstFrame.mime,
        },
      ];

      if (lastFrame) {
        inputParts.push({
          type: "image",
          data: lastFrame.data.toString("base64"),
          mime_type: lastFrame.mime,
        });
      }

      inputParts.push({
        type: "text",
        text: `${prompt}\nDuración aproximada: ${clampedDuration} segundos. Formato cinematográfico 16:9, movimiento sutil y fiel al fotograma inicial.`,
      });

      let interaction = await client.interactions.create({
        model,
        input: inputParts,
        generation_config: {
          video_config: { task: "image_to_video" },
        },
        background: true,
      });

      const deadline = Date.now() + 5 * 60_000;
      while (interaction.status === "in_progress" && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 4_000));
        interaction = await client.interactions.get(interaction.id);
      }

      if (interaction.status !== "completed") {
        const errMsg = interaction.errors?.map((err) => err.message).filter(Boolean).join("; ");
        throw new Error(`Gemini no completó el vídeo (${interaction.status}${errMsg ? `: ${errMsg}` : ""})`);
      }

      const videoBlock = interaction.output_video;
      if (!videoBlock) {
        throw new Error("Gemini completó la petición pero no devolvió ningún bloque de vídeo");
      }

      let data: Buffer;
      if (videoBlock.data) {
        data = Buffer.from(videoBlock.data, "base64");
      } else if (videoBlock.uri) {
        const downloadUrl = videoBlock.uri.includes("key=")
          ? videoBlock.uri
          : `${videoBlock.uri}${videoBlock.uri.includes("?") ? "&" : "?"}key=${encodeURIComponent(process.env.GEMINI_API_KEY ?? "")}`;
        const fetched = await fetch(downloadUrl);
        if (!fetched.ok) {
          throw new Error(`No se pudo descargar el vídeo generado (${fetched.status})`);
        }
        data = Buffer.from(await fetched.arrayBuffer());
      } else {
        throw new Error("El bloque de vídeo no contiene datos ni URI descargable");
      }

      return {
        data,
        mime: videoBlock.mime_type ?? "video/mp4",
        usd: Number((clampedDuration * pricePerSecondUsd).toFixed(4)),
      };
    },
  };
}
