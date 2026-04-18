import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireProjectMember, requireProjectRole } from "@/lib/auth";
import { checkWriteRateLimit } from "@/lib/rate-limit";

const VALID_ROLES = ["admin", "member", "viewer"];
type Params = { params: { workspaceId: string; projectId: string } };

export async function GET(req: NextRequest, { params }: Params) {
  const auth = await requireProjectMember(req, params.projectId);
  if (auth instanceof NextResponse) return auth;

  try {
    const members = await prisma.projectMember.findMany({
      where: { projectId: params.projectId },
      select: {
        role: true,
        createdAt: true,
        user: { select: { id: true, name: true, email: true, image: true } },
      },
      orderBy: { createdAt: "asc" },
    });

    return NextResponse.json({
      data: members.map((m) => ({
        ...m.user,
        role: m.role,
        joinedAt: m.createdAt,
      })),
    });
  } catch (err) {
    console.error("GET /api/workspaces/:id/projects/:projectId/members:", err);
    return NextResponse.json(
      { code: "INTERNAL", message: "Failed to fetch project members" },
      { status: 500 },
    );
  }
}

export async function POST(req: NextRequest, { params }: Params) {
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

  const { userId, role = "member" } = body as {
    userId?: unknown;
    role?: unknown;
  };

  const fields: Record<string, string> = {};
  if (!userId || typeof userId !== "string")
    fields.userId = "userId is required";
  if (!VALID_ROLES.includes(String(role)))
    fields.role = `Role must be one of: ${VALID_ROLES.join(", ")}`;
  if (Object.keys(fields).length > 0) {
    return NextResponse.json(
      { code: "VALIDATION_FAILED", message: "Validation failed", fields },
      { status: 400 },
    );
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: String(userId) },
      select: { id: true },
    });
    if (!user) {
      return NextResponse.json(
        { code: "NOT_FOUND", message: "User not found" },
        { status: 404 },
      );
    }

    const existing = await prisma.projectMember.findUnique({
      where: {
        projectId_userId: {
          projectId: params.projectId,
          userId: String(userId),
        },
      },
      select: { id: true },
    });
    if (existing) {
      return NextResponse.json(
        { code: "CONFLICT", message: "User is already a project member" },
        { status: 409 },
      );
    }

    const member = await prisma.projectMember.create({
      data: {
        projectId: params.projectId,
        userId: String(userId),
        role: String(role),
      },
      select: {
        role: true,
        createdAt: true,
        user: { select: { id: true, name: true, email: true } },
      },
    });

    return NextResponse.json(
      { ...member.user, role: member.role, joinedAt: member.createdAt },
      { status: 201 },
    );
  } catch (err) {
    console.error("POST /api/workspaces/:id/projects/:projectId/members:", err);
    return NextResponse.json(
      { code: "INTERNAL", message: "Failed to add project member" },
      { status: 500 },
    );
  }
}
