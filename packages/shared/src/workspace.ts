import { z } from "zod";
import { RoleSchema } from "./canvas.js";
import type { Role } from "./canvas.js";

const name = (limit: number) => z.string().trim().min(1, "This field is required.")
  .max(limit).refine((value) => !value.includes("\0"), "Invalid text.");
const email = z.string().trim().max(254).toLowerCase().pipe(z.email("Enter a valid email address."));
const passwordLength = (value: string) => new TextEncoder().encode(value).length <= 72 && !value.includes("\0");
export const CollaboratorRoleSchema = RoleSchema.exclude(["owner"]);
export const RegisterInputSchema = z.strictObject({
  name: name(100),
  email,
  password: z.string().min(8, "Use at least 8 characters.")
    .refine(passwordLength, "Use at most 72 UTF-8 bytes and no null characters."),
});
export const LoginInputSchema = z.strictObject({
  email,
  password: z.string().min(1, "Enter your password.").refine(passwordLength, "Invalid password length or characters."),
});
export const CreateWorkspaceInputSchema = z.strictObject({ name: name(100) });
export const InviteMemberInputSchema = z.strictObject({ email, role: CollaboratorRoleSchema });
export const UpdateMemberInputSchema = InviteMemberInputSchema.pick({ role: true });
export const CreateBoardInputSchema = z.strictObject({ title: name(120) });
export const UpdateBoardInputSchema = z.strictObject({
  title: name(120).optional(),
  shareRole: CollaboratorRoleSchema.nullable().optional(),
}).refine(({ title, shareRole }) => title !== undefined || shareRole !== undefined, "Provide a title or a share role.");

export type CollaboratorRole = z.infer<typeof CollaboratorRoleSchema>;
export type UpdateBoardInput = z.infer<typeof UpdateBoardInputSchema>;

export interface Account {
  id: string;
  name: string;
  email: string;
}

export interface Workspace {
  id: string;
  name: string;
  ownerId: string;
  role: Role;
}

export interface WorkspaceMember extends Account {
  role: Role;
}

export interface Board {
  id: string;
  workspaceId: string;
  title: string;
  updatedAt: string;
  role: Role;
  access: "member" | "share";
  shareRole: CollaboratorRole | null;
  shareToken: string | null;
}
