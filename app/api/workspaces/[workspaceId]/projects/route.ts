import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireWorkspaceMember, requireWorkspaceRole } from "@/lib/auth";
import { checkWriteRateLimit } from "@/lib/rate-limit";

const PREFIX_RE = /^[A-Z]{3,5}$/;
type Params = { params: { workspaceId: string } };

export async function GET(req: NextRequest, { params }: Params) {
  const auth = await requireWorkspaceMember(req, params.workspaceId);
  if (auth instanceof NextResponse) return auth;

  try {
    const projects = await prisma.project.findMany({
      where: { workspaceId: params.workspaceId, deletedAt: null },
      select: {
        id: true,
        name: true,
        prefix: true,
        createdAt: true,
        _count: { select: { members: true, issues: { where: { deletedAt: null } } } },
      },
      orderBy: { name: "asc" },
    });

    return NextResponse.json({ data: projects });
  } catch (err) {
    console.error("GET /api/workspaces/:id/projects:", err);
    return NextResponse.json(
      { code: "INTERNAL", message: "Failed to fetch projects" },
      { status: 500 },
    );
  }
}

export async function POST(req: NextRequest, { params }: Params) {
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

  const { name, prefix } = body as { name?: unknown; prefix?: unknown };

  const fields: Record<string, string> = {};
  if (!name || typeof name !== "string" || !name.trim())
    fields.name = "Name is required";
  if (!prefix || !PREFIX_RE.test(String(prefix).toUpperCase()))
    fields.prefix = "Prefix must be 3–5 uppercase letters (e.g. PROJ)";
  if (Object.keys(fields).length > 0) {
    return NextResponse.json(
      { code: "VALIDATION_FAILED", message: "Validation failed", fields },
      { status: 400 },
    );
  }

  const normalizedPrefix = String(prefix).toUpperCase();

  try {
    const existing = await prisma.project.findUnique({
      where: {
        workspaceId_prefix: {
          workspaceId: params.workspaceId,
          prefix: normalizedPrefix,
        },
      },
      select: { id: true },
    });
    if (existing) {
      return NextResponse.json(
        {
          code: "CONFLICT",
          message: `Project prefix "${normalizedPrefix}" already exists in this workspace`,
        },
        { status: 409 },
      );
    }

    const workspace = await prisma.workspace.findFirst({
      where: { id: params.workspaceId, deletedAt: null },
      select: { id: true },
    });
    if (!workspace) {
      return NextResponse.json(
        { code: "NOT_FOUND", message: "Workspace not found" },
        { status: 404 },
      );
    }

    const project = await prisma.project.create({
      data: {
        workspaceId: params.workspaceId,
        name: (name as string).trim(),
        prefix: normalizedPrefix,
        members: { create: { userId: auth.userId, role: "admin" } },
      },
      select: { id: true, name: true, prefix: true, createdAt: true },
    });

    return NextResponse.json(project, { status: 201 });
  } catch (err) {
    console.error("POST /api/workspaces/:id/projects:", err);
    return NextResponse.json(
      { code: "INTERNAL", message: "Failed to create project" },
      { status: 500 },
    );
  }
}
