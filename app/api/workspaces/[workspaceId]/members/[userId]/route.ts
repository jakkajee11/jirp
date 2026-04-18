import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireWorkspaceRole } from "@/lib/auth";
import { checkWriteRateLimit } from "@/lib/rate-limit";

const VALID_ROLES = ["admin", "member", "viewer"];
type Params = { params: { workspaceId: string; userId: string } };

export async function PATCH(req: NextRequest, { params }: Params) {
  const auth = await requireWorkspaceRole(req, params.workspaceId, [
    "owner",
    "admin",
  ]);
  if (auth instanceof NextResponse) return auth;

  if (!checkWriteRateLimit(auth.userId)) {
    return NextResponse.json(
      { code: "RATE_LIMITED", message: "Too many requests. Max 30 writes/min." },
      { status: 429 },
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { code: "VALIDATION_FAILED", message: "Invalid JSON body" },
      { status: 400 },
    );
  }

  const { role } = body as { role?: unknown };
  if (!role || !VALID_ROLES.includes(String(role))) {
    return NextResponse.json(
      {
        code: "VALIDATION_FAILED",
        message: "Validation failed",
        fields: { role: `Role must be one of: ${VALID_ROLES.join(", ")}` },
      },
      { status: 400 },
    );
  }

  // Prevent demoting the workspace owner
  if (params.userId === auth.userId && auth.role === "owner") {
    return NextResponse.json(
      { code: "FORBIDDEN", message: "Workspace owner role cannot be changed" },
      { status: 403 },
    );
  }

  try {
    const member = await prisma.workspaceMember.update({
      where: {
        workspaceId_userId: {
          workspaceId: params.workspaceId,
          userId: params.userId,
        },
      },
      data: { role: String(role) },
      select: {
        role: true,
        user: { select: { id: true, name: true, email: true } },
      },
    });

    return NextResponse.json({ ...member.user, role: member.role });
  } catch (err: unknown) {
    if (
      err instanceof Error &&
      err.message.includes("Record to update not found")
    ) {
      return NextResponse.json(
        { code: "NOT_FOUND", message: "Member not found" },
        { status: 404 },
      );
    }
    console.error("PATCH /api/workspaces/:id/members/:userId:", err);
    return NextResponse.json(
      { code: "INTERNAL", message: "Failed to update member role" },
      { status: 500 },
    );
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  const auth = await requireWorkspaceRole(req, params.workspaceId, [
    "owner",
    "admin",
  ]);
  if (auth instanceof NextResponse) return auth;

  if (!checkWriteRateLimit(auth.userId)) {
    return NextResponse.json(
      { code: "RATE_LIMITED", message: "Too many requests. Max 30 writes/min." },
      { status: 429 },
    );
  }

  // Cannot remove the workspace owner
  const targetMember = await prisma.workspaceMember.findUnique({
    where: {
      workspaceId_userId: {
        workspaceId: params.workspaceId,
        userId: params.userId,
      },
    },
    select: { role: true },
  });

  if (!targetMember) {
    return NextResponse.json(
      { code: "NOT_FOUND", message: "Member not found" },
      { status: 404 },
    );
  }

  if (targetMember.role === "owner") {
    return NextResponse.json(
      { code: "FORBIDDEN", message: "Cannot remove the workspace owner" },
      { status: 403 },
    );
  }

  try {
    await prisma.$transaction(async (tx) => {
      // Unassign issues in all workspace projects
      await tx.issue.updateMany({
        where: {
          workspaceId: params.workspaceId,
          assigneeId: params.userId,
          deletedAt: null,
        },
        data: { assigneeId: null },
      });

      await tx.workspaceMember.delete({
        where: {
          workspaceId_userId: {
            workspaceId: params.workspaceId,
            userId: params.userId,
          },
        },
      });
    });

    return new NextResponse(null, { status: 204 });
  } catch (err) {
    console.error("DELETE /api/workspaces/:id/members/:userId:", err);
    return NextResponse.json(
      { code: "INTERNAL", message: "Failed to remove member" },
      { status: 500 },
    );
  }
}
