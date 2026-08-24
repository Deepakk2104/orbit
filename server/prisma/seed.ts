import dotenv from "dotenv";

dotenv.config();

import { PrismaClient, Priority } from "@prisma/client";

import { hashPassword } from "../src/utils/password.js";

const prisma = new PrismaClient();

const DEMO_EMAIL = "john@doe.com";
const DEMO_PASSWORD = "12345678";
const DEMO_ORGANIZATION_NAME = "Doe Labs";
const DEMO_ORGANIZATION_SLUG = "doe-labs";

const DEFAULT_COLUMNS = ["To Do", "In Progress", "Done"] as const;

type SeedTask = {
  title: string;
  description?: string;
  priority?: Priority;
  dueInDays?: number;
  column: (typeof DEFAULT_COLUMNS)[number];
};

type SeedProject = {
  name: string;
  description: string;
  tasks: SeedTask[];
};

const DEMO_PROJECTS: SeedProject[] = [
  {
    name: "Website Redesign",
    description: "Refresh the marketing site with a new design system.",
    tasks: [
      {
        title: "Audit current pages",
        description: "Inventory all existing pages and flag outdated content.",
        priority: "HIGH",
        dueInDays: 3,
        column: "Done",
      },
      {
        title: "Design hero section",
        description: "Explore three directions for the landing page hero.",
        priority: "HIGH",
        dueInDays: 5,
        column: "In Progress",
      },
      {
        title: "Set up design tokens",
        description: "Define color, typography, and spacing tokens.",
        priority: "MEDIUM",
        dueInDays: 7,
        column: "To Do",
      },
      {
        title: "Migrate blog templates",
        priority: "LOW",
        column: "To Do",
      },
    ],
  },
  {
    name: "Mobile App",
    description: "Companion mobile experience for Orbit.",
    tasks: [
      {
        title: "Onboarding flow",
        description: "Three-step onboarding with org creation.",
        priority: "HIGH",
        dueInDays: 10,
        column: "To Do",
      },
      {
        title: "Offline task caching",
        description: "Cache board state locally for offline reads.",
        priority: "MEDIUM",
        dueInDays: 14,
        column: "In Progress",
      },
      {
        title: "Push notifications spike",
        description: "Evaluate providers and estimate effort.",
        priority: "LOW",
        dueInDays: -2,
        column: "Done",
      },
    ],
  },
];

async function seedDemoUser() {
  const password = await hashPassword(DEMO_PASSWORD);

  return prisma.user.upsert({
    where: { email: DEMO_EMAIL },
    update: {},
    create: {
      name: "John Doe",
      email: DEMO_EMAIL,
      password,
    },
  });
}

async function ensureDemoOrganization(userId: string) {
  let organization = await prisma.organization.findUnique({
    where: { slug: DEMO_ORGANIZATION_SLUG },
  });

  if (!organization) {
    organization = await prisma.organization.create({
      data: {
        name: DEMO_ORGANIZATION_NAME,
        slug: DEMO_ORGANIZATION_SLUG,
        ownerId: userId,
        members: {
          create: {
            userId,
            role: "OWNER",
          },
        },
      },
    });

    return organization;
  }

  const membership = await prisma.organizationMember.findUnique({
    where: {
      organizationId_userId: {
        organizationId: organization.id,
        userId,
      },
    },
  });

  if (!membership) {
    await prisma.organizationMember.create({
      data: {
        organizationId: organization.id,
        userId,
        role: "OWNER",
      },
    });
  }

  return organization;
}

async function hasBoardData(projectId: string) {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      board: {
        select: {
          _count: {
            select: { columns: true },
          },
        },
      },
    },
  });

  return Boolean(project?.board && project.board._count.columns > 0);
}

async function seedBoard(projectId: string, seed: SeedProject, userId: string) {
  const board = await prisma.board.create({
    data: { projectId },
  });

  const columns = [];

  for (const [position, name] of DEFAULT_COLUMNS.entries()) {
    columns.push(
      await prisma.boardColumn.create({
        data: {
          boardId: board.id,
          name,
          position,
        },
      })
    );
  }

  const positions = new Map<string, number>();
  const now = Date.now();
  const dayMs = 24 * 60 * 60 * 1000;

  for (const task of seed.tasks) {
    const column = columns.find((entry) => entry.name === task.column);

    if (!column) {
      continue;
    }

    const position = positions.get(column.id) ?? 0;

    positions.set(column.id, position + 1);

    await prisma.task.create({
      data: {
        title: task.title,
        description: task.description ?? null,
        priority: task.priority ?? "MEDIUM",
        dueDate:
          task.dueInDays === undefined
            ? null
            : new Date(now + task.dueInDays * dayMs),
        position,
        columnId: column.id,
        assigneeId: userId,
        createdById: userId,
      },
    });
  }
}

async function main() {
  const user = await seedDemoUser();
  const organization = await ensureDemoOrganization(user.id);

  for (const seed of DEMO_PROJECTS) {
    let project = await prisma.project.findFirst({
      where: {
        organizationId: organization.id,
        name: seed.name,
      },
    });

    if (!project) {
      project = await prisma.project.create({
        data: {
          name: seed.name,
          description: seed.description,
          organizationId: organization.id,
          createdById: user.id,
        },
      });
    }

    if (await hasBoardData(project.id)) {
      continue;
    }

    await seedBoard(project.id, seed, user.id);
  }
}

main()
  .then(async () => {
    console.log(`Demo account ready: ${DEMO_EMAIL} / ${DEMO_PASSWORD}`);
    await prisma.$disconnect();
  })
  .catch(async (error) => {
    console.error(error);
    await prisma.$disconnect();
    process.exit(1);
  });
