export type AssetType = "model" | "texture" | "hdri";
export interface AssetInfo { id: string; name: string; type: AssetType; sizeKB: number }

export function classifyAsset(fileName: string, mime = ""): AssetType | null {
  const n = fileName.toLowerCase();
  if (/\.(glb|gltf)$/.test(n)) return "model";
  if (/\.(hdr|exr)$/.test(n)) return n.endsWith(".hdr") ? "hdri" : null;
  if (mime.startsWith("image/") || /\.(png|jpe?g|webp|avif|bmp|ktx2)$/.test(n)) return "texture";
  return null;
}

export function guessSlot(fileName: string): "map" | "normalMap" | "roughnessMap" | "metalnessMap" | "aoMap" {
  const n = fileName.toLowerCase();
  if (/(normal|_nrm|_nor|_n\.)/.test(n)) return "normalMap";
  if (/(rough|_rgh)/.test(n)) return "roughnessMap";
  if (/(metal|_mtl)/.test(n)) return "metalnessMap";
  if (/(_ao|ambient|occlusion)/.test(n)) return "aoMap";
  return "map";
}
