/**
 * Contratos únicos con los proveedores de generación multimedia.
 * Añadir un nuevo proveedor consiste en crear un adaptador y registrarlo en `src/models/index.ts`.
 */

export interface RefImage {
  data: Buffer;
  mime: string;
}

export interface ImageRequest {
  prompt: string;
  refs: RefImage[];
  aspect: "16:9" | "3:2";
}

export interface ImageResult {
  data: Buffer;
  usd: number;
}

export interface ImageModel {
  id: string;
  label: string;
  maxRefs: number;
  /** Si la primera referencia es la imagen a editar, el prompt lo indica: la interfaz es única. */
  generate(request: ImageRequest): Promise<ImageResult>;
}

export interface VideoRequest {
  prompt: string;
  firstFrame: RefImage;
  lastFrame?: RefImage;
  durationSeconds: number;
  aspect: "16:9";
}

export interface VideoResult {
  data: Buffer;
  mime: string;
  usd: number;
}

export interface VideoModel {
  id: string;
  label: string;
  maxDurationSeconds: number;
  pricePerSecondUsd: number;
  generate(request: VideoRequest): Promise<VideoResult>;
}
