import { judgeFile } from "./file-judge.mjs";

export const help = "judge INPUT --column NAME --question TEXT --output FILE [--choices yes,no] [--checkpoint DIR]";
export function run(args, { config, limit }) {
  return judgeFile(args, config, limit);
}
