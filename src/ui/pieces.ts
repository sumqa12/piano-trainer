import index from "../../content/index.json";

export const pieces = index;

const files = import.meta.glob<string>("../../content/pieces/*/score.musicxml", {
  query: "?raw",
  import: "default",
});

export async function loadPiece(id: string): Promise<{ title: string; musicXml: string } | null> {
  // 描画の速さを測るための曲。公開版には含めない
  if (import.meta.env.DEV && id === "test-dense") return (await import("./densePiece.ts")).densePiece();
  const piece = pieces.find((p) => p.id === id);
  const load = files[`../../content/pieces/${id}/score.musicxml`];
  return piece && load ? { title: piece.title, musicXml: await load() } : null;
}
