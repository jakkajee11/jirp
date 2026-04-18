import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getUserId } from "@/lib/auth";
import { checkWriteRateLimit } from "@/lib/rate-limit";

const SLUG_RE = /^[a-z0-9]{3,20}$/;

function toSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "")
    .slice(0, 20);
}

async function uniqueSlug(base: string): Promise<string> {
  const root = base.length >= 3 ? base : base.padEnd(3, "0");
  let candidate = root;
  let n = 2;
  while (true) {
    const hit = await prisma.workspace.findUnique({
      where: { slug: candidate },
      select: { id: true },
    });
    if (!hit) return candidate;
    const suffix = String(n++);
    candidate = root.slice(0, 20 - suffix.length) + suffix;
  }
}

export async function GET(req: NextRequest) {
  const userId = getUserId(req);
  if (!userId) {
    return NextResponse.json(
      { code: "UNAUTHORIZED", message: "Authentication required" },
      { status: 401 },
    );
  }

  try {
    const workspaces = await prisma.workspace.findMany({
      where: {
        deletedAt: null,
        members: { some: { userId } },
      },
      select: { id: true, name: true, slug: true, createdAt: true },
      orderBy: { name: "asc" },
    });

    return NextResponse.json({ data: workspaces });
  } catch (err) {
    console.error("GET /api/workspaces:", err);
    return NextResponse.json(
      { code: "INTERNAL", message: "Failed to fetch workspaces" },
      { status: 500 },
    );
  }
}

export async function POST(req: NextRequest) {
  const userId = getUserId(req);
  if (!userId) {
    return NextResponse.json(
      { code: "UNAUTHORIZED", message: "Authentication required" },
      { status: 401 },
    );
  }

  if (!checkWriteRateLimit(userId)) {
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

  const { name, slug: customSlug } = body as {
    name?: unknown;
    slug?: unknown;
  };

  const fields: Record<string, string> = {};
  if (!name || typeof name !== "string" || !name.trim()) {
    fields.name = "Name is required";
  }
  if (customSlug !== undefined && !SLUG_RE.test(String(customSlug))) {
    fields.slug = "Slug must be 3–20 lowercase alphanumeric characters";
  }
  if (Object.keys(fields).length > 0) {
    return NextResponse.json(
      { code: "VALIDATION_FAILED", message: "Validation failed", fields },
      { status: 400 },
    );
  }

  try {
    let slug: string;
    if (customSlug) {
      const taken = await prisma.workspace.findUnique({
        where: { slug: String(customSlug) },
        select: { id: true },
      });
      if (taken) {
        return NextResponse.json(
          { code: "CONFLICT", message: "Slug is already taken" },
          { status: 409 },
        );
      }
      slug = String(customSlug);
    } else {
      slug = await uniqueSlug(toSlug((name as string).trim()));
    }

    const workspace = await prisma.workspace.create({
      data: {
        name: (name as string).trim(),
        slug,
        ownerId: userId,
        members: { create: { userId, role: "owner" } },
      },
      select: { id: true, name: true, slug: true, createdAt: true },
    });

    return NextResponse.json(workspace, { status: 201 });
  } catch (err) {
    console.error("POST /api/workspaces:", err);
    return NextResponse.json(
      { code: "INTERNAL", message: "Failed to create workspace" },
      { status: 500 },
    );
  }
}
