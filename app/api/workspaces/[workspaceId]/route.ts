import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireWorkspaceMember, requireWorkspaceRole } from "@/lib/auth";
import { checkWriteRateLimit } from "@/lib/rate-limit";

const SLUG_RE = /^[a-z0-9]{3,20}$/;

type Params = { params: { workspaceId: string } };

export async function GET(req: NextRequest, { params }: Params) {
  const auth = await requireWorkspaceMember(req, params.workspaceId);
  if (auth instanceof NextResponse) return auth;

  try {
    const workspace = await prisma.workspace.findFirst({
      where: { id: params.workspaceId, deletedAt: null },
      select: {
        id: true,
        name: true,
        slug: true,
        ownerId: true,
        createdAt: true,
        updatedAt: true,
        _count: { select: { members: true, projects: true } },
      },
    });

    if (!workspace) {
      return NextResponse.json(
        { code: "NOT_FOUND", message: "Workspace not found" },
        { status: 404 },
      );
    }

    return NextResponse.json(workspace);
  } catch (err) {
    console.error("GET /api/workspaces/:id:", err);
    return NextResponse.json(
      { code: "INTERNAL", message: "Failed to fetch workspace" },
      { status: 500 },
    );
  }
}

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

  const { name, slug } = body as { name?: unknown; slug?: unknown };
  const fields: Record<string, string> = {};

  if (name !== undefined && (typeof name !== "string" || !name.trim())) {
    fields.name = "Name must be a non-empty string";
  }
  if (slug !== undefined && !SLUG_RE.test(String(slug))) {
    fields.slug = "Slug must be 3–20 lowercase alphanumeric characters";
  }
  if (Object.keys(fields).length > 0) {
    return NextResponse.json(
      { code: "VALIDATION_FAILED", message: "Validation failed", fields },
      { status: 400 },
    );
  }

  try {
    if (slug) {
      const taken = await prisma.workspace.findFirst({
        where: { slug: String(slug), id: { not: params.workspaceId } },
        select: { id: true },
      });
      if (taken) {
        return NextResponse.json(
          { code: "CONFLICT", message: "Slug is already taken" },
          { status: 409 },
        );
      }
    }

    const workspace = await prisma.workspace.update({
      where: { id: params.workspaceId, deletedAt: null },
      data: {
        ...(name ? { name: (name as string).trim() } : {}),
        ...(slug ? { slug: String(slug) } : {}),
      },
      select: { id: true, name: true, slug: true, updatedAt: true },
    });

    return NextResponse.json(workspace);
  } catch (err) {
    console.error("PATCH /api/workspaces/:id:", err);
    return NextResponse.json(
      { code: "INTERNAL", message: "Failed to update workspace" },
      { status: 500 },
    );
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  const auth = await requireWorkspaceRole(req, params.workspaceId, ["owner"]);
  if (auth instanceof NextResponse) return auth;

  if (!checkWriteRateLimit(auth.userId)) {
    return NextResponse.json(
      { code: "RATE_LIMITED", message: "Too many requests. Max 30 writes/min." },
      { status: 429 },
    );
  }

  try {
    const now = new Date();

    // Cascade soft-delete: workspace → projects → issues → comments (tombstones)
    await prisma.$transaction(async (tx) => {
      const projects = await tx.project.findMany({
        where: { workspaceId: params.workspaceId, deletedAt: null },
        select: { id: true },
      });
      const projectIds = projects.map((p) => p.id);

      if (projectIds.length > 0) {
        const issues = await tx.issue.findMany({
          where: { projectId: { in: projectIds }, deletedAt: null },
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

        await tx.project.updateMany({
          where: { id: { in: projectIds } },
          data: { deletedAt: now },
        });
      }

      await tx.workspace.update({
        where: { id: params.workspaceId },
        data: { deletedAt: now },
      });
    });

    return new NextResponse(null, { status: 204 });
  } catch (err) {
    console.error("DELETE /api/workspaces/:id:", err);
    return NextResponse.json(
      { code: "INTERNAL", message: "Failed to delete workspace" },
      { status: 500 },
    );
  }
}
