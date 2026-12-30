import type { NodeType } from "./canvas.js";

export interface SearchHit {
  id: string;
  type: NodeType;
  title: string;
  excerpt: string;
  score: number;
}

export interface BoardSearchResult { mode: "semantic" | "keyword"; hits: SearchHit[] }
