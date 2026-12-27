/** Contrato único con los modelos de imagen. Añadir un proveedor = un archivo nuevo y una línea en index.ts */
export interface RefImage { data: Buffer; mime: string }
export interface ImageRequest { prompt: string; refs: RefImage[]; aspect: "16:9" | "3:2" }
export interface ImageResult { data: Buffer; usd: number }
export interface ImageModel {
  id: string;
  label: string;
  maxRefs: number;
  /** Si la primera referencia es la imagen que hay que editar, el prompt lo dice: la API es la misma */
  generate(request: ImageRequest): Promise<ImageResult>;
}
