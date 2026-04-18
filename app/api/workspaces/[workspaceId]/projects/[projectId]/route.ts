import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireWorkspaceMember, requireProjectRole } from "@/lib/auth";
import { checkWriteRateLimit } from "@/lib/rate-limit";

const PREFIX_RE = /^[A-Z]{3,5}$/;
type Params = { params: { workspaceId: string; projectId: string } };

export async function GET(req: NextRequest, { params }: Params) {
  const auth = await requireWorkspaceMember(req, params.workspaceId);
  if (auth instanceof NextResponse) return auth;

  try {
    const project = await prisma.project.findFirst({
      where: {
        id: params.projectId,
        workspaceId: params.workspaceId,
        deletedAt: null,
      },
      select: {
        id: true,
        name: true,
        prefix: true,
        workspaceId: true,
        createdAt: true,
        updatedAt: true,
        _count: {
          select: {
            members: true,
            issues: { where: { deletedAt: null } },
          },
        },
      },
    });

    if (!project) {
      return NextResponse.json(
        { code: "NOT_FOUND", message: "Project not found" },
        { status: 404 },
      );
    }

    return NextResponse.json(project);
  } catch (err) {
    console.error("GET /api/workspaces/:id/projects/:projectId:", err);
    return NextResponse.json(
      { code: "INTERNAL", message: "Failed to fetch project" },
      { status: 500 },
    );
  }
}

export async function PATCH(req: NextRequest, { params }: Params) {
  const auth = await requireProjectRole(req, params.projectId, [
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

  const { name, prefix } = body as { name?: unknown; prefix?: unknown };

  const fields: Record<string, string> = {};
  if (name !== undefined && (typeof name !== "string" || !name.trim()))
    fields.name = "Name must be a non-empty string";
  if (prefix !== undefined && !PREFIX_RE.test(String(prefix).toUpperCase()))
    fields.prefix = "Prefix must be 3–5 uppercase letters";
  if (Object.keys(fields).length > 0) {
    return NextResponse.json(
      { code: "VALIDATION_FAILED", message: "Validation failed", fields },
      { status: 400 },
    );
  }

  try {
    if (prefix) {
      const normalized = String(prefix).toUpperCase();
      const project = await prisma.project.findFirst({
        where: {
          id: params.projectId,
          deletedAt: null,
        },
        select: { workspaceId: true },
      });

      if (project) {
        const conflict = await prisma.project.findFirst({
          where: {
            workspaceId: project.workspaceId,
            prefix: normalized,
            id: { not: params.projectId },
            deletedAt: null,
          },
          select: { id: true },
        });
        if (conflict) {
          return NextResponse.json(
            { code: "CONFLICT", message: `Prefix "${normalized}" already in use` },
            { status: 409 },
          );
        }
      }
    }

    const updated = await prisma.project.update({
      where: { id: params.projectId, deletedAt: null },
      data: {
        ...(name ? { name: (name as string).trim() } : {}),
        ...(prefix ? { prefix: String(prefix).toUpperCase() } : {}),
      },
      select: { id: true, name: true, prefix: true, updatedAt: true },
    });

    return NextResponse.json(updated);
  } catch (err) {
    console.error("PATCH /api/workspaces/:id/projects/:projectId:", err);
    return NextResponse.json(
      { code: "INTERNAL", message: "Failed to update project" },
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

  try {
    const now = new Date();

    // Cascade soft-delete: project → issues → comments
    await prisma.$transaction(async (tx) => {
      const issues = await tx.issue.findMany({
        where: { projectId: params.projectId, deletedAt: null },
        select: { id: true },
      });
      const issueIds = issues.map((i) => i.id);

      if (issueIds.length > 0) {
        await tx.comment.updateMany({
          where: { issueId: { in: issueIds }, deletedAt: null },
          data: { deletedAt: now },
        });
        await tx.issue.updateMany({
          where: { id: { in: issueIds } },
          data: { deletedAt: now },
        });
      }

      await tx.project.update({
        where: { id: params.projectId },
        data: { deletedAt: now },
      });
    });

    return new NextResponse(null, { status: 204 });
  } catch (err) {
    console.error("DELETE /api/workspaces/:id/projects/:projectId:", err);
    return NextResponse.json(
      { code: "INTERNAL", message: "Failed to delete project" },
      { status: 500 },
    );
  }
}
