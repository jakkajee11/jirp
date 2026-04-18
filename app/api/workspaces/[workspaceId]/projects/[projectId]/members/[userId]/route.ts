import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireProjectRole } from "@/lib/auth";
import { checkWriteRateLimit } from "@/lib/rate-limit";

const VALID_ROLES = ["admin", "member", "viewer"];
type Params = {
  params: { workspaceId: string; projectId: string; userId: string };
};

export async function PATCH(req: NextRequest, { params }: Params) {
  const auth = await requireProjectRole(req, params.projectId, ["admin"]);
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

  try {
    const member = await prisma.projectMember.update({
      where: {
        projectId_userId: {
          projectId: params.projectId,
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
        { code: "NOT_FOUND", message: "Project member not found" },
        { status: 404 },
      );
    }
    console.error(
      "PATCH /api/workspaces/:id/projects/:projectId/members/:userId:",
      err,
    );
    return NextResponse.json(
      { code: "INTERNAL", message: "Failed to update member role" },
      { status: 500 },
    );
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  const auth = await requireProjectRole(req, params.projectId, ["admin"]);
  if (auth instanceof NextResponse) return auth;

  if (!checkWriteRateLimit(auth.userId)) {
    return NextResponse.json(
      { code: "RATE_LIMITED", message: "Too many requests. Max 30 writes/min." },
      { status: 429 },
    );
  }

  const existing = await prisma.projectMember.findUnique({
    where: {
      projectId_userId: {
        projectId: params.projectId,
        userId: params.userId,
      },
    },
    select: { id: true },
  });

  if (!existing) {
    return NextResponse.json(
      { code: "NOT_FOUND", message: "Project member not found" },
      { status: 404 },
    );
  }

  try {
    await prisma.$transaction(async (tx) => {
      // Unassign issues owned by this user in the project
      await tx.issue.updateMany({
        where: {
          projectId: params.projectId,
          assigneeId: params.userId,
          deletedAt: null,
        },
        data: { assigneeId: null },
      });

      await tx.projectMember.delete({
        where: {
          projectId_userId: {
            projectId: params.projectId,
            userId: params.userId,
          },
        },
      });
    });

    return new NextResponse(null, { status: 204 });
  } catch (err) {
    console.error(
      "DELETE /api/workspaces/:id/projects/:projectId/members/:userId:",
      err,
    );
    return NextResponse.json(
      { code: "INTERNAL", message: "Failed to remove project member" },
      { status: 500 },
    );
  }
}
