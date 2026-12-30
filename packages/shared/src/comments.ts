export interface BoardComment {
  id: string;
  boardId: string;
  nodeId: string | null;
  anchorX: number | null;
  anchorY: number | null;
  parentId: string | null;
  authorId: string;
  authorName: string;
  body: string;
  resolved: boolean;
  createdAt: string;
}
