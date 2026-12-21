import { judgeFile } from "./file-judge.mjs";
export const help = "filter INPUT --column NAME --question TEXT --output FILE [--checkpoint DIR]";
export function run(args, { config, limit }) {
  return judgeFile(args, config, limit, true);
}
