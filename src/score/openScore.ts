import type { VerovioToolkit } from "verovio/esm";
import { type LoadedScore, readScore } from "./readScore.ts";

export interface OpenedScore extends LoadedScore {
  toolkit: VerovioToolkit;
}

let creating: Promise<() => VerovioToolkit> | null = null;

/** 約8MBあるので、楽譜を使う画面で初めて読み込む。失敗したら次に開いたときにやり直す。 */
function toolkitFactory() {
  creating ??= Promise.all([import("verovio/wasm"), import("verovio/esm")])
    .then(async ([{ default: createModule }, { VerovioToolkit }]) => {
      const module = await createModule();
      return () => new VerovioToolkit(module);
    })
    .catch((error) => {
      creating = null;
      throw error;
    });
  return creating;
}

export async function openScore(musicXml: string): Promise<OpenedScore> {
  const toolkit = (await toolkitFactory())();
  const parse = (xml: string) => new DOMParser().parseFromString(xml, "text/xml");
  return { toolkit, ...readScore(toolkit, musicXml, parse) };
}
