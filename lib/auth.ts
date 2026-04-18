import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

// Session validation happens in middleware.ts (HAP-8/HAP-16).
// These helpers enforce membership and role checks only.

export function getUserId(req: NextRequest): string | null {
  return req.headers.get("x-user-id");
}

export async function requireWorkspaceMember(
  req: NextRequest,
  workspaceId: string,
): Promise<{ userId: string; role: string } | NextResponse> {
  const userId = getUserId(req);
  if (!userId) {
    return NextResponse.json(
      { code: "UNAUTHORIZED", message: "Authentication required" },
      { status: 401 },
    );
  }

  const member = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId } },
    select: { role: true },
  });

  if (!member) {
    return NextResponse.json(
      { code: "FORBIDDEN", message: "You are not a member of this workspace" },
      { status: 403 },
    );
  }

  return { userId, role: member.role };
}

export async function requireWorkspaceRole(
  req: NextRequest,
  workspaceId: string,
  allowedRoles: string[],
): Promise<{ userId: string; role: string } | NextResponse> {
  const result = await requireWorkspaceMember(req, workspaceId);
  if (result instanceof NextResponse) return result;

  if (!allowedRoles.includes(result.role)) {
    return NextResponse.json(
      { code: "FORBIDDEN", message: "Insufficient permissions" },
      { status: 403 },
    );
  }

  return result;
}

export async function requireProjectMember(
  req: NextRequest,
  projectId: string,
): Promise<{ userId: string; role: string } | NextResponse> {
  const userId = getUserId(req);
  if (!userId) {
    return NextResponse.json(
      { code: "UNAUTHORIZED", message: "Authentication required" },
      { status: 401 },
    );
  }

  const member = await prisma.projectMember.findUnique({
    where: { projectId_userId: { projectId, userId } },
    select: { role: true },
  });

  if (!member) {
    return NextResponse.json(
      { code: "FORBIDDEN", message: "You are not a member of this project" },
      { status: 403 },
    );
  }

  return { userId, role: member.role };
}

export async function requireProjectRole(
  req: NextRequest,
  projectId: string,
  allowedRoles: string[],
): Promise<{ userId: string; role: string } | NextResponse> {
  const result = await requireProjectMember(req, projectId);
  if (result instanceof NextResponse) return result;

  if (!allowedRoles.includes(result.role)) {
    return NextResponse.json(
      { code: "FORBIDDEN", message: "Insufficient permissions" },
      { status: 403 },
    );
  }

  return result;
}
